// Expo config. The app's identity (bundle ID, scheme) comes from identity.js only.
const identity = require('./identity')

// The one web host whose links open in the app. Android checks it against
// https://app.slatebox.com/.well-known/assetlinks.json (settings.mobile.android on the server);
// iOS checks https://app.slatebox.com/.well-known/apple-app-site-association (settings.mobile.ios.appIds,
// "<TeamID>.com.slatebox.viewer").
const linkHost = new URL(identity.cloudOrigin).host

// iOS has one camera purpose string for the app: photos for a slate, and the Join screen's QR scanner.
const cameraPermission = 'Slatebox uses the camera to take a photo for a slate and to scan a QR code to join a live session.'

// Join by phone notifications ("A new question is open", "Your host revealed the results"), asked for only after
// someone joins a room. iOS: APNs, through the EAS project's push key. Android: Firebase Cloud Messaging, which needs
// the project's google-services.json; a build without it leaves notifications out on Android (extra.push.android),
// so the app never offers what it can't do.
const fs = require('node:fs')
const path = require('node:path')
const googleServices = process.env.GOOGLE_SERVICES_JSON || path.join(__dirname, 'google-services.json')
const androidPush = fs.existsSync(googleServices)

module.exports = {
  expo: {
    name: identity.name,
    slug: identity.slug,
    owner: identity.easOwner,
    // The store version people see. Build numbers (ios.buildNumber, android.versionCode) are kept by
    // EAS (eas.json: appVersionSource "remote", autoIncrement on production); the values below are
    // only for local builds (expo prebuild + gradlew/xcodebuild).
    version: '1.0.0',
    orientation: 'default',
    icon: './assets/images/icon.png',
    scheme: identity.scheme,
    userInterfaceStyle: 'automatic',
    ios: {
      bundleIdentifier: identity.bundleId,
      buildNumber: '1',
      supportsTablet: true,
      infoPlist: {
        ITSAppUsesNonExemptEncryption: false,
      },
      // Universal links and shared sign-ins for Slatebox Cloud only. EAS turns on the Associated Domains
      // capability on the App ID when it manages the signing; the links work once the server's
      // settings.mobile.ios.appIds names "<TeamID>.com.slatebox.viewer". Until then they open in Safari.
      associatedDomains: [`applinks:${linkHost}`, `webcredentials:${linkHost}`],
      //
      // The app's privacy manifest. Required-reason APIs are the ones React Native and the Expo
      // modules here use (their own PrivacyInfo.xcprivacy files): settings storage, file dates and
      // free disk space. No tracking. What leaves the phone: the photos a person adds to a slate,
      // and the account they sign in with (its ID, name and email address), all for the app's function.
      privacyManifests: {
        NSPrivacyTracking: false,
        NSPrivacyTrackingDomains: [],
        NSPrivacyAccessedAPITypes: [
          { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryUserDefaults', NSPrivacyAccessedAPITypeReasons: ['CA92.1'] },
          { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryFileTimestamp', NSPrivacyAccessedAPITypeReasons: ['C617.1', '0A2A.1', '3B52.1'] },
          { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryDiskSpace', NSPrivacyAccessedAPITypeReasons: ['E174.1', '85F4.1'] },
        ],
        NSPrivacyCollectedDataTypes: [
          {
            NSPrivacyCollectedDataType: 'NSPrivacyCollectedDataTypePhotosorVideos',
            NSPrivacyCollectedDataTypeLinked: true,
            NSPrivacyCollectedDataTypeTracking: false,
            NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'],
          },
          {
            NSPrivacyCollectedDataType: 'NSPrivacyCollectedDataTypeUserID',
            NSPrivacyCollectedDataTypeLinked: true,
            NSPrivacyCollectedDataTypeTracking: false,
            NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'],
          },
          {
            NSPrivacyCollectedDataType: 'NSPrivacyCollectedDataTypeName',
            NSPrivacyCollectedDataTypeLinked: true,
            NSPrivacyCollectedDataTypeTracking: false,
            NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'],
          },
          {
            // The push address a room's server gets when someone turns on notifications for that room; it goes
            // when they leave or the room ends.
            NSPrivacyCollectedDataType: 'NSPrivacyCollectedDataTypeDeviceID',
            NSPrivacyCollectedDataTypeLinked: false,
            NSPrivacyCollectedDataTypeTracking: false,
            NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'],
          },
          {
            NSPrivacyCollectedDataType: 'NSPrivacyCollectedDataTypeEmailAddress',
            NSPrivacyCollectedDataTypeLinked: true,
            NSPrivacyCollectedDataTypeTracking: false,
            NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'],
          },
        ],
      },
    },
    android: {
      package: identity.bundleId,
      versionCode: 1,
      adaptiveIcon: {
        backgroundColor: '#15181d',
        foregroundImage: './assets/images/android-icon-foreground.png',
        backgroundImage: './assets/images/android-icon-background.png',
        monochromeImage: './assets/images/android-icon-monochrome.png',
      },
      predictiveBackGestureEnabled: false,
      // Only the camera, asked for when someone taps Take photo. Choosing a photo uses the system
      // photo picker, which needs no permission on Android 13+ (the picker library adds read storage
      // for Android 12 and older, capped at API 32). Never location, the microphone or all media.
      ...(androidPush && { googleServicesFile: googleServices }),
      // The camera, asked for when someone taps Take photo or Scan; notifications (Android 13+), asked for only
      // after someone joins a room and taps Notify me.
      permissions: ['android.permission.CAMERA', 'android.permission.POST_NOTIFICATIONS'],
      blockedPermissions: [
        'android.permission.RECORD_AUDIO',
        'android.permission.ACCESS_FINE_LOCATION',
        'android.permission.ACCESS_COARSE_LOCATION',
        'android.permission.ACCESS_BACKGROUND_LOCATION',
        'android.permission.ACCESS_MEDIA_LOCATION',
        'android.permission.READ_MEDIA_IMAGES',
        'android.permission.READ_MEDIA_VIDEO',
        'android.permission.READ_MEDIA_AUDIO',
        'android.permission.READ_MEDIA_VISUAL_USER_SELECTED',
        'android.permission.SYSTEM_ALERT_WINDOW',
        // expo-secure-store adds these for biometric-locked items; the app's tokens aren't biometric-locked.
        'android.permission.USE_BIOMETRIC',
        'android.permission.USE_FINGERPRINT',
      ],
      // Android App Links: Slatebox Cloud's slate and presentation addresses open here once the
      // server's assetlinks.json names this app's signing certificates.
      intentFilters: [
        {
          action: 'VIEW',
          autoVerify: true,
          category: ['BROWSABLE', 'DEFAULT'],
          data: [
            { scheme: 'https', host: linkHost, pathPrefix: '/canvas/' },
            { scheme: 'https', host: linkHost, pathPrefix: '/present/' },
            // Join by phone: a room's QR code and join link (/j/<CODE>).
            { scheme: 'https', host: linkHost, pathPrefix: '/j/' },
          ],
        },
      ],
    },
    web: { output: 'single', favicon: './assets/images/favicon.png' },
    plugins: [
      'expo-router',
      // Tokens sit in the Keychain/Keystore without Face ID, so no Face ID prompt or purpose string.
      ['expo-secure-store', { faceIDPermission: false }],
      'expo-web-browser',
      [
        'expo-image-picker',
        {
          cameraPermission,
          photosPermission: 'Slatebox opens your photo library so you can choose a photo to add to a slate.',
          microphonePermission: false,
        },
      ],
      // The Join screen's QR scanner. The same camera text as photos (iOS keeps one), and never the microphone.
      ['expo-camera', { cameraPermission, microphonePermission: false, recordAudioAndroid: false }],
      // Room notifications. Store builds (EAS production) use the production APNs environment.
      [
        'expo-notifications',
        {
          mode: process.env.EAS_BUILD_PROFILE === 'production' ? 'production' : 'development',
          color: '#c9851c',
          defaultChannel: 'rooms',
        },
      ],
      [
        'expo-splash-screen',
        { backgroundColor: '#15181d', image: './assets/images/splash-icon.png', imageWidth: 96 },
      ],
      // Local release builds signed with the Play upload key (plugins/with-upload-signing.js).
      './plugins/with-upload-signing',
    ],
    experiments: { typedRoutes: false, reactCompiler: true },
    extra: {
      identity,
      // The EAS project (expo.dev/accounts/slatebox-llc/projects/slatebox). Build numbers live there too
      // (eas.json appVersionSource "remote").
      eas: { projectId: identity.easProjectId },
      push: { android: androidPush },
    },
  },
}
