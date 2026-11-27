// Expo config. The app's identity (bundle ID, scheme) comes from identity.js only.
const identity = require('./identity')

module.exports = {
  expo: {
    name: identity.name,
    slug: identity.slug,
    version: '0.1.0',
    orientation: 'default',
    icon: './assets/images/icon.png',
    scheme: identity.scheme,
    userInterfaceStyle: 'automatic',
    ios: {
      bundleIdentifier: identity.bundleId,
      supportsTablet: true,
      infoPlist: {
        ITSAppUsesNonExemptEncryption: false,
      },
      // Universal links (applinks:<host>) need the Apple team ID in the server's
      // settings.mobile.ios.appIds first; until then links arrive on the custom scheme.
    },
    android: {
      package: identity.bundleId,
      adaptiveIcon: {
        backgroundColor: '#15181d',
        foregroundImage: './assets/images/android-icon-foreground.png',
        backgroundImage: './assets/images/android-icon-background.png',
        monochromeImage: './assets/images/android-icon-monochrome.png',
      },
      predictiveBackGestureEnabled: false,
    },
    web: { output: 'single', favicon: './assets/images/favicon.png' },
    plugins: [
      'expo-router',
      'expo-secure-store',
      'expo-web-browser',
      [
        'expo-image-picker',
        {
          cameraPermission: 'Slatebox uses the camera so you can add photos to your slates.',
          photosPermission: 'Slatebox opens your photos so you can add one to a slate.',
          microphonePermission: false,
        },
      ],
      [
        'expo-splash-screen',
        { backgroundColor: '#15181d', image: './assets/images/splash-icon.png', imageWidth: 96 },
      ],
    ],
    experiments: { typedRoutes: false, reactCompiler: true },
    extra: { identity },
  },
}
