// The app's identity, in one place. Everything that names the app reads it from here: the native
// bundle and package IDs (app.config.js), the sign-in scheme and redirect (src/lib/oauth.ts), and the
// OAuth client the server knows the app as.
//
// bundleId is final (owner decision 2026-11-27): it is the iOS bundle ID and the Android package, and
// cannot change after the first store release. The server must list the same redirect in settings.mobile.redirects
// (web/app/server/oauth/viewer.mjs in the app repo); the bare scheme form `com.slatebox.viewer` is enough.
const bundleId = 'com.slatebox.viewer'

module.exports = Object.freeze({
  name: 'Slatebox',
  // The Expo (EAS) project the store builds come from: @slatebox-llc/slatebox. The slug must match it.
  slug: 'slatebox',
  easOwner: 'slatebox-llc',
  easProjectId: 'e82984dd-22f1-428e-b5d6-a6684adf50ad',
  bundleId,
  // The sign-in comes back on the app's own scheme: the bundle ID, as the server expects.
  scheme: bundleId,
  redirectUri: `${bundleId}://oauth`,
  // The first-party public client every Slatebox server pre-registers for this app.
  clientId: 'slatebox-viewer',
  // Reading, and adding the photos the person takes (asked only of a server that offers it: src/lib/server.ts).
  scopes: ['slates:read', 'slates:add-photo'],
  cloudOrigin: 'https://app.slatebox.com',
})
