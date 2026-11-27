import { describe, expect, it } from 'vitest'
import { ApiError, createApi, OfflineError, SignedOutError } from '../src/lib/api'
import { OAuthError, type TokenSet } from '../src/lib/oauth'

const origin = 'https://test.slatebox.com'
const fresh = (n: number, expiresAt = 10_000_000): TokenSet => ({ accessToken: `at${n}`, refreshToken: `rt${n}`, expiresAt, scope: 'slates:read' })

function harness(routes: (url: string, auth: string) => { status: number; body: any }, start: TokenSet | null = fresh(1)) {
  let tokens = start
  const calls: { url: string; auth: string }[] = []
  let refreshes = 0
  const api = createApi({
    origin,
    now: () => 0,
    fetch: async (url, init) => {
      const auth = init.headers.authorization
      calls.push({ url, auth })
      const r = routes(url, auth)
      return { ok: r.status < 400, status: r.status, json: async () => r.body }
    },
    getTokens: async () => tokens,
    saveTokens: async (t) => {
      tokens = t
    },
    refresh: async () => {
      refreshes++
      return fresh(refreshes + 1)
    },
  })
  return { api, calls, get tokens() { return tokens }, get refreshes() { return refreshes } }
}

describe('api', () => {
  it('lists slates with the bearer token', async () => {
    const h = harness(() => ({ status: 200, body: { slates: [{ shareId: 'a1', name: 'Plan' }] } }))
    expect(await h.api.listSlates({ q: ' plan ' })).toEqual([{ shareId: 'a1', name: 'Plan' }])
    expect(h.calls[0]).toEqual({ url: `${origin}/api/v1/slates?scope=mine&q=plan&limit=100`, auth: 'Bearer at1' })
  })
  it('reads a slate whole for the engine', async () => {
    const h = harness(() => ({ status: 200, body: { name: 'Plan', revision: 4, url: `${origin}/canvas/a1`, document: { nodes: [] } } }))
    expect(await h.api.getSlate('a1')).toEqual({ shareId: 'a1', name: 'Plan', revision: 4, url: `${origin}/canvas/a1`, document: { nodes: [] } })
    expect(h.calls[0].url).toBe(`${origin}/api/v1/slates/a1?include=full&limit=1`)
  })
  it('reads the slate\'s deck, and none when it has none', async () => {
    const deck = { presentationId: 'p1', version: 2, style: null, steps: [{ step: 0, layout: 'group', caption: 'Hi', nodeIds: ['n1'], box: null, fill: 0.86, hide: [], duration: 3200 }] }
    const h = harness((url) => (url.includes('/a1/') ? { status: 200, body: deck } : { status: 404, body: { error: { code: 'not_found', message: 'none' } } }))
    expect((await h.api.presentation('a1'))?.steps[0].nodeIds).toEqual(['n1'])
    expect(h.calls[0].url).toBe(`${origin}/api/v1/slates/a1/presentation`)
    expect(await h.api.presentation('b2')).toBeNull()
    // A server that can't say which notes a step shows: Present steps through the notes instead.
    const old = harness(() => ({ status: 200, body: { steps: [{ step: 0, layout: 'group', caption: 'x', notes: 3 }] } }))
    expect(await old.api.presentation('a1')).toBeNull()
    const refused = harness(() => ({ status: 500, body: {} }))
    await expect(refused.api.presentation('a1')).rejects.toBeInstanceOf(ApiError)
  })
  it('refreshes once on 401 and retries with the new token', async () => {
    const h = harness((_url, auth) => (auth === 'Bearer at1' ? { status: 401, body: {} } : { status: 200, body: { id: 'u1', name: 'Ann', email: 'a@x.test', team: null } }))
    expect(await h.api.me()).toEqual({ id: 'u1', name: 'Ann', email: 'a@x.test', team: null })
    expect(h.refreshes).toBe(1)
    expect(h.tokens?.accessToken).toBe('at2')
  })
  it('refreshes ahead of a lapsing token, once for calls made together', async () => {
    const h = harness(() => ({ status: 200, body: { slates: [] } }), fresh(1, 30_000))
    await Promise.all([h.api.listSlates(), h.api.listSlates(), h.api.listSlates()])
    expect(h.refreshes).toBe(1)
    expect(h.calls.every((c) => c.auth === 'Bearer at2')).toBe(true)
  })
  it('reads a refused refresh as signed out', async () => {
    const api = createApi({
      origin,
      fetch: async () => ({ ok: false, status: 401, json: async () => ({}) }),
      getTokens: async () => fresh(1),
      saveTokens: async () => {},
      refresh: async () => {
        throw new OAuthError('invalid_grant', 'nope')
      },
    })
    await expect(api.listSlates()).rejects.toBeInstanceOf(SignedOutError)
  })
  it('reads no tokens as signed out', async () => {
    const h = harness(() => ({ status: 200, body: {} }), null)
    await expect(h.api.me()).rejects.toBeInstanceOf(SignedOutError)
  })
  it('reads a network failure as offline', async () => {
    const api = createApi({ origin, fetch: async () => { throw new TypeError('Network request failed') }, getTokens: async () => fresh(1), saveTokens: async () => {}, refresh: async () => fresh(2) })
    await expect(api.listSlates()).rejects.toBeInstanceOf(OfflineError)
  })
  it('reads a refresh that cannot reach the server as offline, not signed out', async () => {
    const api = createApi({ origin, now: () => 0, fetch: async () => ({ ok: true, status: 200, json: async () => ({}) }), getTokens: async () => fresh(1, 1), saveTokens: async () => {}, refresh: async () => { throw new OAuthError('offline', 'x') } })
    await expect(api.listSlates()).rejects.toBeInstanceOf(OfflineError)
  })
  it('passes the server’s error code and message', async () => {
    const h = harness(() => ({ status: 404, body: { error: { code: 'not_found', message: 'Slate not found or unavailable.' } } }))
    await expect(h.api.getSlate('zz')).rejects.toMatchObject({ status: 404, code: 'not_found', message: 'Slate not found or unavailable.' })
    await expect(h.api.getSlate('zz')).rejects.toBeInstanceOf(ApiError)
  })
  it('refuses a read without the engine document', async () => {
    const h = harness(() => ({ status: 200, body: { name: 'x' } }))
    await expect(h.api.getSlate('a1')).rejects.toMatchObject({ code: 'no_document' })
  })
  it('escapes the slate ID in the path', async () => {
    const h = harness(() => ({ status: 200, body: { wsUrl: 'wss://x', room: 'r', token: 't', exp: 1, role: 'read' } }))
    await h.api.live('a/b')
    expect(h.calls[0].url).toBe(`${origin}/api/v1/slates/a%2Fb/live`)
  })
})
