import { describe, expect, it } from 'vitest'
import {
  forgetRoom,
  freshSighting,
  readRoomMessage,
  readRoomNotice,
  recentRooms,
  RECENT_ROOM_MS,
  RECENT_ROOMS_MAX,
  rememberRoom,
  setPushScript,
  sinceText,
  updateRoom,
} from '../src/lib/rooms'

const cloud = 'https://app.slatebox.com'
const team = 'https://acme.slatebox.team'
const secret = 'AbCdEfGhIjKlMnOpQrStUv'
const T = 1_800_000_000_000
const msg = (m: object) => JSON.stringify({ source: 'slatebox-room', ...m })

describe('recent rooms', () => {
  it('keeps a joined room first, with what is known about it, and one entry per server and code', () => {
    let list = rememberRoom([], { origin: cloud, code: 'K7Q4MZ', secret }, T)
    list = rememberRoom(list, { origin: team, code: 'ABC234' }, T + 1000)
    expect(list.map((r) => r.code)).toEqual(['ABC234', 'K7Q4MZ'])
    list = updateRoom(list, { origin: cloud, code: 'K7Q4MZ' }, { roomId: 'room-0000001', pushAsked: true })
    list = rememberRoom(list, { origin: cloud, code: 'K7Q4MZ' }, T + 2000)
    expect(list[0]).toEqual({ origin: cloud, code: 'K7Q4MZ', secret, roomId: 'room-0000001', pushAsked: true, joinedAt: T, lastAt: T + 2000 })
    expect(list).toHaveLength(2)
    // The same code on another server is another room.
    expect(rememberRoom(list, { origin: team, code: 'K7Q4MZ' }, T + 3000)).toHaveLength(3)
  })
  it('a room id belongs to one code: a rotated code replaces the old entry', () => {
    let list = rememberRoom([], { origin: cloud, code: 'K7Q4MZ', roomId: 'room-0000001' }, T)
    list = rememberRoom(list, { origin: cloud, code: 'ZZZ222', roomId: 'room-0000001' }, T + 1)
    expect(list.map((r) => r.code)).toEqual(['ZZZ222'])
  })
  it('drops rooms older than a day, malformed ones, http servers and bad secrets; keeps at most 8', () => {
    const stored = [
      { origin: cloud, code: 'K7Q4MZ', lastAt: T - RECENT_ROOM_MS - 1 },
      { origin: 'http://app.slatebox.com', code: 'ABC234', lastAt: T },
      { origin: `${cloud}/path`, code: 'ABC234', lastAt: T },
      { origin: cloud, code: 'K0Q4MZ', lastAt: T },
      { origin: cloud, code: 'ABC234', lastAt: T, secret: 'short', roomId: 'x', pushOn: 'yes' },
      'junk',
      null,
    ]
    expect(recentRooms(stored, T)).toEqual([{ origin: cloud, code: 'ABC234', joinedAt: T, lastAt: T }])
    expect(recentRooms('not a list', T)).toEqual([])
    let list: ReturnType<typeof recentRooms> = []
    'ABCDEFGHJK'.split('').forEach((c, i) => (list = rememberRoom(list, { origin: cloud, code: `${c}AAAAA` }, T + i)))
    expect(list).toHaveLength(RECENT_ROOMS_MAX)
    expect(list[0].code).toBe('KAAAAA')
  })
  it('forgets an ended room by id, or by server and code', () => {
    const list = [
      ...rememberRoom([], { origin: cloud, code: 'K7Q4MZ', roomId: 'room-0000001' }, T),
      ...rememberRoom([], { origin: team, code: 'K7Q4MZ' }, T),
    ]
    expect(forgetRoom(list, { roomId: 'room-0000001' }).map((r) => r.origin)).toEqual([team])
    expect(forgetRoom(list, { origin: team, code: 'K7Q4MZ' }).map((r) => r.origin)).toEqual([cloud])
    expect(forgetRoom(list, {})).toHaveLength(2)
  })
  it('says how long ago', () => {
    expect(sinceText(T, T + 10_000)).toBe('Just now')
    expect(sinceText(T, T + 5 * 60_000)).toBe('5 min ago')
    expect(sinceText(T, T + 3 * 3_600_000)).toBe('3 h ago')
  })
})

describe("the room page's messages", () => {
  it('reads room, moment, push and ended', () => {
    expect(readRoomMessage(msg({ type: 'room', roomId: 'room-0000001', code: 'k7q4mz', push: true, pushOn: false }))).toEqual({
      type: 'room',
      roomId: 'room-0000001',
      code: 'K7Q4MZ',
      push: true,
      pushOn: false,
    })
    expect(readRoomMessage(msg({ type: 'moment', roomId: 'room-0000001', moment: 'revealed' }))).toEqual({ type: 'moment', roomId: 'room-0000001', moment: 'revealed' })
    expect(readRoomMessage(msg({ type: 'push', roomId: 'room-0000001', ok: true, pushOn: true }))).toEqual({ type: 'push', roomId: 'room-0000001', ok: true, pushOn: true })
    expect(readRoomMessage(msg({ type: 'ended', code: 'K7Q4MZ' }))).toEqual({ type: 'ended', roomId: undefined, code: 'K7Q4MZ' })
  })
  it('ignores anything else', () => {
    for (const bad of [
      'not json',
      JSON.stringify({ type: 'room', roomId: 'room-0000001', code: 'K7Q4MZ' }),
      msg({ type: 'room', roomId: 'bad id!', code: 'K7Q4MZ' }),
      msg({ type: 'room', roomId: 'room-0000001', code: 'nope' }),
      msg({ type: 'moment', roomId: 'room-0000001', moment: 'other' }),
      msg({ type: 'navigate', url: 'https://evil.example' }),
      'x'.repeat(2001),
      42,
    ])
      expect(readRoomMessage(bad)).toBeNull()
  })
  it('hands the page only a real push address, as a JSON string', () => {
    expect(setPushScript('ExponentPushToken[abcdefghij1234]')).toBe('window.slateboxApp && window.slateboxApp.setPush("ExponentPushToken[abcdefghij1234]"); true;')
    expect(setPushScript(null)).toBe('window.slateboxApp && window.slateboxApp.setPush(null); true;')
    expect(setPushScript('");alert(1);("')).toBeNull()
    expect(setPushScript('ExponentPushToken[abc]')).toBeNull()
  })
})

describe('notifications and the scanner', () => {
  it('reads a room notification', () => {
    expect(readRoomNotice({ kind: 'room', event: 'open', roomId: 'room-0000001' })).toEqual({ roomId: 'room-0000001', event: 'open' })
    expect(readRoomNotice({ kind: 'room', event: 'revealed', roomId: 'room-0000001' })).toEqual({ roomId: 'room-0000001', event: 'revealed' })
    for (const bad of [null, 'x', {}, { kind: 'other', event: 'open', roomId: 'room-0000001' }, { kind: 'room', event: 'x', roomId: 'room-0000001' }, { kind: 'room', event: 'open', roomId: '../x' }])
      expect(readRoomNotice(bad)).toBeNull()
  })
  it('takes each code once until it has been out of sight a while', () => {
    expect(freshSighting(null, 'a', T)).toBe(true)
    expect(freshSighting({ data: 'a', at: T }, 'a', T + 500)).toBe(false)
    expect(freshSighting({ data: 'a', at: T }, 'b', T + 500)).toBe(true)
    expect(freshSighting({ data: 'a', at: T }, 'a', T + 3000)).toBe(true)
  })
})
