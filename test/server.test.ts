import { describe, expect, it } from 'vitest'
import { discoverServer, normalizeServer, rememberServer, scopesFor, serverChoice, ServerAddressError, supportsPhotos } from '../src/lib/server'
import identity from '../identity'

const CLOUD = 'https://app.slatebox.com'

describe('normalizeServer', () => {
  it.each([
    ['boards.acme.com', 'https://boards.acme.com'],
    ['  https://Boards.Acme.com/  ', 'https://boards.acme.com'],
    ['https://boards.acme.com/canvas/abc?x=1', 'https://boards.acme.com'],
    ['boards.acme.com:8443', 'https://boards.acme.com:8443'],
    ['HTTPS://APP.SLATEBOX.COM', CLOUD],
  ])('%s → %s', (input, out) => expect(normalizeServer(input)).toBe(out))

  it.each([
    ['', /Type your/],
    ['http://boards.acme.com', /plain http/],
    ['ftp://boards.acme.com', /isn’t a web address/],
    ['https://user:pw@boards.acme.com', /user name and password/],
    ['intranet', /full address/],
  ])('refuses %j', (input, msg) => {
    expect(() => normalizeServer(input)).toThrow(ServerAddressError)
    expect(() => normalizeServer(input)).toThrow(msg)
  })
})

describe('serverChoice and rememberServer', () => {
  it('labels Cloud and team servers', () => {
    expect(serverChoice(CLOUD, CLOUD)).toEqual({ origin: CLOUD, cloud: true, label: 'Slatebox Cloud' })
    expect(serverChoice('https://boards.acme.com', CLOUD)).toEqual({ origin: 'https://boards.acme.com', cloud: false, label: 'boards.acme.com' })
  })
  it('keeps the most recent first, once, capped', () => {
    expect(rememberServer(['a', 'b', 'c'], 'b')).toEqual(['b', 'a', 'c'])
    expect(rememberServer(['a', 'b', 'c'], 'd', 3)).toEqual(['d', 'a', 'b'])
  })
})

const meta = (origin: string, extra: object = {}) => ({
  issuer: origin,
  authorization_endpoint: `${origin}/oauth/authorize`,
  token_endpoint: `${origin}/oauth/token`,
  revocation_endpoint: `${origin}/oauth/revoke`,
  code_challenge_methods_supported: ['S256'],
  scopes_supported: ['slates:read', 'slates:write'],
  ...extra,
})
const answer = (body: any, status = 200) => async () => ({ ok: status < 400, status, json: async () => body })

describe('discoverServer', () => {
  const origin = 'https://boards.acme.com'
  it('reads the metadata of a Slatebox server', async () => {
    const calls: string[] = []
    const m = await discoverServer(origin, async (url) => {
      calls.push(url)
      return { ok: true, status: 200, json: async () => meta(origin) }
    })
    expect(calls).toEqual([`${origin}/.well-known/oauth-authorization-server`])
    expect(m.token_endpoint).toBe(`${origin}/oauth/token`)
  })
  it('refuses another issuer', async () => {
    await expect(discoverServer(origin, answer(meta('https://evil.example')))).rejects.toThrow(/doesn’t answer as a Slatebox server/)
  })
  it('refuses endpoints on another origin', async () => {
    await expect(discoverServer(origin, answer(meta(origin, { token_endpoint: 'https://evil.example/token' })))).rejects.toThrow(/somewhere else/)
  })
  it('drops a revocation endpoint on another origin', async () => {
    const m = await discoverServer(origin, answer(meta(origin, { revocation_endpoint: 'https://evil.example/revoke' })))
    expect(m.revocation_endpoint).toBeUndefined()
  })
  it('refuses a server without PKCE S256 or slates:read', async () => {
    await expect(discoverServer(origin, answer(meta(origin, { code_challenge_methods_supported: ['plain'] })))).rejects.toThrow(/too old/)
    await expect(discoverServer(origin, answer(meta(origin, { scopes_supported: ['mcp'] })))).rejects.toThrow(/too old/)
  })
  it('explains a 404 and an unreachable address', async () => {
    await expect(discoverServer(origin, answer({}, 404))).rejects.toThrow(/doesn’t answer/)
    await expect(discoverServer(origin, async () => { throw new TypeError('Network request failed') })).rejects.toThrow(/Couldn’t reach/)
  })
})

describe('the photo permission', () => {
  it('is asked for only when the server lists it', () => {
    expect(identity.scopes).toEqual(['slates:read', 'slates:add-photo'])
    expect(scopesFor({ scopes_supported: ['slates:read', 'slates:add-photo'] }, identity.scopes)).toEqual(['slates:read', 'slates:add-photo'])
    expect(scopesFor({ scopes_supported: ['slates:read', 'slates:write'] }, identity.scopes)).toEqual(['slates:read'])
    expect(scopesFor({}, identity.scopes)).toEqual(['slates:read'])
    expect(scopesFor(null, identity.scopes)).toEqual(['slates:read'])
  })
  it('says whether the server takes photos', () => {
    expect(supportsPhotos({ scopes_supported: ['slates:add-photo'] })).toBe(true)
    expect(supportsPhotos({ scopes_supported: ['slates:write'] })).toBe(false)
    expect(supportsPhotos(undefined)).toBe(false)
  })
})
