// The API the viewer uses: /api/v1 with a viewer token (account.get, slates.list, slates.get,
// presentations.get, slates.live), and its one write, slates.addPhoto. The token is refreshed once, shared by every call waiting on it, when it is about to
// lapse or the server answers 401. Pure: fetch and the token store are passed in.
import { needsRefresh, OAuthError, type TokenSet } from './oauth'
import { deckFrom, type Deck } from './deck'
import { AccessBlockedError, InstallChangedError, isAccessInterception, PhonesOffError, UnreachableError } from './install'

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
  /** Whether the person may edit this slate (and so add photos to it). */
  canEdit: boolean
}

/** What adding a photo answers: the new note, the stored photo and the slate's new revision. */
export type PhotoAdded = { nodeId: string | null; url: string; width: number; height: number; revision: number | null; outcome: 'saved' | 'suggested' }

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

/** The sign-in on this phone predates photos, or the person left photos off: sign in again and allow them. */
export class NeedsPhotoPermission extends Error {
  constructor() {
    super('To add photos, sign in again and allow photos.')
    this.name = 'NeedsPhotoPermission'
  }
}

export class OfflineError extends Error {
  constructor() {
    super('You’re offline.')
    this.name = 'OfflineError'
  }
}

type FetchLike = (url: string, init?: any) => Promise<{ ok: boolean; status: number; url?: string; headers?: { get(name: string): string | null }; json(): Promise<any> }>

// What Cloudflare (or another proxy in front) answers when the server or its tunnel is down.
const UNREACHABLE = [502, 503, 504, 520, 521, 522, 523, 524, 530]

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
          if (e instanceof UnreachableError) throw new OfflineError()
          // The server switched phones off, sits behind a sign-in page, or is not the install this
          // phone signed in to: said as it is, never turned into a sign-out (which would send the
          // refresh token to it to revoke).
          if (e instanceof PhonesOffError || e instanceof AccessBlockedError || e instanceof InstallChangedError) throw e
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

  type CallOptions = { query?: Record<string, string | number | undefined>; method?: 'GET' | 'POST'; body?: unknown; headers?: Record<string, string> }

  async function call(path: string, opts: CallOptions = {}): Promise<any> {
    const { query = {}, method = 'GET', body: payload, headers = {} } = opts
    const qs = Object.entries(query)
      .filter(([, v]) => v !== undefined && v !== '')
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
      .join('&')
    const url = `${base}${path}${qs ? `?${qs}` : ''}`
    const json = payload === undefined ? undefined : JSON.stringify(payload)
    const send = async (tokens: TokenSet) => {
      try {
        return await deps.fetch(url, {
          ...(method !== 'GET' && { method }),
          headers: { authorization: `Bearer ${tokens.accessToken}`, accept: 'application/json', ...(json !== undefined && { 'content-type': 'application/json' }), ...headers },
          ...(json !== undefined && { body: json }),
        })
      } catch {
        throw new OfflineError()
      }
    }
    const answered = (r: Awaited<ReturnType<typeof send>>) => {
      // A tunnel that is down answers with Cloudflare's own HTML error page (530, 502): unreachable, not a sign-in page.
      if (UNREACHABLE.includes(r.status)) throw new OfflineError()
      if (isAccessInterception(r, deps.origin)) throw new AccessBlockedError(deps.origin)
      return r
    }
    let tokens = await currentTokens()
    let res = answered(await send(tokens))
    if (res.status === 401) {
      tokens = await refreshOnce(tokens)
      res = answered(await send(tokens))
      if (res.status === 401) throw new SignedOutError()
    }
    let body: any = null
    try {
      body = await res.json()
    } catch {
      body = null
    }
    if (res.status === 403 && /^phones?_off$/.test(String(body?.error?.code ?? ''))) throw new PhonesOffError(deps.origin)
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
      const b = await call('/slates', { query: { scope: opts.scope ?? 'mine', q: opts.q?.trim() || undefined, limit: opts.limit ?? 100 } })
      return Array.isArray(b?.slates) ? b.slates : []
    },
    async getSlate(shareId: string): Promise<SlateRead> {
      // limit=1: the note list is a page of the read; the engine document comes whole with include=full.
      const b = await call(`/slates/${enc(shareId)}`, { query: { include: 'full', limit: 1 } })
      if (!b?.document) throw new ApiError(422, 'no_document', 'This slate can’t be shown in the app yet.')
      return {
        shareId,
        name: b.name ?? b.document?.options?.name ?? 'Untitled slate',
        revision: typeof b.revision === 'number' ? b.revision : null,
        url: b.url ?? null,
        document: b.document,
        canEdit: b.access?.canEdit === true,
      }
    },
    /** The slate's revision alone (one note's id, no document): what live updates poll. */
    async revision(shareId: string): Promise<number | null> {
      const b = await call(`/slates/${enc(shareId)}`, { query: { limit: 1, fields: 'id' } })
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
    /**
     * Adds a photo to the slate as a picture note (slates.addPhoto). base64 is the photo (JPEG);
     * center the middle of the screen in canvas units, when the canvas said where that is. The
     * idempotency key makes a retry of the same photo add it once.
     */
    async addPhoto(shareId: string, input: { base64: string; center?: { x: number; y: number } | null; idempotencyKey: string }): Promise<PhotoAdded> {
      try {
        const b = await call(`/slates/${enc(shareId)}/photos`, {
          method: 'POST',
          body: { photo: input.base64, ...(input.center && { center: { x: input.center.x, y: input.center.y } }) },
          headers: { 'idempotency-key': input.idempotencyKey },
        })
        return {
          nodeId: typeof b?.nodeId === 'string' ? b.nodeId : null,
          url: String(b?.url ?? ''),
          width: Number(b?.width) || 0,
          height: Number(b?.height) || 0,
          revision: typeof b?.revision === 'number' ? b.revision : null,
          outcome: b?.outcome === 'suggested' ? 'suggested' : 'saved',
        }
      } catch (e) {
        if (!(e instanceof ApiError)) throw e
        // A sign-in without the photo permission (an older one, or photos left off).
        if (e.status === 403 && e.code === 'insufficient_scope') throw new NeedsPhotoPermission()
        if (e.status === 403 || e.status === 404) throw new ApiError(e.status, e.code, 'You can’t edit this slate.')
        if (e.status === 413) throw new ApiError(413, e.code, 'Photos must be under 8 MB.')
        if (e.status === 415) throw new ApiError(415, e.code, 'Send a JPEG, PNG or WebP photo.')
        if (e.status === 429) throw new ApiError(429, e.code, 'You’ve added a lot of photos this hour. Try again later.')
        throw e
      }
    },
  }
}

export type Api = ReturnType<typeof createApi>
