# Slatebox for iOS and Android

The Slatebox mobile app: open your team's slates, present them and share them, even when you're offline. It
**only reads**. It never changes, shares or deletes a slate; for that, open the slate on the web.

It's built for the phone, not as a wrapper around the web app:

- **Native screens.** The slate list, the server switcher, sign-in, account and the toolbars are React Native.
  The list has search, Mine/Team, pull to refresh, sections by age, and a long press to share.
- **The slate itself** is the only reused web code: the shipped [SlateboxJS](https://www.npmjs.com/package/slateboxjs)
  engine, read-only, in an Expo DOM component (`src/components/SlateCanvas.tsx`). Every note is locked and the
  engine is told the viewer can't edit, so pan, pinch and present are all you can do.
- **The share sheet** sends the slate's web address (`/canvas/<id>`, or `/present/<id>` while presenting).
- **Offline.** The last list and the 25 slates you opened most recently are kept on the phone for each account
  and server. They show when the server can't be reached, and are removed when you sign out.
- **Any Slatebox server.** Choose Slatebox Cloud (app.slatebox.com) or type your team's own self-hosted address. The
  app checks that the address really is a Slatebox server (its OAuth metadata names the same origin) before using it.
  Each server keeps its own sign-in.

## Sign-in

The app signs in through the **system browser** (`ASWebAuthenticationSession` on iOS, Custom Tabs on Android),
so passkeys, password managers and existing web sign-ins all work. It uses OAuth 2.1 authorization code with
**PKCE S256** as the first-party public client `slatebox-viewer`. There's no client secret and no registration.

- The token is bound to `<server>/api/v1/viewer`. The server accepts it for six read actions only (`account.get`,
  `slates.list`, `slates.get`, `presentations.get`, `comments.list`, `slates.live`): never a write, never `/mcp`.
- Access tokens last an hour. Refresh tokens rotate on every use. Tokens are kept in the Keychain/Keystore
  (`WHEN_UNLOCKED_THIS_DEVICE_ONLY`).
- Signing out revokes the connection on the server. It also shows, and can be removed, under Profile › Developer ›
  Connected apps on the web.
- The callback is checked for our redirect, our `state` and the server's own `iss` (RFC 9207) before the code is used.

The server side lives in the Slatebox app repo (`web/app/server/oauth/viewer.mjs`,
`web/app/server/actions/slate-live.mjs`, `web/app/server/mobile/app-links.mjs`). A server offers this sign-in
only once its settings list the app's redirect:

```json
"mobile": { "enabled": true, "clientId": "slatebox-viewer", "redirects": ["com.slatebox.viewer://oauth"] }
```

## The app's identity

The bundle ID, scheme, redirect and client ID are set in **one place**: [`identity.js`](identity.js).
`com.slatebox.viewer` is a placeholder until the app is registered with Apple and Google. If it changes, the
server's `settings.mobile.redirects` has to change with it.

## Develop

Node 22+ (the build Mac uses 25), Xcode 26, and CocoaPods for iOS.

```sh
npm install
npm test            # unit tests (vitest): sign-in, API client, offline cache, links, server switcher
npm run typecheck
npx expo prebuild --platform ios
npx expo run:ios    # or: npx expo run:ios --configuration Release --device <simulator UDID>
```

The native `ios/` and `android/` folders are generated from `app.config.js` and aren't checked in.

`src/lib/` is plain TypeScript with no React Native imports. Randomness, hashing, fetch and storage are passed in,
so everything there runs under the unit tests. `src/platform/` adapts it to the phone (expo-crypto,
expo-secure-store, expo-file-system), and `src/app/` holds the screens (expo-router).

## Simulator proof

`scripts/proof/` signs in for real against a **test** server and records screenshots:

```sh
# On the build Mac, with a booted simulator and a Release build installed:
node scripts/proof/account.mjs create /secure/dir/account.json     # disposable account (refuses production)
ACCOUNT=/secure/dir/account.json OUT=/tmp/proof scripts/proof/run-ios.sh
node scripts/proof/account.mjs delete /secure/dir/account.json     # remove it afterwards
```

The flows (`scripts/proof/maestro/*.yaml`) run in [Maestro](https://maestro.dev).

## Not yet

- **Live updates.** `slates.live` gives a read-only, room-bound relay seat. Joining the relay from the canvas is
  the next step; today a slate refreshes each time you open it.
- **Universal links** need the Apple team ID in the server's `settings.mobile.ios.appIds`. Until then, links
  open on the app scheme (`com.slatebox.viewer://open?server=…&slate=…`).
- **Native passkeys** (beyond the system browser) and Android device testing.

## License

MIT. See [LICENSE](LICENSE).
