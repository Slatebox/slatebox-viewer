// /j/<CODE>: a room's join link (its QR code, a universal or app link, or the Join screen). The server's own join
// page does the joining and answering, so the app opens that page here instead of copying it. Universal links are
// only Slatebox Cloud's (app.config.js); the Join screen and the app scheme pass the server along.
import * as Linking from 'expo-linking'
import { Redirect, router, Stack, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native'
import { WebView } from 'react-native-webview'
import identity from '../../../identity'
import { formatRoomCode, joinPageUrl, normalizeRoomCode, parseJoinLink, type JoinLink } from '@/lib/join'
import { useTheme } from '@/ui/theme'

export default function JoinRoom() {
  const params = useLocalSearchParams<{ code: string; server?: string; k?: string }>()
  const opened = Linking.useLinkingURL()
  const t = useTheme()
  const [failed, setFailed] = useState<'off' | 'offline' | null>(null)
  const code = normalizeRoomCode(params.code)
  if (!code) return <Redirect href="/join" />

  let origin = identity.cloudOrigin
  if (params.server) {
    const fromScheme = parseJoinLink(`${identity.scheme}://open?server=${encodeURIComponent(params.server)}&join=${code}`, identity.scheme)
    if (!fromScheme) return <Redirect href="/join" />
    origin = fromScheme.origin
  }
  const link: JoinLink = { origin, code }
  // A scanned QR passes its #k along; a universal link carries it in the URL the app was opened with.
  const fromUrl = opened ? parseJoinLink(opened, identity.scheme) : null
  const secret = params.k ?? (fromUrl && fromUrl.code === code && fromUrl.origin === origin ? fromUrl.secret : undefined)
  if (secret) link.secret = secret
  const page = joinPageUrl(link)
  const host = new URL(origin).host

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <Stack.Screen options={{ title: formatRoomCode(code), headerBackTitle: 'Back' }} />
      {failed ? (
        <View style={s.notice}>
          <Text style={[s.title, { color: t.text }]}>{failed === 'off' ? 'Couldn’t join this room' : 'No connection'}</Text>
          <Text style={[s.body, { color: t.muted }]}>
            {failed === 'off'
              ? `${host} didn’t find room ${formatRoomCode(code)}. Check the code on the screen, or ask the host whether Join by phone is turned on.`
              : `Couldn’t reach ${host}. Check your connection and try again.`}
          </Text>
          <Pressable testID="join-retry" onPress={() => setFailed(null)} style={[s.button, { backgroundColor: t.accent }]}>
            <Text style={{ color: t.accentText, fontSize: 17, fontWeight: '700' }}>Try again</Text>
          </Pressable>
          <Pressable onPress={() => router.replace('/join')}>
            <Text style={{ color: t.accent, fontSize: 17 }}>Enter another code</Text>
          </Pressable>
        </View>
      ) : (
        <WebView
          testID="join-page"
          source={{ uri: page }}
          style={{ flex: 1, backgroundColor: t.bg }}
          startInLoadingState
          renderLoading={() => (
            <View style={[StyleSheet.absoluteFill, s.loading, { backgroundColor: t.bg }]}>
              <ActivityIndicator />
            </View>
          )}
          // The room's page only: anything else on the web opens in the phone's browser.
          originWhitelist={['https://*']}
          onShouldStartLoadWithRequest={(req) => {
            let next: URL
            try {
              next = new URL(req.url)
            } catch {
              return false
            }
            if (next.origin === origin) return true
            if (next.protocol === 'https:') void Linking.openURL(req.url)
            return false
          }}
          onHttpError={(e) => {
            if (e.nativeEvent.url.split('#')[0] === page.split('#')[0] && e.nativeEvent.statusCode >= 400) setFailed('off')
          }}
          onError={() => setFailed('offline')}
          allowsBackForwardNavigationGestures
          mediaPlaybackRequiresUserAction
          sharedCookiesEnabled={false}
        />
      )}
    </View>
  )
}

const s = StyleSheet.create({
  notice: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 32 },
  title: { fontSize: 22, fontWeight: '700', textAlign: 'center' },
  body: { fontSize: 16, textAlign: 'center' },
  button: { height: 50, borderRadius: 12, paddingHorizontal: 24, alignItems: 'center', justifyContent: 'center' },
  loading: { alignItems: 'center', justifyContent: 'center' },
})
