// Join by phone notifications on this phone (expo-notifications): asked for only after someone joins a room and
// taps "Notify me", never at launch. The phone's push address goes to the room's page, which hands it to the server
// with its own seat (src/app/j/[code].tsx). Android needs the app's Firebase file in the build
// (app.config.js extra.push.android); without it the app does not offer notifications there.
import Constants from 'expo-constants'
import * as Device from 'expo-device'
import * as Haptics from 'expo-haptics'
import * as Notifications from 'expo-notifications'
import { Platform } from 'react-native'
import identity from '../../identity'

// The channel the server names (web/app/imports/api/common/rooms/push.mjs channelId).
const CHANNEL = 'rooms'

// A room notification that arrives while the app is open shows as a banner, quietly: the room's page buzzes
// the phone itself (the moment haptics below) when the room is on screen.
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
})

/** Whether this phone and this build can get room notifications at all. */
export function pushPossible(): boolean {
  if (!Device.isDevice) return false
  if (Platform.OS === 'ios') return true
  if (Platform.OS === 'android') return (Constants.expoConfig?.extra as any)?.push?.android === true
  return false
}

/** Whether to offer: possible here, and the person has not turned notifications off for Slatebox in Settings. */
export async function pushOfferable(): Promise<boolean> {
  if (!pushPossible()) return false
  const now = await Notifications.getPermissionsAsync().catch(() => null)
  if (!now) return false
  return now.granted || now.canAskAgain
}

/** Asks (once the person tapped "Notify me") and returns the phone's push address, or null when they said no. */
export async function askForPush(): Promise<string | null> {
  if (!pushPossible()) return null
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(CHANNEL, {
      name: 'Join by phone',
      description: 'A new question is open, or your host revealed the results.',
      importance: Notifications.AndroidImportance.HIGH,
    })
  }
  let perm = await Notifications.getPermissionsAsync()
  if (!perm.granted && perm.canAskAgain) perm = await Notifications.requestPermissionsAsync()
  if (!perm.granted) return null
  const projectId = (Constants.expoConfig?.extra as any)?.eas?.projectId ?? identity.easProjectId
  const token = await Notifications.getExpoPushTokenAsync({ projectId })
  return token.data
}

/** A tap on a room notification (also the one that opened the app), with its data. */
export function onNotificationTap(handle: (data: unknown) => void): () => void {
  let done = false
  void Notifications.getLastNotificationResponseAsync().then((last) => {
    if (!done && last) {
      handle(last.notification.request.content.data)
      void Notifications.clearLastNotificationResponseAsync()
    }
  })
  const sub = Notifications.addNotificationResponseReceivedListener((response) => {
    handle(response.notification.request.content.data)
    void Notifications.clearLastNotificationResponseAsync()
  })
  return () => {
    done = true
    sub.remove()
  }
}

/** The phone buzzes: a question opened (a tap) or results came in (success). */
export function momentHaptic(moment: 'open' | 'revealed' | 'scanned') {
  if (moment === 'revealed') void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {})
  else void Haptics.impactAsync(moment === 'scanned' ? Haptics.ImpactFeedbackStyle.Medium : Haptics.ImpactFeedbackStyle.Light).catch(() => {})
}
