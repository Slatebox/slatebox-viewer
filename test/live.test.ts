import { describe, expect, it } from 'vitest'
import { createApi } from '../src/lib/api'
import { classifyFrame, createLiveWatcher, POLL_MS, relayUrl, SETTLE_MS, type LiveMode, type SocketLike } from '../src/lib/live'
import type { LiveSeat } from '../src/lib/api'

const origin = 'https://test.slatebox.com'
const seat = (over: Partial<LiveSeat> = {}): LiveSeat => ({ wsUrl: 'wss://relay.test.slatebox.com', room: 'r1', token: 'tok.sig', exp: 2000, role: 'read', ...over })

// A clock and timers the test moves by hand.
function clock(start = 1_000_000) {
  let t = start
  let id = 0
  const pending = new Map<number, { at: number; fn: () => void }>()
  return {
    now: () => t,
    setTimer: (fn: () => void, ms: number) => {
      pending.set(++id, { at: t + ms, fn })
      return id
    },
    clearTimer: (h: unknown) => {
      pending.delete(h as number)
    },
    async advance(ms: number) {
      const end = t + ms
      for (;;) {
        const next = [...pending.entries()].filter(([, p]) => p.at <= end).sort((a, b) => a[1].at - b[1].at)[0]
        if (!next) break
        pending.delete(next[0])
        t = next[1].at
        next[1].fn()
        await flush()
      }
      t = end
      await flush()
    },
    get pending() {
      return pending.size
    },
  }
}
const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve()
}

class FakeSocket implements SocketLike {
  binaryType = 'blob'
  onopen: SocketLike['onopen'] = null
  onmessage: SocketLike['onmessage'] = null
  onclose: SocketLike['onclose'] = null
  onerror: SocketLike['onerror'] = null
  closed = false
  sent: any[] = []
  constructor(public url: string) {}
  send(data: any) {
    this.sent.push(data)
  }
  close() {
    this.closed = true
  }
  open() {
    this.onopen?.()
  }
  frame(bytes: number[] | string) {
    this.onmessage?.({ data: typeof bytes === 'string' ? bytes : new Uint8Array(bytes).buffer })
  }
  drop(code = 1006) {
    this.onclose?.({ code })
  }
}

function harness(opts: { seat?: () => Promise<LiveSeat>; revisions?: (number | null)[]; revisionNow?: number | null } = {}) {
  const c = clock()
  const sockets: FakeSocket[] = []
  const changes: (number | null)[] = []
  const modes: LiveMode[] = []
  let seats = 0
  let reads = 0
  let rev: number | null = opts.revisions?.[0] ?? 1
  const w = createLiveWatcher({
    origin,
    seat: opts.seat ?? (async () => (seats++, seat())),
    revision: async () => {
      reads++
      return rev
    },
    connect: (url) => {
      const s = new FakeSocket(url)
      sockets.push(s)
      return s
    },
    onChange: (r) => changes.push(r),
    onMode: (m) => modes.push(m),
    revisionNow: opts.revisionNow ?? 1,
    now: c.now,
    setTimer: c.setTimer,
    clearTimer: c.clearTimer,
  })
  return {
    w,
    c,
    sockets,
    changes,
    modes,
    get seats() {
      return seats
    },
    get reads() {
      return reads
    },
    set rev(v: number | null) {
      rev = v
    },
    get last() {
      return sockets[sockets.length - 1]
    },
  }
}

describe('relayUrl', () => {
  it('builds the y-websocket address with the room token', () => {
    expect(relayUrl(seat({ wsUrl: 'wss://relay.test/' }), origin)).toBe('wss://relay.test/r1?token=tok.sig')
  })
  it('never sends the token over plain ws to an https server', () => {
    expect(relayUrl(seat({ wsUrl: 'ws://relay.test' }), origin)).toBeNull()
    expect(relayUrl(seat({ wsUrl: 'ws://10.0.0.5:1234' }), 'http://10.0.0.5:3000')).toBe('ws://10.0.0.5:1234/r1?token=tok.sig')
  })
  it('refuses a seat without a room or token, or with another scheme', () => {
    expect(relayUrl(seat({ token: '' }), origin)).toBeNull()
    expect(relayUrl(seat({ room: '' }), origin)).toBeNull()
    expect(relayUrl(seat({ wsUrl: 'https://relay.test' }), origin)).toBeNull()
    expect(relayUrl(seat({ wsUrl: 'not a url' }), origin)).toBeNull()
  })
})

