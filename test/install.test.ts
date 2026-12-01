import { describe, expect, it } from 'vitest'
import { ed25519 } from '@noble/curves/ed25519'
import {
  AccessBlockedError,
  base64url,
  comparePin,
  fingerprintOf,
  fromBase64url,
  InstallChangedError,
  type InstallPin,
  PhonesOffError,
  readInstall,
  signedMessage,
  trustInstall,
  UnreachableError,
} from '../src/lib/install'
import { createApi, OfflineError, SignedOutError } from '../src/lib/api'
import { discoverServer } from '../src/lib/server'

const origin = 'https://acme.slatebox.team'
const bytes = (n: number) => new Uint8Array(n).fill(7)

/** An install: its key, and the document it serves at /.well-known/slatebox. */
function install(seed = 1) {
  const secret = new Uint8Array(32).fill(seed)
  const publicKey = ed25519.getPublicKey(secret)
  const doc = (challenge: string, over: Record<string, any> = {}, signFor = origin) => ({
    product: 'slatebox',
    edition: 'self-host',
    version: '1.2.3',
    origin,
    mobile: true,
    relay: `wss://acme.slatebox.team/live`,
    install: { keyId: 'ed25519', publicKey: base64url(publicKey), fingerprint: fingerprintOf(publicKey) },
    challengeSignature: base64url(ed25519.sign(signedMessage(signFor, challenge), secret)),
    ...over,
  })
  return { publicKey, secret, doc }
}

type Res = { status: number; body?: any; url?: string; type?: string }
const fetchOf = (answer: (challenge: string, url: string) => Res | 'down') => async (url: string) => {
  const challenge = new URL(url).searchParams.get('challenge') ?? ''
  const r = answer(challenge, url)
  if (r === 'down') throw new TypeError('Network request failed')
  return { ok: r.status < 400, status: r.status, url: r.url ?? url, headers: { get: (n: string) => (n === 'content-type' ? r.type ?? 'application/json' : null) }, json: async () => r.body }
}
const pins = () => {
  const kept = new Map<string, InstallPin>()
  return { kept, load: async (o: string) => kept.get(o) ?? null, save: async (o: string, p: InstallPin) => void kept.set(o, p) }
}

describe('base64url', () => {
  it('round-trips any length and refuses junk', () => {
    for (let n = 0; n < 40; n++) {
      const b = Uint8Array.from({ length: n }, (_, i) => (i * 37 + n) & 255)
      expect(Array.from(fromBase64url(base64url(b))!)).toEqual(Array.from(b))
    }
    expect(fromBase64url('a!b')).toBeNull()
    expect(fromBase64url('a')).toBeNull()
  })
})

describe('readInstall', () => {
  const a = install(1)
  it('asks with a fresh challenge and accepts an install that signs it for this origin', async () => {
    const seen: string[] = []
    const check = await readInstall(origin, fetchOf((c, url) => (seen.push(url), { status: 200, body: a.doc(c) })), bytes)
    expect(seen[0]).toBe(`${origin}/.well-known/slatebox?challenge=${base64url(bytes(24))}`)
    expect(check).toMatchObject({ published: true, fingerprint: fingerprintOf(a.publicKey) })
    if (check.published) expect(check.info).toMatchObject({ edition: 'self-host', mobile: true, relay: 'wss://acme.slatebox.team/live' })
  })
  it('a server without the document (an older install) is used unpinned', async () => {
    expect(await readInstall(origin, fetchOf(() => ({ status: 404, body: { error: 'not_found' } })), bytes)).toEqual({ published: false })
  })
  it('phones switched off: said in the admin’s words', async () => {
    const off = readInstall(origin, fetchOf((c) => ({ status: 200, body: a.doc(c, { mobile: false }) })), bytes)
    await expect(off).rejects.toThrow(PhonesOffError)
    await expect(readInstall(origin, fetchOf((c) => ({ status: 200, body: a.doc(c, { mobile: false }) })), bytes)).rejects.toThrow(
      'Phone app is off on acme.slatebox.team. Ask your admin (Admin › Phones).'
    )
  })
  it('refuses an answer that does not prove its install', async () => {
    const b = install(2)
    const cases: Array<(c: string) => any> = [
      // someone else's key, published as if it were the install's
      (c) => ({ ...a.doc(c), challengeSignature: b.doc(c).challengeSignature }),
      // a fingerprint that is not the key's
      (c) => a.doc(c, { install: { ...a.doc(c).install, fingerprint: b.doc(c).install.fingerprint } }),
      // a signature made for another address (replayed from elsewhere)
      (c) => a.doc(c, {}, 'https://other.example'),
      // a signature for another challenge
      () => a.doc('old-challenge'),
      // the document names another origin
      (c) => a.doc(c, { origin: 'https://other.example' }),
      // no signature at all
      (c) => a.doc(c, { challengeSignature: undefined }),
      // a key of the wrong size
      (c) => a.doc(c, { install: { keyId: 'ed25519', publicKey: 'AAAA', fingerprint: 'x' } }),
    ]
    for (const body of cases) await expect(readInstall(origin, fetchOf((c) => ({ status: 200, body: body(c) })), bytes)).rejects.toThrow(InstallChangedError)
  })
  it('names a company sign-in page in front, and an address that can’t be reached', async () => {
    await expect(readInstall(origin, fetchOf(() => ({ status: 200, url: 'https://acme.cloudflareaccess.com/cdn-cgi/access/login', type: 'text/html' })), bytes)).rejects.toThrow(AccessBlockedError)
    await expect(readInstall(origin, fetchOf(() => ({ status: 403, type: 'text/html; charset=utf-8' })), bytes)).rejects.toThrow(/Cloudflare Access/)
    await expect(readInstall(origin, fetchOf(() => 'down'), bytes)).rejects.toThrow(UnreachableError)
    await expect(readInstall(origin, fetchOf(() => ({ status: 530, type: 'text/html' })), bytes)).rejects.toThrow('acme.slatebox.team can’t be reached right now.')
  })
})

