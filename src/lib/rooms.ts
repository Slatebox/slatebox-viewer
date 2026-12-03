// Join by phone, the app's side of a room: the recent rooms list, what the room's page tells the app (it runs in a
// WebView), what a room notification carries, and the scanner's "seen this code already" rule. Pure: no React
// Native here, so test/rooms.test.ts runs it under Node.
//
// The room's page (server: web/app/private/rooms/phone-logic.mjs appMessage) posts JSON messages:
//   { source: 'slatebox-room', type: 'room', roomId, code, push, pushOn }   joined (or came back to) a room
//   { source: 'slatebox-room', type: 'moment', roomId, moment }             a question opened / results revealed
//   { source: 'slatebox-room', type: 'push', roomId, ok, pushOn }           the answer to slateboxApp.setPush
//   { source: 'slatebox-room', type: 'ended', roomId?, code? }              the room ended
// and never a seat token, an answer or a name. A notification carries { kind: 'room', event, roomId } only.

import { normalizeRoomCode } from './join'

export type RecentRoom = {
  origin: string
  code: string
  /** The room's id, once its page said it (a notification names the room by id). */
  roomId?: string
  /** The QR link's secret, when the room was scanned (it skips the typed-code limits on the way back in). */
  secret?: string
  joinedAt: number
  lastAt: number
  /** The notifications question was asked for this room (asked once per room). */
  pushAsked?: boolean
  /** This room sends this phone notifications. */
  pushOn?: boolean
}

export const RECENT_ROOMS_MAX = 8
// Rooms last 12 hours at most; a day later one is surely over.
export const RECENT_ROOM_MS = 24 * 60 * 60 * 1000

const ROOM_ID = /^[A-Za-z0-9_-]{8,64}$/
const SECRET = /^[A-Za-z0-9_-]{22}$/
const same = (a: { origin: string; code: string }, b: { origin: string; code: string }) => a.origin === b.origin && a.code === b.code

function cleanOrigin(value: unknown): string | null {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password || url.origin !== value) return null
    return url.origin
  } catch {
    return null
  }
}

/** Stored rooms (anything read back from the phone) → the ones still worth showing, newest first. */
export function recentRooms(stored: unknown, now: number): RecentRoom[] {
  if (!Array.isArray(stored)) return []
  const out: RecentRoom[] = []
  for (const item of stored) {
    if (!item || typeof item !== 'object') continue
    const r = item as Record<string, unknown>
    const origin = cleanOrigin(r.origin)
    const code = normalizeRoomCode(r.code)
    const lastAt = typeof r.lastAt === 'number' && Number.isFinite(r.lastAt) ? r.lastAt : 0
    const joinedAt = typeof r.joinedAt === 'number' && Number.isFinite(r.joinedAt) ? r.joinedAt : lastAt
    if (!origin || !code || now - lastAt > RECENT_ROOM_MS || lastAt > now + 60_000) continue
    const room: RecentRoom = { origin, code, joinedAt, lastAt }
    if (typeof r.roomId === 'string' && ROOM_ID.test(r.roomId)) room.roomId = r.roomId
    if (typeof r.secret === 'string' && SECRET.test(r.secret)) room.secret = r.secret
    if (r.pushAsked === true) room.pushAsked = true
    if (r.pushOn === true) room.pushOn = true
    if (!out.some((o) => same(o, room))) out.push(room)
  }
  return out.sort((a, b) => b.lastAt - a.lastAt).slice(0, RECENT_ROOMS_MAX)
}

/** A room joined (or opened again) → the list with it first. What is already known about it is kept. */
export function rememberRoom(list: RecentRoom[], room: Partial<RecentRoom> & { origin: string; code: string }, now: number): RecentRoom[] {
  const before = list.find((r) => same(r, room))
  const next: RecentRoom = { ...before, ...stripUndefined(room), origin: room.origin, code: room.code, joinedAt: before?.joinedAt ?? now, lastAt: now }
  // A room id now belongs to this code: an older entry claiming it (a rotated code) goes.
  const rest = list.filter((r) => !same(r, room) && !(next.roomId && r.roomId === next.roomId))
  return recentRooms([next, ...rest], now)
}

