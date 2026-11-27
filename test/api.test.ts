import { describe, expect, it } from 'vitest'
import { ApiError, createApi, NeedsPhotoPermission, OfflineError, SignedOutError } from '../src/lib/api'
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
    expect(await h.api.getSlate('a1')).toEqual({ shareId: 'a1', name: 'Plan', revision: 4, url: `${origin}/canvas/a1`, document: { nodes: [] }, canEdit: false })
    expect(h.calls[0].url).toBe(`${origin}/api/v1/slates/a1?include=full&limit=1`)
  })
  it('reads whether the person may edit the slate (and so add photos)', async () => {
    const editor = harness(() => ({ status: 200, body: { name: 'Plan', revision: 4, document: { nodes: [] }, access: { role: 'EDIT', canEdit: true } } }))
    expect((await editor.api.getSlate('a1')).canEdit).toBe(true)
    const reader = harness(() => ({ status: 200, body: { name: 'Plan', revision: 4, document: { nodes: [] }, access: { role: 'READ', canEdit: false } } }))
    expect((await reader.api.getSlate('a1')).canEdit).toBe(false)
    const odd = harness(() => ({ status: 200, body: { name: 'Plan', revision: 4, document: { nodes: [] }, access: { canEdit: 'yes' } } }))
    expect((await odd.api.getSlate('a1')).canEdit).toBe(false)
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

describe('api.addPhoto', () => {
  function photoHarness(answers: Array<{ status: number; body: any }>) {
    const sent: { url: string; init: any }[] = []
    let refreshes = 0
    let tokens: TokenSet = fresh(1)
    const api = createApi({
      origin,
      now: () => 0,
      fetch: async (url, init) => {
        sent.push({ url, init })
        const r = answers[Math.min(sent.length - 1, answers.length - 1)]
        return { ok: r.status < 400, status: r.status, json: async () => r.body }
      },
      getTokens: async () => tokens,
      saveTokens: async (t) => {
        tokens = t
      },
      refresh: async () => fresh(++refreshes + 1),
    })
    return { api, sent, get refreshes() { return refreshes } }
  }
  const ok = { status: 201, body: { ok: true, nodeId: 'p1', url: 'https://files.x/a.jpg', width: 40, height: 80, revision: 7, outcome: 'saved' } }

  it('posts the photo as JSON with the bearer token and the idempotency key', async () => {
    const h = photoHarness([ok])
    const added = await h.api.addPhoto('a/1', { base64: 'QUJD', center: { x: 10, y: 20 }, idempotencyKey: 'photo-1' })
    expect(added).toEqual({ nodeId: 'p1', url: 'https://files.x/a.jpg', width: 40, height: 80, revision: 7, outcome: 'saved' })
    expect(h.sent).toHaveLength(1)
    const { url, init } = h.sent[0]
    expect(url).toBe(`${origin}/api/v1/slates/a%2F1/photos`)
    expect(init.method).toBe('POST')
    expect(init.headers).toMatchObject({ authorization: 'Bearer at1', 'content-type': 'application/json', 'idempotency-key': 'photo-1' })
    expect(JSON.parse(init.body)).toEqual({ photo: 'QUJD', center: { x: 10, y: 20 } })
  })
  it('leaves center out when the canvas did not say where its middle is', async () => {
    const h = photoHarness([ok])
    await h.api.addPhoto('a1', { base64: 'QUJD', center: null, idempotencyKey: 'k' })
    expect(JSON.parse(h.sent[0].init.body)).toEqual({ photo: 'QUJD' })
  })
  it('refreshes once on 401 and sends the same photo again with the same key', async () => {
    const h = photoHarness([{ status: 401, body: {} }, ok])
    await h.api.addPhoto('a1', { base64: 'QUJD', idempotencyKey: 'k' })
    expect(h.refreshes).toBe(1)
    expect(h.sent.map((c) => c.init.headers.authorization)).toEqual(['Bearer at1', 'Bearer at2'])
    expect(h.sent.map((c) => c.init.headers['idempotency-key'])).toEqual(['k', 'k'])
    expect(h.sent[1].init.body).toBe(h.sent[0].init.body)
  })
  it('reads a sign-in without the photo permission as NeedsPhotoPermission', async () => {
    const h = photoHarness([{ status: 403, body: { error: { code: 'insufficient_scope', message: 'This connection lacks the slates:add-photo permission.' } } }])
    await expect(h.api.addPhoto('a1', { base64: 'QUJD', idempotencyKey: 'k' })).rejects.toBeInstanceOf(NeedsPhotoPermission)
  })
  it.each([
    [403, 'forbidden', 'You can’t edit this slate.'],
    [404, 'not_found', 'You can’t edit this slate.'],
    [413, 'photo_too_large', 'Photos must be under 8 MB.'],
    [415, 'unsupported_photo', 'Send a JPEG, PNG or WebP photo.'],
  ])('answers %i in short words', async (status, code, message) => {
    const h = photoHarness([{ status, body: { error: { code, message: 'server words' } } }])
    await expect(h.api.addPhoto('a1', { base64: 'QUJD', idempotencyKey: 'k' })).rejects.toMatchObject({ status, message })
  })
  it('reads a network failure as offline', async () => {
    const api = createApi({ origin, fetch: async () => { throw new TypeError('Network request failed') }, getTokens: async () => fresh(1), saveTokens: async () => {}, refresh: async () => fresh(2) })
    await expect(api.addPhoto('a1', { base64: 'QUJD', idempotencyKey: 'k' })).rejects.toBeInstanceOf(OfflineError)
  })
})
