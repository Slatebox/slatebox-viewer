// Expo Router calls this for both cold starts and links into an already open app.
// The verified web host is Cloud. Treat a link's path as the destination, never
// its query parameters (in particular a second server or slate ID).
import identity from '../../identity'
import { parseJoinLink } from '../lib/join'
import { parseSlateLink } from '../lib/links'

export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  if (!/^https?:/i.test(path)) return path // OAuth, custom scheme and internal navigation
  const slate = parseSlateLink(path, identity.scheme)
  if (slate?.origin === identity.cloudOrigin) {
    // Viewer fits the whole slate, including links to individual notes or embeds.
    return '/' + (slate.present ? 'present' : 'canvas') + '/' + slate.shareId
  }
  const room = parseJoinLink(path, identity.scheme)
  // JoinRoom gets the original fragment from the OS. Keep it out of the router URL.
  if (room?.origin === identity.cloudOrigin) return '/j/' + room.code
  return '/'
}
