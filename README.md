# Slatebox for iOS and Android

[![CI](https://github.com/Slatebox/slatebox-viewer/actions/workflows/ci.yml/badge.svg)](https://github.com/Slatebox/slatebox-viewer/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/Slatebox/slatebox-viewer/badge)](https://scorecard.dev/viewer/?uri=github.com/Slatebox/slatebox-viewer)

The Slatebox mobile app: open your team's slates, present them, share them, and add photos to them, even when
you're offline (viewing). Adding a photo is its **one write**: it never changes, moves, shares or deletes anything
else on a slate; for that, open the slate on the web.

It's built for the phone, not as a wrapper around the web app:

- **Native screens.** The slate list, the server switcher, sign-in, account and the toolbars are React Native.
  The list has search, Mine/Team, pull to refresh, sections by age, and a long press to share.
- **The slate itself** is the only reused web code: the shipped [SlateboxJS](https://www.npmjs.com/package/slateboxjs)
  engine, read-only, in an Expo DOM component (`src/components/SlateCanvas.tsx`). Every note is locked and the
  engine is told the viewer can't edit, so pan, pinch and present are all you can do on the canvas itself.
- **Photos.** On a slate you can edit, **Photo** in the toolbar takes a photo or picks one from your library
  (`expo-image-picker`; a HEIC photo arrives as JPEG). The app shrinks it to 2048 pixels and writes it again as
  JPEG (`expo-image-manipulator`), then sends it to `slates.addPhoto` with the middle of what you're looking at.
  The server turns it upright, removes its metadata (the location included) and stores it; it lands there as a
  picture note, and every open copy of the slate draws it. Read-only slates show no Photo button. A sign-in
  from before photos asks you to sign in again and allow them. (`src/lib/photo.ts`, `src/platform/photos.ts`)
- **Present plays the slate's deck**, the one the web's Present plays: each step's camera frame, and a worn
  style's title cards and captions (real notes on the slate) shown only on their own steps. The deck is
  `presentations.get` (your latest, else the slate's published one) and is kept offline with the slate. A slate
  with no deck, or a server that doesn't name each step's notes yet, steps through its notes instead (their
  presentation order, else top to bottom). (`src/lib/deck.ts`)
- **Join by phone.** **Join** (on the welcome screen and the slate list) scans a room's QR code (`expo-camera`) or
  takes the code shown beside it (K7Q-4MZ). The app opens the server's own join page (`/j/<CODE>`) in the app, so
  there is one responder, the web's; no account is needed. A QR code for another server asks first; a slate's QR
  code opens the slate. `https://app.slatebox.com/j/<CODE>` links open here too. (`src/lib/join.ts`)
  The scanner frames the code, buzzes once when it reads one, says once when a code isn't Slatebox's, and has a
  light. **Recent rooms** under the code field open a room again with one tap (press and hold to remove one); the
  list lives in the Keychain/Keystore and drops rooms after a day or when they end. In a room the phone buzzes when
  a question opens or the results come in. (`src/lib/rooms.ts`, `src/ui/rooms.ts`)
- **Room notifications.** After someone joins a room, and only if the room allows it (never in classroom mode),
  the app offers "Get a notification when a new question opens or the results come in?". A yes asks iOS/Android
  for permission and hands the phone's Expo push address to the room's page, which sends it with its own seat
  (`POST /j/api/rooms/:id/push`); the seat token never leaves the page. The server sends fixed words and the room's
  id only, and forgets the address when the seat leaves or the room ends. A tap opens the room. **Notifications
  on** in the room's header turns them off. (`src/platform/notify.ts`)
- **The share sheet** sends the slate's web address (`/canvas/<id>`, or `/present/<id>` while presenting).
- **Live.** An open slate redraws in place when someone edits it on the web, keeping where you've panned and
  zoomed to. The app takes a read-only seat in the slate's room (`slates.live`) and uses the relay only as a
  doorbell: when an edit arrives it reads the slate's revision and, once the save has landed, the slate again.
  The socket never sends anything. Without a relay, or while it's down, the app checks the revision every 20
  seconds instead. An update that arrives while you're presenting waits until you tap Done. Nothing runs while the
  app is in the background. (`src/lib/live.ts`)
- **Offline.** The last list and the 25 slates you opened most recently are kept on the phone for each account
  and server. They show when the server can't be reached, and are removed when you sign out.
- **Any Slatebox server.** Choose Slatebox Cloud (app.slatebox.com) or type your team's own self-hosted address. The
  app checks that the address really is a Slatebox server (its OAuth metadata names the same origin) before using it.
  Each server keeps its own sign-in.

Part of [Slatebox](https://slatebox.com), the free and open source team canvas: the app and server are in
[Slatebox/slatebox](https://github.com/Slatebox/slatebox), the canvas engine is
[Slatebox/slateboxjs](https://github.com/Slatebox/slateboxjs), and the guides are at
[docs.slatebox.com](https://docs.slatebox.com).

## Get help, contribute, report a security problem

- **Questions and ideas:** [Slatebox support](https://support.slatebox.com) (see [SUPPORT.md](SUPPORT.md)).
- **Bugs and feature requests for the mobile app:** [open an issue](https://github.com/Slatebox/slatebox-viewer/issues/new/choose).
- **Contributing:** start with [CONTRIBUTING.md](CONTRIBUTING.md). Quick start, no phone or server needed:
  `npm install && npm run check`.
- **Security problems:** privately, never in an issue. See [SECURITY.md](SECURITY.md).
- **Changes:** [CHANGELOG.md](CHANGELOG.md).

## Sign-in

The app signs in through the **system browser** (`ASWebAuthenticationSession` on iOS, Custom Tabs on Android),
so passkeys, password managers and existing web sign-ins all work. It uses OAuth 2.1 authorization code with
**PKCE S256** as the first-party public client `slatebox-viewer`. There's no client secret and no registration.

- The app asks for `slates:read`, and `slates:add-photo` from a server that offers it (the consent page lets you
  untick photos). The token is bound to `<server>/api/v1/viewer`. The server accepts it for six read actions
  (`account.get`, `slates.list`, `slates.get`, `presentations.get`, `comments.list`, `slates.live`) and one write,
  `slates.addPhoto`: no other write, never `/mcp`.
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
The app ID `com.slatebox.viewer` is final: it is the iOS bundle ID and the Android package, and the server's
`settings.mobile.redirects` names the same scheme.

## Develop

Node 22 or later. For iOS: macOS, Xcode 26 and CocoaPods. For Android, see [Android](#android).

```sh
npm install
npm test            # unit tests (vitest): sign-in, API client, photos, decks, live updates, canvas mailbox, offline cache, links, server switcher
npm run typecheck
npx expo prebuild --platform ios
npx expo run:ios    # or: npx expo run:ios --configuration Release --device <simulator UDID>
```

The native `ios/` and `android/` folders are generated from `app.config.js` and aren't checked in.

`src/lib/` is plain TypeScript with no React Native imports. Randomness, hashing, fetch and storage are passed in,
so everything there runs under the unit tests. `src/platform/` adapts it to the phone (expo-crypto,
expo-secure-store, expo-file-system), and `src/app/` holds the screens (expo-router).

## Simulator proof

`scripts/proof/` signs in for real against a **test** server and records screenshots. The proofs make disposable
accounts with a maintainer's test credentials; contributors don't need to run them.

```sh
# On a Mac with a booted simulator and a Release build installed:
node scripts/proof/account.mjs create /secure/dir/account.json     # disposable account (refuses production)
ACCOUNT=/secure/dir/account.json OUT=/tmp/proof scripts/proof/run-ios.sh
node scripts/proof/account.mjs delete /secure/dir/account.json     # remove it afterwards
```

The flows (`scripts/proof/maestro/*.yaml`) run in [Maestro](https://maestro.dev).

The photo proof needs no simulator: it makes a disposable account, signs in as the app would (PKCE, with and
without photos), adds a photo that carries a GPS location, and checks the note, the live copy on the web, that the
stored photo has no EXIF, and the refusals; then it deletes the account. The tokens stay in the scratch folder.

```sh
node scripts/proof/photo-e2e.mjs /secure/dir      # SLATEBOX_ORIGIN defaults to https://test.slatebox.com
```

## Android

JDK 21 and the Android SDK (platform 37, build-tools 37, NDK 27.1, an API 36 arm64 system image), with
`JAVA_HOME` and `ANDROID_HOME` set and the SDK's `platform-tools` and `emulator` on your `PATH`.

```sh
npx expo prebuild --platform android
cd android && ./gradlew assembleDebug      # or assembleRelease (signed with the debug key)
emulator -avd <avd> -no-window &           # then: adb install app/build/outputs/apk/release/app-release.apk
```

The emulator proof signs in through Custom Tabs, presents a slate, then edits it on the web and checks the open
slate redraws (and that an edit made while presenting waits for Done):

```sh
node scripts/proof/account.mjs create /secure/dir/account.json
ACCOUNT=/secure/dir/account.json OUT=/tmp/proof scripts/proof/run-android.sh
node scripts/proof/account.mjs delete /secure/dir/account.json
```

On Android, a DOM component's new props never reach its web view (Expo SDK 58 refuses the web view's
`injectJavaScript`), so the slate canvas reads toolbar commands and newer copies of the slate from a mailbox
through the Expo modules bridge instead (`src/lib/mailbox.ts`).

## Store builds

`eas.json` has three profiles. Build numbers are kept by EAS (`appVersionSource: remote`); `production` raises them
on every build. `app.config.js` holds the store version (`1.0.0`) and the build numbers local builds use.

| Profile | iOS | Android |
| --- | --- | --- |
| `development` | Debug build for the simulator | Debug APK |
| `preview` | Internal (ad hoc) build | Release APK |
| `production` | App Store build | Release AAB for Google Play |

The EAS project is `@slatebox-llc/slatebox` (owner and projectId in `identity.js`). iOS builds and TestFlight
uploads use an App Store Connect team API key, never an Apple ID password; `scripts/eas-ios.sh` loads the key and an
Expo access token from files outside the repo (`~/.config/slatebox-private`) without printing them:

```sh
scripts/eas-ios.sh build      # eas build -p ios --profile production, signing made or reused by EAS
scripts/eas-ios.sh submit     # eas submit -p ios --latest, to TestFlight (needs ascAppId in eas.json)
npx eas-cli build --profile production --platform android
```

**A signed release without EAS.** The Play upload key lives outside the repo. Give Gradle the path to its
`keystore.properties` (`storeFile`, `storePassword`, `keyAlias`, `keyPassword`) and the release build is signed
with it (`plugins/with-upload-signing.js`); without it, release builds use the debug key.

```sh
npx expo prebuild --platform android
cd android && ./gradlew bundleRelease assembleRelease -PSLATEBOX_UPLOAD_PROPERTIES=/private/path/keystore.properties
```

**Permissions.** iOS asks for the camera (photos, and the Join screen's QR scanner), the photo library, and
notifications (only after a join, when someone taps Notify me), with the privacy manifest in `app.config.js`
(`ios.privacyManifests`). Android asks for the camera and, on Android 13+, notifications (the same way); choosing
a photo uses the system photo picker. Location, the microphone, all-media access and biometrics are blocked in the manifest.

### Test a shared link

Slatebox Cloud publishes [Android App Links](https://app.slatebox.com/.well-known/assetlinks.json) and
[Apple Universal Links](https://app.slatebox.com/.well-known/apple-app-site-association). The app claims
`/canvas/*`, `/present/*` and `/j/*` on `app.slatebox.com`. Other web pages stay in your browser.

1. Tap a shared slate or presentation in a message with the app closed, then try another while it is open.
   A signed-out viewer can sign in and continue to the requested slate, or tap **Open in browser** to use
   web access. Native viewing requires an account with access. Links to a note or embed open the whole slate.
2. If you're using a different server, confirm the switch before opening a Cloud slate. Self-hosted
   servers can use `com.slatebox.viewer://open?server=…&slate=…` with a URL-encoded HTTPS origin.
3. Try a live room link or QR code. The join screen opens without sign-in.

For Android, install the signed APK on a test device. Check that the device shows `app.slatebox.com: verified`
before testing. An explicit package argument to `am start` would bypass the normal link choice.

```sh
adb shell pm get-app-links com.slatebox.viewer
adb shell am start -W -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d https://app.slatebox.com/canvas/Example
```

Cloud lists the certificate used for local release builds. Debug builds have a different certificate.
Before testing Play-distributed builds, check that the Play App Signing SHA-256 fingerprint is also in
`settings.mobile.android.sha256`. For iOS the associated ID is `QMC657KC26.com.slatebox.viewer`.
Test with an installed signed build by tapping a link in Messages or Notes.

**Push setup.** iOS room notifications need the EAS project's Apple push key (`eas credentials -p ios`, Push
Notifications: set up once by the account owner). Android needs Firebase Cloud Messaging: the project's
`google-services.json` (gitignored; on EAS a file secret named `GOOGLE_SERVICES_JSON`) and its FCM V1 service
account key in EAS. A build without the Firebase file leaves notifications out on Android (`extra.push.android`).

## Not yet

- **Native passkeys** (beyond the system browser), and testing on a physical Android phone.

## License

MIT. See [LICENSE](LICENSE). Contributions are welcome under the same license ([CONTRIBUTING.md](CONTRIBUTING.md)).
