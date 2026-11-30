import { describe, expect, it } from 'vitest'
import { createCache, namespaceFor, type FileStore } from '../src/lib/cache'
import { relativeTime, sectionsByAge } from '../src/lib/format'
import { deleteAccountUrl, parseSlateLink, shareUrl } from '../src/lib/links'
import { readOnlyDocument, viewerSlateOptions } from '../src/lib/readonly'

const memoryStore = (): FileStore & { files: Map<string, string> } => {
  const files = new Map<string, string>()
  return {
    files,
    read: async (n) => files.get(n) ?? null,
    write: async (n, t) => void files.set(n, t),
    remove: async (n) => void files.delete(n),
    list: async () => [...files.keys()],
  }
}

describe('cache', () => {
  const ns = namespaceFor('https://test.slatebox.com', 'user:1')
  it('names one account on one server safely', () => {
    expect(ns).toBe('test.slatebox.com__user_1')
    expect(namespaceFor('https://boards.acme.com:8443', 'u')).toBe('boards.acme.com_8443__u')
  })
  it('keeps the list and slates, newest opened first', async () => {
    let t = 0
    const cache = createCache(memoryStore(), { now: () => ++t })
    await cache.saveList(ns, [{ shareId: 'a', name: 'A' } as any])
    expect((await cache.getList(ns))?.slates).toHaveLength(1)
    await cache.saveSlate(ns, { shareId: 'a', name: 'A', revision: 1, document: { nodes: [1] } })
    await cache.saveSlate(ns, { shareId: 'b', name: 'B', revision: 1, document: { nodes: [2] } })
    await cache.saveSlate(ns, { shareId: 'a', name: 'A2', revision: 2, document: { nodes: [3] } })
    expect((await cache.recent(ns)).map((s) => s.shareId)).toEqual(['a', 'b'])
    expect((await cache.getSlate(ns, 'a'))?.document).toEqual({ nodes: [3] })
  })
  it('keeps a slate\'s deck with it, so Present plays it offline', async () => {
    const cache = createCache(memoryStore())
    const deck = { presentationId: 'p1', version: 1, style: null, steps: [{ layout: 'group', kicker: '', caption: '', nodeIds: ['n1'], box: null, fill: 0.86, hide: [], duration: 3200 }] }
    await cache.saveSlate(ns, { shareId: 'a', name: 'A', revision: 1, document: { nodes: [] }, deck })
    expect((await cache.getSlate(ns, 'a'))?.deck).toEqual(deck)
  })
  it('drops the oldest beyond the limit, files too', async () => {
    const store = memoryStore()
    const cache = createCache(store, { maxSlates: 2 })
    for (const id of ['a', 'b', 'c']) await cache.saveSlate(ns, { shareId: id, name: id, revision: null, document: {} })
    expect((await cache.recent(ns)).map((s) => s.shareId)).toEqual(['c', 'b'])
    expect(await cache.getSlate(ns, 'a')).toBeNull()
  })
  it('clears one account only', async () => {
    const store = memoryStore()
    const cache = createCache(store)
    const other = namespaceFor('https://test.slatebox.com', 'user2')
    await cache.saveSlate(ns, { shareId: 'a', name: 'a', revision: null, document: {} })
    await cache.saveSlate(other, { shareId: 'a', name: 'a', revision: null, document: {} })
    await cache.clear(ns)
    expect(await cache.getSlate(ns, 'a')).toBeNull()
    expect(await cache.getSlate(other, 'a')).not.toBeNull()
  })
  it('reads a damaged file as nothing kept', async () => {
    const store = memoryStore()
    store.files.set(`${ns}.list.json`, '{nope')
    expect(await createCache(store).getList(ns)).toBeNull()
  })
})

