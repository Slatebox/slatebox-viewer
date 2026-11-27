// Offline copies: the last slate list and the slates opened most recently, per server and account,
// so they open with no connection. Signing out removes that account's copies. Pure: the file store
// is passed in (src/platform/files.ts on the phone, a Map in the tests).
import type { SlateSummary } from './api'
import type { Deck } from './deck'

export type FileStore = {
  read(name: string): Promise<string | null>
  write(name: string, text: string): Promise<void>
  remove(name: string): Promise<void>
  list(): Promise<string[]>
}

export type CachedSlate = { shareId: string; name: string; revision: number | null; document: any; deck?: Deck | null; savedAt: number; openedAt: number }
export type CachedList = { slates: SlateSummary[]; savedAt: number }

type Index = { slates: { shareId: string; name: string; openedAt: number; savedAt: number }[] }

/** A file-name-safe key for one account on one server. */
export function namespaceFor(origin: string, accountId: string): string {
  const safe = (s: string) => s.replace(/^https:\/\//, '').replace(/[^A-Za-z0-9._-]/g, '_')
  return `${safe(origin)}__${safe(accountId)}`
}

export function createCache(store: FileStore, opts: { maxSlates?: number; now?: () => number } = {}) {
  const max = opts.maxSlates ?? 25
  const now = opts.now ?? Date.now
  const indexName = (ns: string) => `${ns}.index.json`
  const listName = (ns: string) => `${ns}.list.json`
  const slateName = (ns: string, shareId: string) => `${ns}.slate.${shareId.replace(/[^A-Za-z0-9_-]/g, '_')}.json`

  const readJson = async <T>(name: string): Promise<T | null> => {
    const text = await store.read(name).catch(() => null)
    if (!text) return null
    try {
      return JSON.parse(text) as T
    } catch {
      return null
    }
  }
  const readIndex = async (ns: string): Promise<Index> => (await readJson<Index>(indexName(ns))) ?? { slates: [] }

  return {
    async saveList(ns: string, slates: SlateSummary[]) {
      await store.write(listName(ns), JSON.stringify({ slates, savedAt: now() } satisfies CachedList))
    },
    getList: (ns: string) => readJson<CachedList>(listName(ns)),

    /** Keeps a slate for offline viewing; the oldest-opened beyond `max` are dropped. */
    async saveSlate(ns: string, slate: { shareId: string; name: string; revision: number | null; document: any; deck?: Deck | null }) {
      const at = now()
      const entry: CachedSlate = { ...slate, savedAt: at, openedAt: at }
      await store.write(slateName(ns, slate.shareId), JSON.stringify(entry))
      const index = await readIndex(ns)
      const rest = index.slates.filter((s) => s.shareId !== slate.shareId)
      const next = [{ shareId: slate.shareId, name: slate.name, openedAt: at, savedAt: at }, ...rest]
      const keep = next.slice(0, max)
      for (const dropped of next.slice(max)) await store.remove(slateName(ns, dropped.shareId)).catch(() => {})
      await store.write(indexName(ns), JSON.stringify({ slates: keep } satisfies Index))
    },
    getSlate: (ns: string, shareId: string) => readJson<CachedSlate>(slateName(ns, shareId)),

    /** The slates kept offline, most recently opened first. */
    async recent(ns: string) {
      return (await readIndex(ns)).slates
    },

    /** Removes everything kept for one account on one server (on sign-out). */
    async clear(ns: string) {
      const names = await store.list().catch(() => [] as string[])
      for (const name of names) if (name.startsWith(`${ns}.`)) await store.remove(name).catch(() => {})
    },
  }
}

export type Cache = ReturnType<typeof createCache>
