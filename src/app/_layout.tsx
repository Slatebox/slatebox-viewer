import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { SessionProvider } from '@/ui/session'
import { useTheme } from '@/ui/theme'

export default function RootLayout() {
  const t = useTheme()
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SessionProvider>
        <StatusBar style="auto" />
        <Stack
          screenOptions={{
            headerTintColor: t.accent,
            headerTitleStyle: { color: t.text },
            headerStyle: { backgroundColor: t.bg },
            contentStyle: { backgroundColor: t.bg },
          }}
        >
          <Stack.Screen name="index" options={{ headerShown: false }} />
          <Stack.Screen name="welcome" options={{ headerShown: false, animation: 'fade' }} />
          <Stack.Screen name="slates" options={{ title: 'Slates', headerLargeTitle: true, headerBackVisible: false, gestureEnabled: false }} />
          <Stack.Screen name="slate/[shareId]" options={{ title: '', headerBackTitle: 'Slates' }} />
          <Stack.Screen name="server" options={{ presentation: 'modal', title: 'Server' }} />
          <Stack.Screen name="account" options={{ presentation: 'modal', title: 'Account' }} />
        </Stack>
      </SessionProvider>
    </GestureHandlerRootView>
  )
}
