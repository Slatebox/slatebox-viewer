import { createHash, randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import identity from '../identity'
import { base64url, beginSignIn, exchangeCode, needsRefresh, OAuthError, readCallback, refreshTokens, revokeTokens, viewerResource } from '../src/lib/oauth'

const origin = 'https://test.slatebox.com'
const meta = {
  issuer: origin,
  authorization_endpoint: `${origin}/oauth/authorize`,
  token_endpoint: `${origin}/oauth/token`,
  revocation_endpoint: `${origin}/oauth/revoke`,
  code_challenge_methods_supported: ['S256'],
}
const client = { clientId: identity.clientId, redirectUri: identity.redirectUri, scopes: identity.scopes }
const crypto = {
  randomBytes: (n: number) => new Uint8Array(randomBytes(n)),
  sha256: async (text: string) => new Uint8Array(createHash('sha256').update(text).digest()),
}

describe('identity', () => {
  it('is the client and redirect the server pre-registers (web/app/server/oauth/viewer.mjs)', () => {
    expect(identity.clientId).toBe('slatebox-viewer')
    expect(identity.redirectUri).toBe(`${identity.bundleId}://oauth`)
    expect(identity.scheme).toBe(identity.bundleId)
    // Restated 2026-11-27 (photos from the phone): reading, and adding photos (asked only of a server that
    // offers it: src/lib/server.ts scopesFor).
    expect(identity.scopes).toEqual(['slates:read', 'slates:add-photo'])
  })
})

describe('base64url', () => {
  it('matches Node for every length', () => {
    for (let n = 0; n < 40; n++) {
      const bytes = randomBytes(n)
      expect(base64url(new Uint8Array(bytes))).toBe(bytes.toString('base64url'))
    }
  })
})

describe('beginSignIn', () => {
  it('builds an S256 authorize address for the viewer resource', async () => {
    const p = await beginSignIn(origin, meta, client, crypto)
    const url = new URL(p.url)
    expect(url.origin + url.pathname).toBe(meta.authorization_endpoint)
    const q = Object.fromEntries(url.searchParams)
    expect(q).toMatchObject({
      response_type: 'code',
      client_id: 'slatebox-viewer',
      redirect_uri: 'com.slatebox.viewer://oauth',
      scope: 'slates:read slates:add-photo',
      code_challenge_method: 'S256',
      state: p.state,
      resource: `${origin}/api/v1/viewer`,
    })
    // RFC 7636 appendix B: challenge = BASE64URL(SHA256(verifier))
    expect(q.code_challenge).toBe(createHash('sha256').update(p.verifier).digest('base64url'))
    expect(p.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/)
  })
  it('uses a fresh verifier and state each time', async () => {
    const a = await beginSignIn(origin, meta, client, crypto)
    const b = await beginSignIn(origin, meta, client, crypto)
    expect(a.verifier).not.toBe(b.verifier)
    expect(a.state).not.toBe(b.state)
  })
  it('matches the RFC 7636 test vector', async () => {
    const fixed = { randomBytes: (n: number) => (n === 32 ? new Uint8Array([116, 24, 223, 180, 151, 153, 224, 37, 79, 250, 96, 125, 216, 173, 187, 186, 22, 212, 37, 77, 105, 214, 191, 240, 91, 88, 5, 88, 83, 132, 141, 121]) : new Uint8Array(n)), sha256: crypto.sha256 }
    const p = await beginSignIn(origin, meta, client, fixed)
    expect(p.verifier).toBe('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')
    expect(new URL(p.url).searchParams.get('code_challenge')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')
  })
})

describe('readCallback', () => {
  const pending = { url: '', state: 'st4te', verifier: 'v', origin }
  const back = (q: string) => `com.slatebox.viewer://oauth?${q}`
  it('returns the code', () => {
    expect(readCallback(back(`code=abc&state=st4te&iss=${encodeURIComponent(origin)}`), pending, meta, client)).toBe('abc')
  })
  it('refuses another state, issuer or redirect', () => {
    const err = (fn: () => unknown) => {
      try {
        fn()
      } catch (e) {
        return (e as OAuthError).code
      }
      return 'none'
    }
    expect(err(() => readCallback(back('code=abc&state=other'), pending, meta, client))).toBe('state_mismatch')
    expect(err(() => readCallback(back('code=abc&state=st4te&iss=https%3A%2F%2Fevil.example'), pending, meta, client))).toBe('issuer_mismatch')
    expect(err(() => readCallback('com.evil.app://oauth?code=abc&state=st4te', pending, meta, client))).toBe('invalid_callback')
    expect(err(() => readCallback('com.slatebox.viewer://open?code=abc&state=st4te', pending, meta, client))).toBe('invalid_callback')
    expect(err(() => readCallback(back('state=st4te'), pending, meta, client))).toBe('invalid_callback')
  })
  it('reads a refusal as cancelled', () => {
    expect(() => readCallback(back('error=access_denied&state=st4te'), pending, meta, client)).toThrow(/cancelled/)
  })
  it('checks state before reading an error, so a forged error is not trusted', () => {
    expect(() => readCallback(back('error=server_error&state=nope'), pending, meta, client)).toThrow(/another attempt/)
  })
})

describe('token calls', () => {
  const pending = { url: '', state: 's', verifier: 'the-verifier', origin }
  const recorder = (status: number, body: any) => {
    const calls: { url: string; init: any }[] = []
    const f = async (url: string, init: any) => {
      calls.push({ url, init })
      return { ok: status < 400, status, json: async () => body }
    }
    return { f, calls }
  }
  it('exchanges the code with the verifier, redirect and resource', async () => {
    const { f, calls } = recorder(200, { access_token: 'at', refresh_token: 'rt', expires_in: 3600, scope: 'slates:read', token_type: 'Bearer' })
    const tokens = await exchangeCode('the-code', pending, meta, client, f, () => 1000)
    expect(tokens).toEqual({ accessToken: 'at', refreshToken: 'rt', expiresAt: 1000 + 3_600_000, scope: 'slates:read' })
    expect(calls[0].url).toBe(meta.token_endpoint)
    expect(calls[0].init.method).toBe('POST')
    expect(Object.fromEntries(new URLSearchParams(calls[0].init.body))).toEqual({
      grant_type: 'authorization_code',
      code: 'the-code',
      code_verifier: 'the-verifier',
      client_id: 'slatebox-viewer',
      redirect_uri: 'com.slatebox.viewer://oauth',
      resource: viewerResource(origin),
    })
  })
  it('surfaces the server’s error code', async () => {
    const { f } = recorder(400, { error: 'invalid_grant', error_description: 'Code used.' })
    await expect(exchangeCode('c', pending, meta, client, f)).rejects.toMatchObject({ code: 'invalid_grant', message: 'Code used.' })
  })
  it('reads a network failure as offline', async () => {
    await expect(exchangeCode('c', pending, meta, client, async () => { throw new TypeError('x') })).rejects.toMatchObject({ code: 'offline' })
  })
  it('refreshes with the refresh token and keeps the new rotated one', async () => {
    const { f, calls } = recorder(200, { access_token: 'at2', refresh_token: 'rt2', expires_in: 60 })
    const t = await refreshTokens({ accessToken: 'at', refreshToken: 'rt', expiresAt: 0, scope: '' }, origin, meta, client, f, () => 0)
    expect(t.refreshToken).toBe('rt2')
    expect(Object.fromEntries(new URLSearchParams(calls[0].init.body))).toMatchObject({ grant_type: 'refresh_token', refresh_token: 'rt', client_id: 'slatebox-viewer' })
  })
  it('refuses to refresh without a refresh token', async () => {
    await expect(refreshTokens({ accessToken: 'a', refreshToken: null, expiresAt: 0, scope: '' }, origin, meta, client, async () => { throw new Error('no call') })).rejects.toMatchObject({ code: 'invalid_grant' })
  })
  it('revokes the refresh token, best effort', async () => {
    const { f, calls } = recorder(200, {})
    expect(await revokeTokens({ accessToken: 'a', refreshToken: 'r', expiresAt: 0, scope: '' }, meta, client, f)).toBe(true)
    expect(Object.fromEntries(new URLSearchParams(calls[0].init.body))).toEqual({ token: 'r', client_id: 'slatebox-viewer' })
    expect(await revokeTokens({ accessToken: 'a', refreshToken: 'r', expiresAt: 0, scope: '' }, meta, client, async () => { throw new Error('x') })).toBe(false)
    expect(await revokeTokens({ accessToken: 'a', refreshToken: 'r', expiresAt: 0, scope: '' }, { ...meta, revocation_endpoint: undefined }, client, f)).toBe(false)
  })
  it('needsRefresh under a minute', () => {
    expect(needsRefresh({ accessToken: '', refreshToken: null, expiresAt: 100_000, scope: '' }, 50_000)).toBe(true)
    expect(needsRefresh({ accessToken: '', refreshToken: null, expiresAt: 200_000, scope: '' }, 50_000)).toBe(false)
  })
})
