import { router, Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useEffect } from 'react'
import { LogBox } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { readRoomNotice } from '@/lib/rooms'
import { onNotificationTap } from '@/platform/notify'
import { loadRooms } from '@/ui/rooms'
import { SessionProvider } from '@/ui/session'
import { useTheme } from '@/ui/theme'

// Expo DOM sends a component's new props with the web view's injectJavaScript, which Android refuses
// here (see src/lib/mailbox.ts, which the canvas reads instead). The refusal is harmless, but in
// development its warning banner sits over the slate's toolbar and takes its taps.
LogBox.ignoreLogs([/DomWebView\.injectJavaScript' has been rejected/])

// A tap on a room notification ("A new question is open", "Your host revealed the results") opens that room: the
// notification names it by id, and the room is on the recent rooms list from when it was joined. A room no longer
// on the list (it ended, or was removed) opens the Join screen.
function RoomNotices() {
  useEffect(
    () =>
      onNotificationTap(async (data) => {
        const notice = readRoomNotice(data)
        if (!notice) return
        const room = (await loadRooms()).find((r) => r.roomId === notice.roomId)
        if (!room) return router.push('/join')
        router.push({ pathname: '/j/[code]', params: { code: room.code, server: room.origin, ...(room.secret ? { k: room.secret } : {}) } })
      }),
    []
  )
  return null
}

export default function RootLayout() {
  const t = useTheme()
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SessionProvider>
        <StatusBar style="auto" />
        <RoomNotices />
        <Stack
          screenOptions={{
            headerTintColor: t.accent,
            headerTitleStyle: { color: t.text },
            headerStyle: { backgroundColor: t.bg },
            contentStyle: { backgroundColor: t.bg },
          }}
        >
          <Stack.Screen name="index" options={{ headerShown: false }} />
          {/* The welcome page is always dark: light status bar text, in light mode too (per screen, as iOS
              asks of each view controller here). */}
          <Stack.Screen name="welcome" options={{ headerShown: false, animation: 'fade', statusBarStyle: 'light' }} />
          <Stack.Screen name="slates" options={{ title: 'Slates', headerLargeTitle: true, headerBackVisible: false, gestureEnabled: false }} />
          <Stack.Screen name="slate/[shareId]" options={{ title: '', headerBackTitle: 'Slates' }} />
          <Stack.Screen name="server" options={{ presentation: 'modal', title: 'Server' }} />
          <Stack.Screen name="account" options={{ presentation: 'modal', title: 'Account' }} />
          <Stack.Screen name="join" options={{ title: 'Join', headerBackTitle: 'Back' }} />
          <Stack.Screen name="j/[code]" options={{ title: 'Join' }} />
        </Stack>
      </SessionProvider>
    </GestureHandlerRootView>
  )
}