describe('pins', () => {
  const a = install(1)
  const b = install(2)
  it('pins the install at the first sign-in, then accepts only that one', async () => {
    const store = pins()
    const deps = { fetch: fetchOf((c) => ({ status: 200, body: a.doc(c) })), randomBytes: bytes, pins: store, now: () => 42 }
    await trustInstall(origin, deps) // choosing the server pins nothing
    expect(store.kept.size).toBe(0)
    await trustInstall(origin, deps, { keep: true })
    expect(store.kept.get(origin)).toEqual({ fingerprint: fingerprintOf(a.publicKey), publicKey: base64url(a.publicKey), pinnedAt: 42 })
    await trustInstall(origin, deps)
    // The address changed hands: another install answers, with a valid signature of its own.
    const taken = { ...deps, fetch: fetchOf((c) => ({ status: 200, body: b.doc(c) })) }
    await expect(trustInstall(origin, taken, { keep: true })).rejects.toThrow(InstallChangedError)
    await expect(trustInstall(origin, taken)).rejects.toThrow(/no longer the Slatebox server you signed in to/)
    expect(store.kept.get(origin)?.fingerprint).toBe(fingerprintOf(a.publicKey))
    // A pinned address that stops publishing the document no longer proves its install.
    await expect(trustInstall(origin, { ...deps, fetch: fetchOf(() => ({ status: 404 })) })).rejects.toThrow(InstallChangedError)
  })
  it('comparePin: unpinned and unpublished is fine, pinned and changed is not', () => {
    expect(comparePin(origin, null, { published: false })).toBe('unpinned')
    const pin = { fingerprint: 'f1', publicKey: 'k', pinnedAt: 1 }
    expect(comparePin(origin, pin, { published: true, info: {} as any, fingerprint: 'f1' })).toBe('same')
    expect(() => comparePin(origin, pin, { published: true, info: {} as any, fingerprint: null })).toThrow(InstallChangedError)
  })
})

describe('the API and discovery say what stands in the way', () => {
  const tokens = { accessToken: 'at', refreshToken: 'rt', expiresAt: 10_000_000, scope: 'slates:read' }
  const api = (res: Res, refresh: () => Promise<any> = async () => tokens) =>
    createApi({
      origin,
      now: () => 0,
      fetch: async (url) => ({ ok: res.status < 400, status: res.status, url: res.url ?? url, headers: { get: () => res.type ?? 'application/json' }, json: async () => res.body }),
      getTokens: async () => tokens,
      saveTokens: async () => {},
      refresh,
    })
  it('a Cloudflare Access page instead of JSON', async () => {
    await expect(api({ status: 200, type: 'text/html' }).listSlates()).rejects.toThrow(AccessBlockedError)
    await expect(api({ status: 200, url: 'https://acme.cloudflareaccess.com/cdn-cgi/access/login?x' }).listSlates()).rejects.toThrow(AccessBlockedError)
  })
  it('a tunnel that is down reads as offline, so the offline copies show', async () => {
    // Cloudflare's own error page for a tunnel with no connector (1033) is HTML: still unreachable.
    await expect(api({ status: 530, type: 'text/html' }).listSlates()).rejects.toThrow(OfflineError)
    await expect(api({ status: 530 }).listSlates()).rejects.toThrow(OfflineError)
    await expect(api({ status: 502 }).listSlates()).rejects.toThrow(OfflineError)
  })
  it('phones switched off while signed in', async () => {
    await expect(api({ status: 403, body: { error: { code: 'phones_off', message: 'off' } } }).listSlates()).rejects.toThrow(PhonesOffError)
  })
  it('a refresh stopped by the install check is not a sign-out (which would send the refresh token to revoke)', async () => {
    const changed = api({ status: 401 }, async () => {
      throw new InstallChangedError(origin)
    })
    await expect(changed.listSlates()).rejects.toThrow(InstallChangedError)
    const gone = api({ status: 401 }, async () => {
      throw new UnreachableError(origin)
    })
    await expect(gone.listSlates()).rejects.toThrow(OfflineError)
    const refused = api({ status: 401 }, async () => {
      throw new Error('invalid_grant')
    })
    await expect(refused.listSlates()).rejects.toThrow(SignedOutError)
  })
  it('discovery behind Cloudflare Access, or with the tunnel down', async () => {
    const answer = (r: Res) => async (url: string) => ({ ok: r.status < 400, status: r.status, url: r.url ?? url, headers: { get: () => r.type ?? 'application/json' }, json: async () => r.body })
    await expect(discoverServer(origin, answer({ status: 302, url: 'https://acme.cloudflareaccess.com/cdn-cgi/access/login' }))).rejects.toThrow(AccessBlockedError)
    await expect(discoverServer(origin, answer({ status: 200, type: 'text/html' }))).rejects.toThrow(AccessBlockedError)
    await expect(discoverServer(origin, answer({ status: 530, type: 'text/html' }))).rejects.toThrow(UnreachableError)
  })
})
