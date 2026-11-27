// Sign-in: OAuth 2.1 authorization code with PKCE S256 (RFC 7636), as the first-party public
// client 'slatebox-viewer'. The page opens in the system browser (so passkeys and the person's
// saved sign-in work) and comes back on the app's scheme. Pure: randomness, hashing and fetch are
// passed in, so the whole flow runs under the unit tests.
import type { AuthServerMetadata } from './server'

export type TokenSet = { accessToken: string; refreshToken: string | null; expiresAt: number; scope: string }

export class OAuthError extends Error {
  code: string
  constructor(code: string, message: string) {
    super(message)
    this.name = 'OAuthError'
    this.code = code
  }
}

export type ClientInfo = { clientId: string; redirectUri: string; scopes: string[] }

/** RFC 4648 §5 base64url without padding. */
export function base64url(bytes: Uint8Array): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
  let out = ''
  let i = 0
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2]
    out += alphabet[(n >> 18) & 63] + alphabet[(n >> 12) & 63] + alphabet[(n >> 6) & 63] + alphabet[n & 63]
  }
  const rest = bytes.length - i
  if (rest === 1) {
    const n = bytes[i] << 16
    out += alphabet[(n >> 18) & 63] + alphabet[(n >> 12) & 63]
  } else if (rest === 2) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8)
    out += alphabet[(n >> 18) & 63] + alphabet[(n >> 12) & 63] + alphabet[(n >> 6) & 63]
  }
  return out
}

export type Crypto = { randomBytes(n: number): Uint8Array; sha256(text: string): Promise<Uint8Array> }

export type PendingSignIn = { url: string; state: string; verifier: string; origin: string }

/** The viewer's own resource on a server: tokens are bound to it and work nowhere else. */
export const viewerResource = (origin: string) => `${origin}/api/v1/viewer`

/** Starts a sign-in: a fresh verifier (32 random bytes) and state, and the authorize address. */
export async function beginSignIn(origin: string, meta: AuthServerMetadata, client: ClientInfo, crypto: Crypto): Promise<PendingSignIn> {
  const verifier = base64url(crypto.randomBytes(32))
  const challenge = base64url(await crypto.sha256(verifier))
  const state = base64url(crypto.randomBytes(16))
  const url = new URL(meta.authorization_endpoint)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('client_id', client.clientId)
  url.searchParams.set('redirect_uri', client.redirectUri)
  url.searchParams.set('scope', client.scopes.join(' '))
  url.searchParams.set('code_challenge', challenge)
  url.searchParams.set('code_challenge_method', 'S256')
  url.searchParams.set('state', state)
  url.searchParams.set('resource', viewerResource(origin))
  return { url: url.toString(), state, verifier, origin }
}

/**
 * Reads the address the browser came back with. It must be our redirect, carry our state, and (when
 * the server names one) the server's own issuer (RFC 9207), so a code from another server is never
 * taken. Returns the code.
 */
export function readCallback(returned: string, pending: PendingSignIn, meta: AuthServerMetadata, client: ClientInfo): string {
  let url: URL
  try {
    url = new URL(returned)
  } catch {
    throw new OAuthError('invalid_callback', 'The sign-in came back in a form the app can’t read.')
  }
  const expected = new URL(client.redirectUri)
  const sameRedirect = url.protocol === expected.protocol && url.host === expected.host && url.pathname.replace(/\/$/, '') === expected.pathname.replace(/\/$/, '')
  if (!sameRedirect) throw new OAuthError('invalid_callback', 'The sign-in came back to the wrong place.')
  const p = url.searchParams
  if (p.get('state') !== pending.state) throw new OAuthError('state_mismatch', 'That sign-in was for another attempt. Try again.')
  const iss = p.get('iss')
  if (iss && iss.replace(/\/$/, '') !== meta.issuer.replace(/\/$/, '')) throw new OAuthError('issuer_mismatch', 'That sign-in came from a different server.')
  const error = p.get('error')
  if (error === 'access_denied') throw new OAuthError('cancelled', 'Sign-in was cancelled.')
  if (error) throw new OAuthError(error, p.get('error_description') || 'The server didn’t sign you in.')
  const code = p.get('code')
  if (!code) throw new OAuthError('invalid_callback', 'The sign-in came back without a code.')
  return code
}

type FetchLike = (url: string, init?: any) => Promise<{ ok: boolean; status: number; json(): Promise<any> }>

const form = (fields: Record<string, string>) =>
  Object.entries(fields)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&')

async function tokenCall(meta: AuthServerMetadata, fields: Record<string, string>, fetchImpl: FetchLike, now: () => number): Promise<TokenSet> {
  let res
  try {
    res = await fetchImpl(meta.token_endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: form(fields),
    })
  } catch {
    throw new OAuthError('offline', 'Couldn’t reach the server.')
  }
  let body: any = null
  try {
    body = await res.json()
  } catch {
    body = null
  }
  if (!res.ok || !body?.access_token) {
    const code = typeof body?.error === 'string' ? body.error : `http_${res.status}`
    throw new OAuthError(code, body?.error_description || 'The server didn’t sign you in.')
  }
  const expiresIn = Number(body.expires_in) > 0 ? Number(body.expires_in) : 3600
  return {
    accessToken: String(body.access_token),
    refreshToken: typeof body.refresh_token === 'string' ? body.refresh_token : null,
    expiresAt: now() + expiresIn * 1000,
    scope: typeof body.scope === 'string' ? body.scope : '',
  }
}

/** Trades the code for tokens. */
export function exchangeCode(code: string, pending: PendingSignIn, meta: AuthServerMetadata, client: ClientInfo, fetchImpl: FetchLike, now = Date.now) {
  return tokenCall(
    meta,
    {
      grant_type: 'authorization_code',
      code,
      code_verifier: pending.verifier,
      client_id: client.clientId,
      redirect_uri: client.redirectUri,
      resource: viewerResource(pending.origin),
    },
    fetchImpl,
    now
  )
}

/** A fresh pair for the refresh token. The server rotates it: the old one stops working. */
export function refreshTokens(tokens: TokenSet, origin: string, meta: AuthServerMetadata, client: ClientInfo, fetchImpl: FetchLike, now = Date.now) {
  if (!tokens.refreshToken) return Promise.reject(new OAuthError('invalid_grant', 'Sign in again.'))
  return tokenCall(
    meta,
    { grant_type: 'refresh_token', refresh_token: tokens.refreshToken, client_id: client.clientId, resource: viewerResource(origin) },
    fetchImpl,
    now
  )
}

/** Ends the connection on the server (best effort: signing out locally never waits on it). */
export async function revokeTokens(tokens: TokenSet, meta: AuthServerMetadata, client: ClientInfo, fetchImpl: FetchLike): Promise<boolean> {
  if (!meta.revocation_endpoint) return false
  const token = tokens.refreshToken || tokens.accessToken
  try {
    const res = await fetchImpl(meta.revocation_endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: form({ token, client_id: client.clientId }),
    })
    return res.ok
  } catch {
    return false
  }
}

/** True when the access token has under a minute left. */
export const needsRefresh = (tokens: TokenSet, now = Date.now()) => tokens.expiresAt - now < 60_000
