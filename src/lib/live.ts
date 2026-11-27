// Live updates for an open slate, read only. The relay is used as a doorbell: the viewer holds a
// read seat in the slate's room (slates.live) and listens. When someone edits, the relay forwards a
// Yjs update; the viewer then reads the slate's revision over REST and, once it has moved, asks the
// screen to redraw from the server's copy. The socket never sends a byte, so the viewer can't write
// to the room even if the relay let it (and the seat is role read, so the relay doesn't).
//
// Without a relay (503), when the relay refuses the seat again and again, or while it is down, the
// watcher polls the revision instead, and tries the relay again now and then.
//
// Pure: the seat, the revision read, the socket and the timers are passed in.
import type { LiveSeat } from './api'

export type SocketLike = {
  binaryType?: string
  onopen: ((ev?: any) => void) | null
  onmessage: ((ev: { data: any }) => void) | null
  onclose: ((ev: { code?: number }) => void) | null
  onerror: ((ev?: any) => void) | null
  close(code?: number): void
}

export type LiveMode = 'connecting' | 'live' | 'polling' | 'stopped'

export type LiveDeps = {
  /** The server's origin: a ws:// relay is accepted only for an http:// server. */
  origin: string
  seat(): Promise<LiveSeat>
  /** The slate's revision (save count), or null when the server doesn't say. */
  revision(): Promise<number | null>
  connect(url: string): SocketLike
  /** The slate changed on the server: read it again and redraw. */
  onChange(revision: number | null): void
  onMode?(mode: LiveMode): void
  /** The revision on screen when watching starts. */
  revisionNow?: number | null
  now?: () => number
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (t: unknown) => void
  /** How often to read the revision without a relay. */
  pollMs?: number
  /** How often to try the relay again while polling. */
  relayRetryMs?: number
}

/** Waits before reading the revision after the relay rings: a save lands a moment after the edit. */
export const SETTLE_MS = [1500, 4000, 10000]
export const POLL_MS = 20_000
export const RELAY_RETRY_MS = 5 * 60_000
const RENEW_AHEAD_S = 60
const MAX_REFUSALS = 3
const MAX_RECONNECTS = 5

/** The relay's address for a seat, as y-websocket builds it: <wsUrl>/<room>?token=<token>. */
export function relayUrl(seat: LiveSeat, origin: string): string | null {
  if (!seat || typeof seat.wsUrl !== 'string' || typeof seat.room !== 'string' || !seat.room || typeof seat.token !== 'string' || !seat.token) return null
  let ws: URL
  try {
    ws = new URL(seat.wsUrl)
  } catch {
    return null
  }
  // The token is a credential: never over plain ws unless the server itself is plain http.
  const plainOk = origin.startsWith('http://')
  if (ws.protocol !== 'wss:' && !(ws.protocol === 'ws:' && plainOk)) return null
  const base = seat.wsUrl.replace(/\/+$/, '')
  return `${base}/${encodeURIComponent(seat.room)}?token=${encodeURIComponent(seat.token)}`
}

export type RelayFrame = 'edit' | 'sync' | 'presence' | 'refused' | 'other'

/** What a relay frame is. Binary frames are y-websocket messages: varuint type, then for sync a varuint step. */
export function classifyFrame(data: any): RelayFrame {
  if (typeof data === 'string') return /unauthenticated|forbidden|expired/i.test(data) ? 'refused' : 'other'
  let bytes: Uint8Array | null = null
  if (data instanceof Uint8Array) bytes = data
  else if (data instanceof ArrayBuffer) bytes = new Uint8Array(data)
  else if (data && typeof data === 'object' && typeof data.byteLength === 'number' && data.buffer instanceof ArrayBuffer) {
    bytes = new Uint8Array(data.buffer, data.byteOffset ?? 0, data.byteLength)
  }
  if (!bytes || bytes.length < 1) return 'other'
  const type = bytes[0]
  // messageSync = 0: step 1 (0) is the relay asking what this side holds; step 2 (1) answers a
  // step 1 (never asked here); update (2) is an edit someone made.
  if (type === 0) return bytes.length > 1 && bytes[1] === 2 ? 'edit' : 'sync'
  // messageAwareness = 1: who is here and where their pointer is. Not an edit.
  if (type === 1) return 'presence'
  // messageAuth = 2: the relay says this socket may not be here.
  if (type === 2) return 'refused'
  return 'other'
}

