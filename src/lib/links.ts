// Slate links: what the share sheet sends, and what the app opens when someone taps a Slatebox link.
//   https://<server>/canvas/<shareId>[/<nodeId>[/<asEmbed>]]   a slate
//   https://<server>/present/<shareId>                         a slate, presenting
//   <scheme>://open?server=<origin>&slate=<shareId>[&present=1]  the same, from the app scheme
// The OAuth return (<scheme>://oauth) is not a slate link.

export type SlateLink = { origin: string; shareId: string; present: boolean; nodeId?: string }

const SHARE_ID = /^[A-Za-z0-9_-]{1,80}$/

export function parseSlateLink(raw: string, scheme: string): SlateLink | null {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  if (url.protocol === `${scheme}:`) {
    if (url.host !== 'open' && url.pathname.replace(/^\/+/, '') !== 'open') return null
    const server = url.searchParams.get('server')
    const shareId = url.searchParams.get('slate')
    if (!server || !shareId || !SHARE_ID.test(shareId)) return null
    let origin: URL
    try {
      origin = new URL(server)
    } catch {
      return null
    }
    if (origin.protocol !== 'https:' || origin.username || origin.password) return null
    return { origin: origin.origin, shareId, present: url.searchParams.get('present') === '1' }
  }
  if (url.protocol !== 'https:' || url.username || url.password) return null
  const parts = url.pathname.split('/').filter(Boolean)
  if (parts[0] === 'canvas' && parts.length <= 4 && parts[1] && SHARE_ID.test(parts[1])) {
    const link: SlateLink = { origin: url.origin, shareId: parts[1], present: false }
    if (parts[2] && SHARE_ID.test(parts[2])) link.nodeId = parts[2]
    return link
  }
  if (parts[0] === 'present' && parts[1] && SHARE_ID.test(parts[1]) && parts.length === 2)
    return { origin: url.origin, shareId: parts[1], present: true }
  return null
}

// Keep the destination through sign-in, bound to the selected server. No free-form
// return URLs, and never carry a requested slate across a server switch.
export function pendingSlate(origin: string, params: { server?: string; slate?: string; present?: string }): SlateLink | null {
  if (origin !== params.server || typeof params.slate !== 'string' || !SHARE_ID.test(params.slate)) return null
  return { origin, shareId: params.slate, present: params.present === '1' }
}

export function slateRoute(link: SlateLink) {
  return { pathname: '/slate/[shareId]' as const, params: { shareId: link.shareId, present: link.present ? '1' : '' } }
}

export function signInRoute(link: SlateLink) {
  return { pathname: '/welcome' as const, params: { server: link.origin, slate: link.shareId, present: link.present ? '1' : '' } }
}

/** The web address the share sheet sends: it opens in the app for people who have it, the browser otherwise. */
export function shareUrl(origin: string, shareId: string, present = false): string {
  return `${origin}/${present ? 'present' : 'canvas'}/${encodeURIComponent(shareId)}`
}

// The Account sheet's links. Deleting an account happens on the server the person signed in to
// (its Profile page has Delete account), so self-hosted servers work too. Support and the privacy
// policy are Slatebox's own pages. Both stores ask for these inside the app.
export const SUPPORT_URL = 'https://slatebox.com/support/'
export const PRIVACY_URL = 'https://slatebox.com/privacy/'

//
// The app's browser is never signed in to the web (the web keeps its session in its own storage), and
// a fresh visit to /profile starts a guest instead, which a phone can't use. So Delete account goes
// through the sign-in page, which returns to Profile (/login?to=profile; straight there when already
// signed in). A server older than that returns home after signing in.
export function deleteAccountUrl(origin: string): string {
  const url = new URL('/login', origin)
  url.searchParams.set('to', 'profile')
  return url.toString()
}
