// Which Slatebox server the app talks to: Slatebox Cloud, or a team's own (self-hosted) address.

import { AccessBlockedError, isAccessInterception, UnreachableError } from './install'

export type ServerChoice = { origin: string; label: string; cloud: boolean }

export class ServerAddressError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ServerAddressError'
  }
}

/**
 * A typed address as an https origin: "boards.acme.com", "https://boards.acme.com/canvas/x" and
 * "HTTPS://Boards.Acme.com/" all read as https://boards.acme.com. Plain http is refused (sign-in
 * tokens never travel unencrypted), and so are addresses with a user name or password in them.
 */
export function normalizeServer(input: string): string {
  const text = String(input ?? '').trim()
  if (!text) throw new ServerAddressError('Type your team’s Slatebox address.')
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`
  let url: URL
  try {
    url = new URL(withScheme)
  } catch {
    throw new ServerAddressError('That isn’t a web address.')
  }
  if (url.protocol === 'http:') throw new ServerAddressError('Use the https address. The app never signs in over plain http.')
  if (url.protocol !== 'https:') throw new ServerAddressError('That isn’t a web address.')
  if (url.username || url.password) throw new ServerAddressError('Leave the user name and password out of the address.')
  const host = url.hostname.toLowerCase()
  if (!host || (!host.includes('.') && host !== 'localhost')) throw new ServerAddressError('That isn’t a full address. Try boards.yourcompany.com.')
  return `https://${host}${url.port ? `:${url.port}` : ''}`
}

/** How the server reads in the app: "Slatebox Cloud" or its host. */
export function serverChoice(origin: string, cloudOrigin: string): ServerChoice {
  const cloud = origin === cloudOrigin
  return { origin, cloud, label: cloud ? 'Slatebox Cloud' : new URL(origin).host }
}

/** Remembered servers, most recent first, Cloud always offered, at most `max`. */
export function rememberServer(list: string[], origin: string, max = 6): string[] {
  return [origin, ...list.filter((o) => o !== origin)].slice(0, max)
}

export type AuthServerMetadata = {
  issuer: string
  authorization_endpoint: string
  token_endpoint: string
  revocation_endpoint?: string
  code_challenge_methods_supported?: string[]
  scopes_supported?: string[]
}

type FetchLike = (url: string, init?: any) => Promise<{ ok: boolean; status: number; url?: string; headers?: { get(name: string): string | null }; json(): Promise<any> }>

/** The photo permission: the app's one write (slates.addPhoto). */
export const PHOTO_SCOPE = 'slates:add-photo'

/** Whether the server can take photos from the app: it lists the photo permission. */
export function supportsPhotos(meta: Pick<AuthServerMetadata, 'scopes_supported'> | null | undefined): boolean {
  return Boolean(meta?.scopes_supported?.includes(PHOTO_SCOPE))
}

/** The permissions to ask a server for: reading always; photos only from a server that offers them. */
export function scopesFor(meta: Pick<AuthServerMetadata, 'scopes_supported'> | null | undefined, wanted: readonly string[]): string[] {
  return wanted.filter((scope) => scope !== PHOTO_SCOPE || supportsPhotos(meta))
}

/**
 * Checks that an address is a Slatebox server that can sign the viewer in, and returns its OAuth
 * metadata (RFC 8414). The metadata must name the same origin as its issuer and offer PKCE S256
 * and slates:read; the endpoints must be on that origin.
 */
export async function discoverServer(origin: string, fetchImpl: FetchLike): Promise<AuthServerMetadata> {
  let res
  try {
    res = await fetchImpl(`${origin}/.well-known/oauth-authorization-server`, { headers: { accept: 'application/json' } })
  } catch {
    throw new ServerAddressError('Couldn’t reach that address. Check it, and your connection.')
  }
  // A company sign-in page (Cloudflare Access) in front of the server answers instead of it.
  // A tunnel that is down answers with Cloudflare's own HTML error page: unreachable, not a sign-in page.
  if ([502, 503, 504, 520, 521, 522, 523, 524, 530].includes(res.status)) throw new UnreachableError(origin)
  if (isAccessInterception(res, origin)) throw new AccessBlockedError(origin)
  if (!res.ok) throw new ServerAddressError('That address doesn’t answer as a Slatebox server.')
  let meta: AuthServerMetadata
  try {
    meta = await res.json()
  } catch {
    throw new ServerAddressError('That address doesn’t answer as a Slatebox server.')
  }
  const sameOrigin = (u: unknown) => {
    try {
      return typeof u === 'string' && new URL(u).origin === origin
    } catch {
      return false
    }
  }
  if (!meta || String(meta.issuer).replace(/\/$/, '') !== origin) throw new ServerAddressError('That address doesn’t answer as a Slatebox server.')
  if (!sameOrigin(meta.authorization_endpoint) || !sameOrigin(meta.token_endpoint))
    throw new ServerAddressError('That server’s sign-in lives somewhere else, so the app won’t use it.')
  if (meta.revocation_endpoint && !sameOrigin(meta.revocation_endpoint)) delete meta.revocation_endpoint
  if (!meta.code_challenge_methods_supported?.includes('S256')) throw new ServerAddressError('That Slatebox server is too old for the app. Ask your admin to update it.')
  if (meta.scopes_supported && !meta.scopes_supported.includes('slates:read'))
    throw new ServerAddressError('That Slatebox server is too old for the app. Ask your admin to update it.')
  return meta
}