describe('classifyFrame', () => {
  it('reads y-websocket frames', () => {
    expect(classifyFrame(new Uint8Array([0, 2, 5, 1]))).toBe('edit')
    expect(classifyFrame(new Uint8Array([0, 0, 1]).buffer)).toBe('sync')
    expect(classifyFrame(new Uint8Array([0, 1, 1]))).toBe('sync')
    expect(classifyFrame(new Uint8Array([1, 3]))).toBe('presence')
    expect(classifyFrame(new Uint8Array([2, 0]))).toBe('refused')
    expect(classifyFrame('Unauthenticated')).toBe('refused')
    expect(classifyFrame('hello')).toBe('other')
    expect(classifyFrame(new Uint8Array([]))).toBe('other')
    expect(classifyFrame(null)).toBe('other')
  })
  it('reads a typed-array view into a larger buffer', () => {
    const buf = new Uint8Array([9, 9, 0, 2, 1])
    expect(classifyFrame(buf.subarray(2))).toBe('edit')
  })
})

describe('live watcher', () => {
  it('joins the room with the read seat and never sends', async () => {
    const h = harness()
    h.w.start()
    await flush()
    expect(h.last.url).toBe('wss://relay.test.slatebox.com/r1?token=tok.sig')
    expect(h.last.binaryType).toBe('arraybuffer')
    h.last.open()
    h.last.frame([0, 0, 1])
    h.last.frame([1, 1])
    h.last.frame([0, 2, 7])
    await h.c.advance(20_000)
    expect(h.modes).toContain('live')
    expect(h.sockets.every((s) => s.sent.length === 0)).toBe(true)
  })

  it('redraws after an edit once the revision has moved', async () => {
    const h = harness()
    h.w.start()
    await flush()
    h.last.open()
    await flush()
    expect(h.changes).toEqual([]) // the read on open saw the same revision
    h.rev = 2
    h.last.frame([0, 2, 7])
    await h.c.advance(SETTLE_MS[0] - 1)
    expect(h.changes).toEqual([])
    await h.c.advance(1)
    expect(h.changes).toEqual([2])
  })

  it('reads again while the save has not landed, then stops', async () => {
    const h = harness()
    h.w.start()
    await flush()
    h.last.open()
    await flush()
    const before = h.reads
    h.last.frame([0, 2, 7])
    await h.c.advance(SETTLE_MS[0])
    h.rev = 3
    await h.c.advance(SETTLE_MS[1])
    expect(h.changes).toEqual([3])
    expect(h.reads - before).toBe(2)
  })

  it('treats a burst of edits (a drag) as one redraw', async () => {
    const h = harness()
    h.w.start()
    await flush()
    h.last.open()
    await flush()
    h.rev = 2
    for (let i = 0; i < 20; i++) {
      h.last.frame([0, 2, i])
      await h.c.advance(100)
    }
    await h.c.advance(SETTLE_MS[0])
    expect(h.changes).toEqual([2])
  })

  it('ignores presence and does not redraw the revision the screen already drew', async () => {
    const h = harness()
    h.w.start()
    await flush()
    h.last.open()
    await flush()
    h.last.frame([1, 4, 4])
    await h.c.advance(SETTLE_MS[0] + SETTLE_MS[1] + SETTLE_MS[2])
    expect(h.changes).toEqual([])
    h.rev = 5
    h.w.shown(5)
    h.last.frame([0, 2, 1])
    await h.c.advance(SETTLE_MS[0] + SETTLE_MS[1] + SETTLE_MS[2])
    expect(h.changes).toEqual([])
  })

  it('catches up on edits missed while the socket was down', async () => {
    const h = harness()
    h.w.start()
    await flush()
    h.last.open()
    await flush()
    h.last.drop(1006)
    h.rev = 4
    await h.c.advance(1000)
    expect(h.sockets.length).toBe(2)
    h.last.open()
    await flush()
    expect(h.changes).toEqual([4])
  })

  it('asks for a new seat before the token runs out', async () => {
    const h = harness({ seat: undefined })
    h.w.start()
    await flush()
    h.last.open()
    await flush()
    const first = h.last
    // exp 2000 s; now 1_000_000 ms = 1000 s; renews 60 s ahead: after 940 s.
    await h.c.advance(939_000)
    expect(h.sockets.length).toBe(1)
    await h.c.advance(1_000)
    expect(h.seats).toBe(2)
    expect(first.closed).toBe(true)
    expect(h.sockets.length).toBe(2)
  })

  it('asks again when refused, then polls after three refusals', async () => {
    const h = harness()
    h.w.start()
    await flush()
    h.last.drop(4401)
    await flush()
    h.last.frame('Unauthenticated')
    await flush()
    h.last.drop(4403)
    await flush()
    expect(h.seats).toBe(3)
    expect(h.w.mode).toBe('polling')
    h.rev = 9
    await h.c.advance(POLL_MS)
    expect(h.changes).toEqual([9])
  })

  it('polls the revision when the server has no relay', async () => {
    const h = harness({
      seat: async () => {
        throw Object.assign(new Error('This server has no live relay.'), { status: 503 })
      },
    })
    h.w.start()
    await flush()
    expect(h.w.mode).toBe('polling')
    expect(h.sockets.length).toBe(0)
    await h.c.advance(POLL_MS)
    expect(h.changes).toEqual([])
    h.rev = 2
    await h.c.advance(POLL_MS)
    expect(h.changes).toEqual([2])
  })

  it('tries the relay again while polling', async () => {
    let up = false
    const h = harness({
      seat: async () => {
        if (!up) throw new Error('down')
        return seat()
      },
    })
    h.w.start()
    await flush()
    expect(h.w.mode).toBe('polling')
    up = true
    await h.c.advance(5 * 60_000)
    expect(h.sockets.length).toBe(1)
    h.last.open()
    await flush()
    expect(h.w.mode).toBe('live')
  })

  it('polls after the relay keeps dropping', async () => {
    const h = harness()
    h.w.start()
    await flush()
    for (let i = 0; i < 5; i++) {
      h.last.drop(1006)
      await h.c.advance(40_000)
    }
    h.last.drop(1006)
    await flush()
    expect(h.w.mode).toBe('polling')
  })

  it('refuses a seat it may not use over plain ws, and polls', async () => {
    const h = harness({ seat: async () => seat({ wsUrl: 'ws://relay.test' }) })
    h.w.start()
    await flush()
    expect(h.sockets.length).toBe(0)
    expect(h.w.mode).toBe('polling')
  })

  it('stops cleanly: no socket, no timers, no redraws', async () => {
    const h = harness()
    h.w.start()
    await flush()
    h.last.open()
    await flush()
    h.rev = 2
    h.last.frame([0, 2, 1])
    h.w.stop()
    expect(h.last.closed).toBe(true)
    expect(h.c.pending).toBe(0)
    await h.c.advance(60_000)
    expect(h.changes).toEqual([])
    expect(h.w.mode).toBe('stopped')
  })

  it('can start again after a stop (back from the background)', async () => {
    const h = harness()
    h.w.start()
    await flush()
    h.w.stop()
    h.rev = 3
    h.w.start()
    await flush()
    h.last.open()
    await flush()
    expect(h.sockets.length).toBe(2)
    expect(h.changes).toEqual([3])
  })
})

describe('api.revision', () => {
  it('reads the revision without the document', async () => {
    const urls: string[] = []
    const api = createApi({
      origin,
      fetch: async (url) => {
        urls.push(url)
        return { ok: true, status: 200, json: async () => ({ revision: 7, nodes: [{ id: 'n1' }] }) }
      },
      getTokens: async () => ({ accessToken: 'a', refreshToken: 'r', expiresAt: 10_000_000, scope: 'slates:read' }),
      saveTokens: async () => {},
      refresh: async () => {
        throw new Error('no')
      },
      now: () => 0,
    })
    expect(await api.revision('a1')).toBe(7)
    expect(urls[0]).toBe(`${origin}/api/v1/slates/a1?limit=1&fields=id`)
  })
})
