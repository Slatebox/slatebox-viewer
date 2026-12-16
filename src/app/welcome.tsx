// Sign in: through the system browser (passkeys and saved sign-ins work there), to Slatebox Cloud
// or the team's own server.
import { Image } from 'expo-image'
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { useCallback, useState } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import * as WebBrowser from 'expo-web-browser'
import { pendingSlate, shareUrl, slateRoute } from '@/lib/links'
import { OAuthError } from '@/lib/oauth'
import { useSession } from '@/ui/session'
import { useTheme } from '@/ui/theme'

export default function Welcome() {
  const { server, signIn, busy, session } = useSession()
  const { server: requested, slate, present } = useLocalSearchParams<{ server?: string; slate?: string; present?: string }>()
  const link = pendingSlate(server.origin, { server: requested, slate, present })
  const t = useTheme()
  const [error, setError] = useState<string | null>(null)

  useFocusEffect(
    useCallback(() => {
      if (session) {
        const next = pendingSlate(session.origin, { server: requested, slate, present })
        router.replace(next ? slateRoute(next) : '/slates')
      }
    }, [session, requested, slate, present])
  )

  const go = async () => {
    setError(null)
    try {
      await signIn()
      // Android may move the app to its OAuth return screen while the browser closes.
      router.replace(link ? slateRoute(link) : '/slates')
    } catch (e) {
      if (e instanceof OAuthError && e.code === 'cancelled') return
      setError((e as Error).message || 'Couldn’t sign in.')
    }
  }

  return (
    <SafeAreaView style={[s.page, { backgroundColor: t.ink }]}>
      {/* One phone-width column, centered on a tablet, so the text and buttons don't stretch across it. */}
      <View style={s.column}>
        <View style={s.hero}>
          <Image source={require('../../assets/images/splash-icon.png')} style={s.mark} contentFit="contain" />
          <Text style={s.title}>Slatebox</Text>
          <Text style={s.lede}>{link ? `Sign in to open this ${link.present ? 'presentation' : 'slate'} on ${server.label}, or try the link in your browser.` : 'Open your slates, present them and add photos. Read saved slates offline.'}</Text>
        </View>

        <View style={s.actions}>
          <Pressable
            testID="sign-in"
            accessibilityRole="button"
            onPress={go}
            disabled={busy}
            style={({ pressed }) => [s.primary, { opacity: pressed || busy ? 0.7 : 1 }]}
          >
            {busy ? <ActivityIndicator color="#15181d" /> : <Text style={s.primaryText}>Sign in</Text>}
          </Pressable>
          {link ? (
            <Pressable
              testID="open-shared-link"
              accessibilityRole="link"
              disabled={busy}
              onPress={() => void WebBrowser.openBrowserAsync(shareUrl(link.origin, link.shareId, link.present)).catch(() => setError('Couldn’t open the browser.'))}
              style={s.server}
            >
              <Text style={s.serverValue}>Open in browser</Text>
              <Text style={s.serverLabel}>↗</Text>
            </Pressable>
          ) : null}
          <Pressable disabled={busy} testID="change-server" accessibilityRole="button" onPress={() => router.push('/server')} style={s.server}>
            <Text style={s.serverLabel}>Server</Text>
            <Text style={s.serverValue} numberOfLines={1}>
              {server.label} ›
            </Text>
          </Pressable>
          <Pressable testID="join" accessibilityRole="button" onPress={() => router.push('/join')} style={s.server}>
            <Text style={s.serverValue}>Join with a code or QR</Text>
            <Text style={s.serverLabel}>›</Text>
          </Pressable>
          {error ? (
            <Text testID="sign-in-error" style={s.error}>
              {error}
            </Text>
          ) : null}
          <Text style={s.fine}>Join a live session without an account. For full editing, open the slate on the web.</Text>
        </View>
      </View>
    </SafeAreaView>
  )
}

const s = StyleSheet.create({
  page: { flex: 1, paddingHorizontal: 24 },
  column: { flex: 1, width: '100%', maxWidth: 480, alignSelf: 'center', justifyContent: 'space-between' },
  hero: { flex: 1, alignItems: 'flex-start', justifyContent: 'center', gap: 12 },
  mark: { width: 72, height: 72 },
  title: { color: '#ffffff', fontSize: 40, fontWeight: '800', letterSpacing: -0.5 },
  lede: { color: '#c7cbd1', fontSize: 18, lineHeight: 25 },
  actions: { gap: 14, paddingBottom: 12 },
  primary: { backgroundColor: '#fbcc88', borderRadius: 14, height: 54, alignItems: 'center', justifyContent: 'center' },
  primaryText: { color: '#15181d', fontSize: 18, fontWeight: '700' },
  server: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: '#22262d', borderRadius: 14, paddingHorizontal: 16, height: 50 },
  serverLabel: { color: '#9ca3af', fontSize: 16 },
  serverValue: { color: '#ffffff', fontSize: 16, fontWeight: '600', maxWidth: '70%' },
  error: { color: '#ff8a80', fontSize: 15 },
  fine: { color: '#9ca3af', fontSize: 13, textAlign: 'center' },
})
