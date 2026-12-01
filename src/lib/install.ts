// Which Slatebox install answers at an address, and whether the app may use it there.
//
// A server publishes /.well-known/slatebox: { product, edition, version, origin, mobile, relay,
// install: { keyId: 'ed25519', publicKey, fingerprint } }. Asked with ?challenge=<random>, it also
// signs `slatebox-install-v1\n<origin>\n<challenge>` with its install key (challengeSignature).
//
// The app keeps the install's fingerprint per address the first time it signs in there (the pin),
// and from then on sends tokens to that address only while the same install answers. An address
// can change hands (a team address released and claimed by someone else, a domain that lapsed):
// the new owner cannot sign the challenge with the old install's key, so the app stops before a
// token or a refresh token leaves the phone.
//
// A server that does not publish the document (an older install) is used without a pin, until it
// has been pinned: an address that once proved its install must keep proving it.
// Pure: fetch, randomness and storage are passed in (test/install.test.ts).
import { ed25519 } from '@noble/curves/ed25519'
import { sha256 } from '@noble/hashes/sha2'

export const INSTALL_PATH = '/.well-known/slatebox'
export const SIGNED_PREFIX = 'slatebox-install-v1'

export type InstallInfo = {
  product: 'slatebox'
  edition: string
  version: string | null
  origin: string
  mobile: boolean
  relay: string | null
  install: { keyId: 'ed25519'; publicKey: string; fingerprint: string } | null
}

/** What the app keeps per address once it signed in there. */
export type InstallPin = { fingerprint: string; publicKey: string; pinnedAt: number }

/** The answer at an address: a proven install, or none published there. */
export type InstallCheck = { published: false } | { published: true; info: InstallInfo; fingerprint: string | null }

type HeadersLike = { get(name: string): string | null }
type ResponseLike = { ok: boolean; status: number; url?: string; headers?: HeadersLike; json(): Promise<any> }
type FetchLike = (url: string, init?: any) => Promise<ResponseLike>

const hostOf = (origin: string) => {
  try {
    return new URL(origin).host
  } catch {
    return origin
  }
}

/** Phones are switched off on this server (Admin › Phones, or the server's setting). */
export class PhonesOffError extends Error {
  constructor(origin: string) {
    super(`Phone app is off on ${hostOf(origin)}. Ask your admin (Admin › Phones).`)
    this.name = 'PhonesOffError'
  }
}

/**
 * The address now answers as another install than the one this phone signed in to (or no longer
 * proves which install it is). The app sends it no token: it may only forget the sign-in on this phone.
 */
export class InstallChangedError extends Error {
  constructor(origin: string) {
    super(
      `${hostOf(origin)} is no longer the Slatebox server you signed in to, so the app won’t send it your sign-in. ` +
        'Ask your admin whether the server moved. If they confirm it, sign out on this phone and sign in again.'
    )
    this.name = 'InstallChangedError'
  }
}

/** A Cloudflare Access (or similar) sign-in page stands in front of the server. */
export class AccessBlockedError extends Error {
  constructor(origin: string) {
    super(
      `${hostOf(origin)} is behind a company sign-in page (Cloudflare Access) that the app can’t pass. ` +
        'Ask your admin to let the Slatebox app through to this server.'
    )
    this.name = 'AccessBlockedError'
  }
}

/** The address can't be reached (no network, or the server or its tunnel is down). */
export class UnreachableError extends Error {
  constructor(origin: string) {
    super(`${hostOf(origin)} can’t be reached right now.`)
    this.name = 'UnreachableError'
  }
}

// ---- base64url without Buffer (React Native has none) ----

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

export function base64url(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0)
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63]
    if (i + 1 < bytes.length) out += B64[(n >> 6) & 63]
    if (i + 2 < bytes.length) out += B64[n & 63]
  }
  return out
}

export function fromBase64url(text: string): Uint8Array | null {
  const clean = String(text ?? '').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')
  if (!/^[A-Za-z0-9_-]*$/.test(clean) || clean.length % 4 === 1) return null
  const out: number[] = []
  let buffer = 0
  let bits = 0
  for (const ch of clean) {
    buffer = (buffer << 6) | B64.indexOf(ch)
    bits += 6
    if (bits >= 8) {
      bits -= 8
      out.push((buffer >> bits) & 255)
    }
  }
  return new Uint8Array(out)
}

/** The fingerprint of an install key: base64url of the SHA-256 of its 32 raw bytes. */
export function fingerprintOf(publicKey: Uint8Array): string {
  return base64url(sha256(publicKey))
}

export function signedMessage(origin: string, challenge: string): Uint8Array {
  return new TextEncoder().encode(`${SIGNED_PREFIX}\n${origin}\n${challenge}`)
}

/**
 * Whether a response is someone else's sign-in page instead of the server's JSON: a redirect that
 * ended on *.cloudflareaccess.com, or an HTML page where JSON was asked for.
 */
