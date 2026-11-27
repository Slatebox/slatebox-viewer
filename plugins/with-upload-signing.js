// Local release builds signed with the Play upload key, without the key or its passwords in the repo.
//
// When Gradle is given SLATEBOX_UPLOAD_PROPERTIES (the path to a keystore.properties file with
// storeFile, storePassword, keyAlias and keyPassword), the release build is signed with it:
//
//   cd android && ./gradlew bundleRelease assembleRelease -PSLATEBOX_UPLOAD_PROPERTIES=/private/path/keystore.properties
//
// Without it, release builds keep Expo's default (the debug key). EAS builds sign with the
// credentials EAS holds and are not affected.
const { withAppBuildGradle } = require('expo/config-plugins')

const MARK = '// slatebox: upload signing'

const SIGNING = `
        ${MARK}
        if (project.hasProperty('SLATEBOX_UPLOAD_PROPERTIES')) {
            release {
                def upload = new Properties()
                file(project.property('SLATEBOX_UPLOAD_PROPERTIES')).withInputStream { upload.load(it) }
                storeFile file(upload.getProperty('storeFile'))
                storePassword upload.getProperty('storePassword')
                keyAlias upload.getProperty('keyAlias')
                keyPassword upload.getProperty('keyPassword')
            }
        }`

module.exports = function withUploadSigning(config) {
  return withAppBuildGradle(config, (config) => {
    let gradle = config.modResults.contents
    if (gradle.includes(MARK)) return config
    const signingConfigs = /signingConfigs \{\n/
    const releaseUsesDebug = /(release \{[^}]*?)signingConfig signingConfigs\.debug/
    if (!signingConfigs.test(gradle) || !releaseUsesDebug.test(gradle)) {
      throw new Error('with-upload-signing: android/app/build.gradle no longer has the expected signingConfigs block.')
    }
    gradle = gradle.replace(signingConfigs, (m) => m + SIGNING.slice(1) + '\n')
    gradle = gradle.replace(
      releaseUsesDebug,
      "$1signingConfig project.hasProperty('SLATEBOX_UPLOAD_PROPERTIES') ? signingConfigs.release : signingConfigs.debug"
    )
    config.modResults.contents = gradle
    return config
  })
}