describe('links', () => {
  const scheme = 'com.slatebox.viewer'
  it.each([
    ['https://app.slatebox.com/canvas/a1b2c3d4e5', { origin: 'https://app.slatebox.com', shareId: 'a1b2c3d4e5', present: false }],
    ['https://boards.acme.com/canvas/a1/n9', { origin: 'https://boards.acme.com', shareId: 'a1', present: false, nodeId: 'n9' }],
    ['https://boards.acme.com/canvas/a1/n9/embed', { origin: 'https://boards.acme.com', shareId: 'a1', present: false, nodeId: 'n9' }],
    ['https://app.slatebox.com/present/a1', { origin: 'https://app.slatebox.com', shareId: 'a1', present: true }],
    ['com.slatebox.viewer://open?server=https%3A%2F%2Fboards.acme.com&slate=a1&present=1', { origin: 'https://boards.acme.com', shareId: 'a1', present: true }],
  ])('%s', (url, out) => expect(parseSlateLink(url, scheme)).toEqual(out))
  it.each([
    'com.slatebox.viewer://oauth?code=x&state=y',
    'com.slatebox.viewer://open?server=http%3A%2F%2Fboards.acme.com&slate=a1',
    'http://app.slatebox.com/canvas/a1',
    'https://app.slatebox.com/profile',
    'https://app.slatebox.com/canvas/a%20b',
    'https://app.slatebox.com/present/a1/extra',
    'not a url',
  ])('ignores %s', (url) => expect(parseSlateLink(url, scheme)).toBeNull())
  it('shares the web address', () => {
    expect(shareUrl('https://app.slatebox.com', 'a1')).toBe('https://app.slatebox.com/canvas/a1')
    expect(shareUrl('https://app.slatebox.com', 'a1', true)).toBe('https://app.slatebox.com/present/a1')
  })
})

describe('format', () => {
  const now = Date.parse('2026-11-26T12:00:00Z')
  it.each([
    [now - 10_000, 'Just now'],
    [now - 5 * 60_000, '5 min ago'],
    [now - 3 * 3_600_000, '3 h ago'],
    [now - 30 * 3_600_000, 'Yesterday'],
    [now - 4 * 86_400_000, '4 days ago'],
    ['2026-10-02T00:00:00Z', 'Oct 2'],
    ['2025-10-02T00:00:00Z', 'Oct 2, 2025'],
    [null, ''],
    ['garbage', ''],
  ])('%s → %s', (when, out) => expect(relativeTime(when as any, now)).toBe(out))
  it('groups by age', () => {
    const items = [{ updated: '2026-11-26T09:00:00Z' }, { updated: '2026-11-23T09:00:00Z' }, { updated: '2026-01-01T00:00:00Z' }, { updated: null }]
    expect(sectionsByAge(items, now).map((s) => [s.title, s.data.length])).toEqual([['Today', 1], ['This week', 1], ['Earlier', 2]])
  })
})

describe('read-only document', () => {
  it('locks every note and leaves the original alone', () => {
    const doc = { options: { name: 'x' }, nodes: [{ options: { id: 'n1', allowDrag: true } }, {}] }
    const out = readOnlyDocument(doc)
    expect(out.nodes.every((n: any) => n.options.isLocked && !n.options.allowDrag && !n.options.allowMenu && !n.options.allowResize && !n.options.allowContext)).toBe(true)
    expect(out.nodes[0].options.id).toBe('n1')
    expect(doc.nodes[0].options?.allowDrag).toBe(true)
  })
  it('refuses nothing to show', () => expect(() => readOnlyDocument(null)).toThrow())
  it('tells the engine the viewer never edits', () => {
    const o = viewerSlateOptions({ options: { containerStyle: { backgroundColor: '#123' } } }, 'el')
    expect(o.events.isReadOnly()).toBe(true)
    expect(o.allowCollaboration).toBe(false)
    expect(o.showAddNodes).toBe(false)
    expect(o.containerStyle.backgroundColor).toBe('#123')
  })
})

describe('account links', () => {
  it('sends account deletion to the signed-in server\'s Profile page, through its sign-in page', () => {
    expect(deleteAccountUrl('https://app.slatebox.com')).toBe('https://app.slatebox.com/login?to=profile')
    expect(deleteAccountUrl('https://slates.example.com:8443')).toBe('https://slates.example.com:8443/login?to=profile')
  })
})
