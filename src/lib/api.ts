// The read API the viewer uses: /api/v1 with a viewer token (account.get, slates.list, slates.get,
// presentations.get, slates.live). The token is refreshed once, shared by every call waiting on it, when it is about to
// lapse or the server answers 401. Pure: fetch and the token store are passed in.
import { needsRefresh, OAuthError, type TokenSet } from './oauth'
import { deckFrom, type Deck } from './deck'

export type Account = { id: string; name: string; email: string | null; team: { name?: string } | null }

export type SlateSummary = {
  shareId: string
  name: string
  description: string
  visibility: 'private' | 'unlisted' | 'public'
  owner: 'you' | 'team'
  updated: string | null
  url: string
}

export type SlateRead = {
  shareId: string
  name: string
  revision: number | null
  url: string | null
  /** The slate as the engine loads it (include=full). */
  document: any
}

export type LiveSeat = { wsUrl: string; room: string; token: string; exp: number; role: 'read' }

export class ApiError extends Error {
  status: number
  code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

/** The person has to sign in again (the refresh token was refused or the connection was removed). */
export class SignedOutError extends Error {
  constructor() {
    super('You were signed out. Sign in again.')
    this.name = 'SignedOutError'
  }
}

export class OfflineError extends Error {
  constructor() {
    super('You’re offline.')
    this.name = 'OfflineError'
  }
}

type FetchLike = (url: string, init?: any) => Promise<{ ok: boolean; status: number; json(): Promise<any> }>

export type ApiDeps = {
  origin: string
  fetch: FetchLike
  getTokens(): Promise<TokenSet | null>
  saveTokens(tokens: TokenSet): Promise<void>
  /** Trades the refresh token for a fresh pair (oauth.refreshTokens bound to this server). */
  refresh(tokens: TokenSet): Promise<TokenSet>
  now?: () => number
}

export function createApi(deps: ApiDeps) {
  const now = deps.now ?? Date.now
  const base = `${deps.origin}/api/v1`
  let refreshing: Promise<TokenSet> | null = null

  async function refreshOnce(stale: TokenSet): Promise<TokenSet> {
    if (!refreshing) {
      refreshing = (async () => {
        try {
          const fresh = await deps.refresh(stale)
          await deps.saveTokens(fresh)
          return fresh
        } catch (e) {
          if (e instanceof OAuthError && e.code === 'offline') throw new OfflineError()
          throw new SignedOutError()
        }
      })().finally(() => {
        refreshing = null
      })
    }
    return refreshing
  }

  async function currentTokens(): Promise<TokenSet> {
    const tokens = await deps.getTokens()
    if (!tokens) throw new SignedOutError()
    return needsRefresh(tokens, now()) ? refreshOnce(tokens) : tokens
  }

  async function call(path: string, query: Record<string, string | number | undefined> = {}): Promise<any> {
    const qs = Object.entries(query)
      .filter(([, v]) => v !== undefined && v !== '')
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
      .join('&')
    const url = `${base}${path}${qs ? `?${qs}` : ''}`
    const send = async (tokens: TokenSet) => {
      try {
        return await deps.fetch(url, { headers: { authorization: `Bearer ${tokens.accessToken}`, accept: 'application/json' } })
      } catch {
        throw new OfflineError()
      }
    }
    let tokens = await currentTokens()
    let res = await send(tokens)
    if (res.status === 401) {
      tokens = await refreshOnce(tokens)
      res = await send(tokens)
      if (res.status === 401) throw new SignedOutError()
    }
    let body: any = null
    try {
      body = await res.json()
    } catch {
      body = null
    }
    if (!res.ok) throw new ApiError(res.status, body?.error?.code ?? `http_${res.status}`, body?.error?.message ?? 'The server refused that.')
    return body
  }

  const enc = encodeURIComponent

  return {
    async me(): Promise<Account> {
      const b = await call('/me')
      return { id: b.id, name: b.name ?? '', email: b.email ?? null, team: b.team ?? null }
    },
    async listSlates(opts: { scope?: 'mine' | 'team'; q?: string; limit?: number } = {}): Promise<SlateSummary[]> {
      const b = await call('/slates', { scope: opts.scope ?? 'mine', q: opts.q?.trim() || undefined, limit: opts.limit ?? 100 })
      return Array.isArray(b?.slates) ? b.slates : []
    },
    async getSlate(shareId: string): Promise<SlateRead> {
      // limit=1: the note list is a page of the read; the engine document comes whole with include=full.
      const b = await call(`/slates/${enc(shareId)}`, { include: 'full', limit: 1 })
      if (!b?.document) throw new ApiError(422, 'no_document', 'This slate can’t be shown in the app yet.')
      return {
        shareId,
        name: b.name ?? b.document?.options?.name ?? 'Untitled slate',
        revision: typeof b.revision === 'number' ? b.revision : null,
        url: b.url ?? null,
        document: b.document,
      }
    },
    /** The slate's revision alone (one note's id, no document): what live updates poll. */
    async revision(shareId: string): Promise<number | null> {
      const b = await call(`/slates/${enc(shareId)}`, { limit: 1, fields: 'id' })
      return typeof b?.revision === 'number' ? b.revision : null
    },
    /**
     * The slate's presentation deck (presentations.get: the reader's own latest, else the slate's
     * published one), or null when it has none or the server can't say which notes each step shows.
     */
    async presentation(shareId: string): Promise<Deck | null> {
      try {
        return deckFrom(await call(`/slates/${enc(shareId)}/presentation`))
      } catch (e) {
        // No deck yet (404), or a server whose viewer sign-in doesn't read decks (403).
        if (e instanceof ApiError && (e.status === 404 || e.status === 403)) return null
        throw e
      }
    },
    live(shareId: string): Promise<LiveSeat> {
      return call(`/slates/${enc(shareId)}/live`)
    },
  }
}

export type Api = ReturnType<typeof createApi>