export function isAccessInterception(res: Pick<ResponseLike, 'url' | 'headers'>, origin: string): boolean {
  if (res.url) {
    try {
      const host = new URL(res.url).hostname.toLowerCase()
      if (host === 'cloudflareaccess.com' || host.endsWith('.cloudflareaccess.com')) return true
      if (/\/cdn-cgi\/access\//.test(new URL(res.url).pathname)) return true
      if (new URL(res.url).origin !== origin && !res.url.startsWith(origin)) return true
    } catch {
      /* not a URL: judged by its type below */
    }
  }
  const type = res.headers?.get('content-type') ?? ''
  return /text\/html/i.test(type)
}

/**
 * Reads /.well-known/slatebox with a fresh challenge and checks it: the fingerprint is the key's,
 * and the challenge is signed by that key for this origin. Throws PhonesOffError when the server
 * switched phones off, InstallChangedError when the answer does not prove its install,
 * AccessBlockedError for a sign-in page in front, UnreachableError when nothing answers.
 */
export async function readInstall(origin: string, fetchImpl: FetchLike, randomBytes: (n: number) => Uint8Array): Promise<InstallCheck> {
  const challenge = base64url(randomBytes(24))
  let res: ResponseLike
  try {
    res = await fetchImpl(`${origin}${INSTALL_PATH}?challenge=${challenge}`, { headers: { accept: 'application/json' } })
  } catch {
    throw new UnreachableError(origin)
  }
  // A tunnel that is down answers with Cloudflare's own HTML error page: unreachable, not a sign-in page.
  if ([502, 503, 504, 520, 521, 522, 523, 524, 530].includes(res.status)) throw new UnreachableError(origin)
  if (isAccessInterception(res, origin)) throw new AccessBlockedError(origin)
  if (res.status === 404 || res.status === 405) return { published: false }
  if (!res.ok) throw new InstallChangedError(origin)
  let body: any
  try {
    body = await res.json()
  } catch {
    throw new InstallChangedError(origin)
  }
  if (!body || body.product !== 'slatebox') return { published: false }
  if (typeof body.origin === 'string' && body.origin.replace(/\/$/, '') !== origin) throw new InstallChangedError(origin)
  const info: InstallInfo = {
    product: 'slatebox',
    edition: String(body.edition ?? ''),
    version: typeof body.version === 'string' ? body.version : null,
    origin,
    mobile: body.mobile !== false,
    relay: typeof body.relay === 'string' ? body.relay : null,
    install: null,
  }
  if (body.mobile === false) throw new PhonesOffError(origin)
  const key = body.install
  if (!key) return { published: true, info, fingerprint: null }
  const raw = key.keyId === 'ed25519' ? fromBase64url(key.publicKey) : null
  const signature = fromBase64url(body.challengeSignature)
  if (!raw || raw.length !== 32 || !signature || signature.length !== 64) throw new InstallChangedError(origin)
  const fingerprint = fingerprintOf(raw)
  if (key.fingerprint !== fingerprint) throw new InstallChangedError(origin)
  let valid = false
  try {
    valid = ed25519.verify(signature, signedMessage(origin, challenge), raw)
  } catch {
    valid = false
  }
  if (!valid) throw new InstallChangedError(origin)
  info.install = { keyId: 'ed25519', publicKey: key.publicKey, fingerprint }
  return { published: true, info, fingerprint }
}

/**
 * Compares what answered with the pin for that address. 'first' (nothing pinned, keep this one),
 * 'same', or 'unpinned' (no install key published and none pinned). Throws InstallChangedError when
 * a pinned address answers with another key or none at all.
 */
export function comparePin(origin: string, pin: InstallPin | null, check: InstallCheck): 'first' | 'same' | 'unpinned' {
  const fingerprint = check.published ? check.fingerprint : null
  if (!pin) return fingerprint ? 'first' : 'unpinned'
  if (fingerprint !== pin.fingerprint) throw new InstallChangedError(origin)
  return 'same'
}

export type PinStore = {
  load(origin: string): Promise<InstallPin | null>
  save(origin: string, pin: InstallPin): Promise<void>
}

/**
 * The check before any token goes to an address: reads the install, compares it with the pin,
 * and (keep: true, at sign-in) pins a first one. Returns what answered.
 */
export async function trustInstall(
  origin: string,
  deps: { fetch: FetchLike; randomBytes: (n: number) => Uint8Array; pins: PinStore; now?: () => number },
  { keep = false }: { keep?: boolean } = {}
): Promise<InstallCheck> {
  const check = await readInstall(origin, deps.fetch, deps.randomBytes)
  const pin = await deps.pins.load(origin)
  const verdict = comparePin(origin, pin, check)
  if (verdict === 'first' && keep && check.published && check.info.install) {
    await deps.pins.save(origin, { fingerprint: check.info.install.fingerprint, publicKey: check.info.install.publicKey, pinnedAt: (deps.now ?? Date.now)() })
  }
  return check
}