/** The room ended (or the person removed it from the list). */
export function forgetRoom(list: RecentRoom[], which: { roomId?: string; origin?: string; code?: string }): RecentRoom[] {
  return list.filter((r) => {
    if (which.roomId && r.roomId === which.roomId) return false
    if (which.code && r.code === which.code && (!which.origin || r.origin === which.origin)) return false
    return true
  })
}

/** Changes what is known about one room (by origin and code). */
export function updateRoom(list: RecentRoom[], key: { origin: string; code: string }, change: Partial<RecentRoom>): RecentRoom[] {
  return list.map((r) => (same(r, key) ? { ...r, ...stripUndefined(change) } : r))
}

function stripUndefined<T extends object>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as Partial<T>
}

export type RoomMessage =
  | { type: 'room'; roomId: string; code: string; push: boolean; pushOn: boolean }
  | { type: 'moment'; roomId: string; moment: 'open' | 'revealed' }
  | { type: 'push'; roomId?: string; ok: boolean; pushOn: boolean }
  | { type: 'ended'; roomId?: string; code?: string }

/** A message from the room's page → what it says, or null for anything else (only the room's own page posts). */
export function readRoomMessage(text: unknown): RoomMessage | null {
  if (typeof text !== 'string' || text.length > 2000) return null
  let m: Record<string, unknown>
  try {
    m = JSON.parse(text)
  } catch {
    return null
  }
  if (!m || typeof m !== 'object' || m.source !== 'slatebox-room') return null
  const roomId = typeof m.roomId === 'string' && ROOM_ID.test(m.roomId) ? m.roomId : undefined
  const code = normalizeRoomCode(m.code) ?? undefined
  switch (m.type) {
    case 'room':
      return roomId && code ? { type: 'room', roomId, code, push: m.push === true, pushOn: m.pushOn === true } : null
    case 'moment':
      return roomId && (m.moment === 'open' || m.moment === 'revealed') ? { type: 'moment', roomId, moment: m.moment } : null
    case 'push':
      return { type: 'push', roomId, ok: m.ok === true, pushOn: m.pushOn === true }
    case 'ended':
      return { type: 'ended', roomId, code }
    default:
      return null
  }
}

/** The script that hands the page this phone's push address (or null to stop). The address is checked first. */
export function setPushScript(ref: string | null): string | null {
  if (ref !== null && !/^Expo(?:nent)?PushToken\[[A-Za-z0-9_-]{10,200}\]$/.test(ref)) return null
  return `window.slateboxApp && window.slateboxApp.setPush(${JSON.stringify(ref)}); true;`
}

export type RoomNotice = { roomId: string; event: 'open' | 'revealed' }

/** A notification's data → the room it is about, or null when it isn't a room notification. */
export function readRoomNotice(data: unknown): RoomNotice | null {
  if (!data || typeof data !== 'object') return null
  const d = data as Record<string, unknown>
  if (d.kind !== 'room' || typeof d.roomId !== 'string' || !ROOM_ID.test(d.roomId)) return null
  if (d.event !== 'open' && d.event !== 'revealed') return null
  return { roomId: d.roomId, event: d.event }
}

/**
 * The scanner sees the same code many times a second. → whether this sighting is new: a different code, or the
 * same one after `quietMs` (so pointing at a wrong code says so once, not on every frame).
 */
export function freshSighting(last: { data: string; at: number } | null, data: string, now: number, quietMs = 3000): boolean {
  return !last || last.data !== data || now - last.at >= quietMs
}

/** "2 min ago", "1 h ago": how long since a recent room was opened. */
export function sinceText(then: number, now: number): string {
  const minutes = Math.max(0, Math.floor((now - then) / 60_000))
  if (minutes < 1) return 'Just now'
  if (minutes < 60) return `${minutes} min ago`
  return `${Math.floor(minutes / 60)} h ago`
}
