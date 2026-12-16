// Join by phone: the links and codes that put a phone into a live session (a room) on a Slatebox server.
//   https://<server>/j/<CODE>[#k=<secret>]          what the room's QR code holds (always https, never the app scheme)
//   <scheme>://open?server=<origin>&join=<CODE>     the same, from the app scheme
//   K7Q-4MZ                                          a code typed off the screen (case, dashes, dots and spaces ignored)
// The server (Slatebox/slatebox, web/app/imports/api/common/rooms/code.mjs) owns rooms; the app only finds the
// room and opens the server's own join page (/j/<CODE>), so there is one responder, not two.

export type JoinLink = { origin: string; code: string; secret?: string }

// The server's ROOM_CODE_ALPHABET: no 0/O, 1/I/L, so nothing is misread off a projector.
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
export const ROOM_CODE_LENGTH = 6
const LINK_SECRET = /^[A-Za-z0-9_-]{22}$/

/** What someone typed or scanned → the stored form (K7Q4MZ), or null. */
export function normalizeRoomCode(input: unknown): string | null {
  if (typeof input !== 'string' || input.length > 40) return null
  const code = input.toUpperCase().replace(/[\s._-]/g, '')
  if (code.length !== ROOM_CODE_LENGTH) return null
  for (const ch of code) if (!ROOM_CODE_ALPHABET.includes(ch)) return null
  return code
}

/** The code as people see it: K7Q4MZ → K7Q-4MZ. */
export const formatRoomCode = (code: string) => `${code.slice(0, 3)}-${code.slice(3)}`

function secretFrom(hash: string): string | undefined {
  const k = new URLSearchParams(hash.replace(/^#/, '')).get('k')
  return k && LINK_SECRET.test(k) ? k : undefined
}

/** A join link (https /j/<CODE>, or the app scheme's open?join=), or null for anything else. Plain http is refused. */
export function parseJoinLink(raw: string, scheme: string): JoinLink | null {
  let url: URL
  try {
    url = new URL(String(raw ?? '').trim())
  } catch {
    return null
  }
  if (url.protocol === `${scheme}:`) {
    if (url.host !== 'open' && url.pathname.replace(/^\/+/, '') !== 'open') return null
    const code = normalizeRoomCode(url.searchParams.get('join'))
    const server = url.searchParams.get('server')
    if (!code || !server) return null
    let origin: URL
    try {
      origin = new URL(server)
    } catch {
      return null
    }
    if (origin.protocol !== 'https:' || origin.username || origin.password) return null
    return { origin: origin.origin, code }
  }
  if (url.protocol !== 'https:' || url.username || url.password) return null
  const parts = url.pathname.split('/').filter(Boolean)
  if (parts.length !== 2 || parts[0] !== 'j') return null
  let code: string | null
  try {
    code = normalizeRoomCode(decodeURIComponent(parts[1]))
  } catch {
    // A damaged percent escape in a QR code should behave like any unreadable code.
    return null
  }
  if (!code) return null
  const link: JoinLink = { origin: url.origin, code }
  const secret = secretFrom(url.hash)
  if (secret) link.secret = secret
  return link
}

/** The server's join page for a room. The link secret stays in the fragment, so it never reaches a log or Referer. */
export function joinPageUrl(link: JoinLink): string {
  return `${link.origin}/j/${encodeURIComponent(link.code)}${link.secret ? `#k=${link.secret}` : ''}`
}