export function createLiveWatcher(deps: LiveDeps) {
  const now = deps.now ?? Date.now
  const setTimer = deps.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms))
  const clearTimer = deps.clearTimer ?? ((t: unknown) => clearTimeout(t as any))
  const pollMs = deps.pollMs ?? POLL_MS
  const relayRetryMs = deps.relayRetryMs ?? RELAY_RETRY_MS

  let known: number | null = deps.revisionNow ?? null
  let stopped = true
  let mode: LiveMode = 'stopped'
  let socket: SocketLike | null = null
  let seatExp = 0
  let refusals = 0
  let reconnects = 0
  let generation = 0
  const timers = new Set<unknown>()
  let checkTimer: unknown = null
  let checkAttempt = 0
  let checking = false
  let pollTimer: unknown = null
  let renewTimer: unknown = null
  let relayRetryTimer: unknown = null

  const later = (fn: () => void, ms: number) => {
    const t = setTimer(() => {
      timers.delete(t)
      fn()
    }, ms)
    timers.add(t)
    return t
  }
  const cancel = (t: unknown) => {
    if (t == null) return
    timers.delete(t)
    clearTimer(t)
  }

  function setMode(next: LiveMode) {
    if (mode === next) return
    mode = next
    deps.onMode?.(next)
  }

  /** Read the revision; redraw when it moved. Returns whether it moved. */
  async function check(): Promise<boolean> {
    if (stopped || checking) return false
    checking = true
    const gen = generation
    try {
      const rev = await deps.revision()
      if (stopped || gen !== generation) return false
      if (rev !== null && rev !== known) {
        known = rev
        deps.onChange(rev)
        return true
      }
      return false
    } catch {
      return false
    } finally {
      checking = false
    }
  }

  /** The relay rang: read the revision after the save has had time to land, a few times if needed. */
  function rang() {
    cancel(checkTimer)
    checkAttempt = 0
    const step = () => {
      checkTimer = later(async () => {
        checkTimer = null
        const moved = await check()
        if (!moved && !stopped && ++checkAttempt < SETTLE_MS.length) step()
      }, SETTLE_MS[checkAttempt])
    }
    step()
  }

  function dropSocket() {
    const s = socket
    socket = null
    if (!s) return
    s.onopen = s.onmessage = s.onclose = s.onerror = null
    try {
      s.close()
    } catch {
      /* already closed */
    }
  }

  function startPolling() {
    dropSocket()
    cancel(renewTimer)
    renewTimer = null
    setMode('polling')
    const tick = () => {
      pollTimer = later(async () => {
        pollTimer = null
        await check()
        if (!stopped) tick()
      }, pollMs)
    }
    if (pollTimer == null) tick()
    // Try the relay again now and then: it may come back.
    cancel(relayRetryTimer)
    relayRetryTimer = later(() => {
      relayRetryTimer = null
      if (!stopped && mode === 'polling') {
        cancel(pollTimer)
        pollTimer = null
        void join()
      }
    }, relayRetryMs)
  }

  async function join() {
    if (stopped) return
    const gen = ++generation
    setMode('connecting')
    let seat: LiveSeat
    try {
      seat = await deps.seat()
    } catch {
      // No relay here (503), the slate went away (404), or offline: poll instead.
      if (!stopped && gen === generation) startPolling()
      return
    }
    if (stopped || gen !== generation) return
    const url = relayUrl(seat, deps.origin)
    if (!url) return startPolling()
    seatExp = typeof seat.exp === 'number' ? seat.exp : 0
    open(url, gen)
  }

  function open(url: string, gen: number) {
    dropSocket()
    let s: SocketLike
    try {
      s = deps.connect(url)
    } catch {
      return startPolling()
    }
    socket = s
    try {
      s.binaryType = 'arraybuffer'
    } catch {
      /* not settable */
    }
    let refused = false
    s.onopen = () => {
      if (gen !== generation || stopped) return
      reconnects = 0
      setMode('live')
      scheduleRenewal(gen)
      // Edits made while there was no socket: one read covers them.
      void check()
    }
    s.onmessage = (ev) => {
      if (gen !== generation || stopped) return
      const kind = classifyFrame(ev?.data)
      if (kind === 'edit') {
        refusals = 0
        rang()
      } else if (kind === 'sync') refusals = 0
      else if (kind === 'refused') {
        refused = true
        dropSocket()
        refusedAgain()
      }
    }
    s.onclose = (ev) => {
      if (gen !== generation || stopped || refused) return
      socket = null
      const code = ev?.code
      // 4401: the token is wrong or ran out; 4403: not enough for this room.
      if (code === 4401 || code === 4403) return refusedAgain()
      reconnect()
    }
    s.onerror = () => {
      /* onclose follows */
    }
  }

  function refusedAgain() {
    if (++refusals >= MAX_REFUSALS) return startPolling()
    void join()
  }

  function reconnect() {
    // The relay keeps dropping: poll until it is back.
    if (reconnects >= MAX_RECONNECTS) {
      reconnects = 0
      return startPolling()
    }
    setMode('connecting')
    const wait = Math.min(30_000, 1000 * 2 ** Math.min(reconnects++, 5))
    later(() => {
      if (!stopped) void join()
    }, wait)
  }

  function scheduleRenewal(gen: number) {
    cancel(renewTimer)
    renewTimer = null
    if (!seatExp) return
    const ms = Math.max(5_000, seatExp * 1000 - RENEW_AHEAD_S * 1000 - now())
    renewTimer = later(() => {
      renewTimer = null
      if (!stopped && gen === generation) void join()
    }, ms)
  }

  return {
    start() {
      if (!stopped) return
      stopped = false
      refusals = 0
      reconnects = 0
      void join()
    },
    stop() {
      stopped = true
      generation++
      dropSocket()
      for (const t of [...timers]) cancel(t)
      checkTimer = pollTimer = renewTimer = relayRetryTimer = null
      setMode('stopped')
    },
    /** The screen drew this revision (from its own read): don't redraw for it again. */
    shown(revision: number | null) {
      if (revision !== null) known = revision
    },
    get mode() {
      return mode
    },
  }
}

export type LiveWatcher = ReturnType<typeof createLiveWatcher>
