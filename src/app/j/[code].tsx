// /j/<CODE>: a room's join link (its QR code, a universal or app link, or the Join screen). The server's own join
// page does the joining and answering, so the app opens that page here instead of copying it. Universal links are
// only Slatebox Cloud's (app.config.js); the Join screen and the app scheme pass the server along.
//
// The page tells the app which room it is in (src/lib/rooms.ts readRoomMessage): the room goes on the Join screen's
// Recent rooms list, the phone buzzes when a question opens or results come in, and, after the join and only if
// the room allows it, the app offers notifications. A yes hands the phone's push address to the page, which sends
// it with its own seat: the seat token never leaves the page.
import * as Linking from 'expo-linking'
import { Redirect, router, Stack, useLocalSearchParams } from 'expo-router'
import React, { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native'
import { WebView as PlainWebView, type WebViewProps } from 'react-native-webview'
import identity from '../../../identity'
import { formatRoomCode, joinPageUrl, normalizeRoomCode, parseJoinLink, type JoinLink } from '@/lib/join'
import { forgetRoom, readRoomMessage, rememberRoom, setPushScript, updateRoom } from '@/lib/rooms'
import { askForPush, momentHaptic, pushOfferable } from '@/platform/notify'
import { changeRooms, loadRooms } from '@/ui/rooms'
import { useTheme } from '@/ui/theme'

type Offer = null | 'ask' | 'asking' | 'denied' | 'on' | 'failed'
// The library types WebView without its ref; the ref is the native view, which has injectJavaScript.
type WebViewHandle = { injectJavaScript(script: string): void }
const WebView = PlainWebView as unknown as React.ComponentType<WebViewProps & { ref?: React.Ref<WebViewHandle> }>

export default function JoinRoom() {
  const params = useLocalSearchParams<{ code: string; server?: string; k?: string }>()
  const opened = Linking.useLinkingURL()
  const t = useTheme()
  const [failed, setFailed] = useState<'off' | 'offline' | null>(null)
  const [offer, setOffer] = useState<Offer>(null)
  const [pushOn, setPushOn] = useState(false)
  const web = useRef<WebViewHandle>(null)
  // What the page was last asked to do with the push address, until it answers.
  const pending = useRef<'on' | 'off' | null>(null)
  const code = normalizeRoomCode(params.code)

  let origin: string | null = identity.cloudOrigin
  if (params.server) {
    const fromScheme = code ? parseJoinLink(`${identity.scheme}://open?server=${encodeURIComponent(params.server)}&join=${code}`, identity.scheme) : null
    origin = fromScheme ? fromScheme.origin : null
  }
  // A scanned QR passes its #k along; a universal link carries it in the URL the app was opened with.
  const fromUrl = opened && origin ? parseJoinLink(opened, identity.scheme) : null
  const secret = params.k ?? (fromUrl && fromUrl.code === code && fromUrl.origin === origin ? fromUrl.secret : undefined)

  // On the Recent rooms list from the moment it opens (the page adds the room's id once it has joined).
  useEffect(() => {
    if (!code || !origin) return
    void changeRooms((list, now) => rememberRoom(list, { origin, code, secret }, now))
  }, [code, origin, secret])

  // The page never answered (it reloaded, or lost its connection): "Turning on…" never stays on screen.
  useEffect(() => {
    if (offer !== 'asking') return
    const timer = setTimeout(() => {
      pending.current = null
      setOffer('failed')
    }, 15000)
    return () => clearTimeout(timer)
  }, [offer])

  // "On" and "couldn't" notes go away by themselves.
  useEffect(() => {
    if (offer !== 'on' && offer !== 'failed') return
    const timer = setTimeout(() => setOffer(null), 5000)
    return () => clearTimeout(timer)
  }, [offer])

  if (!code || !origin) return <Redirect href="/join" />
  const room = { origin, code }
  const link: JoinLink = { origin, code }
  if (secret) link.secret = secret
  const page = joinPageUrl(link)
  const host = new URL(origin).host

  const sendPush = (ref: string | null) => {
    const script = setPushScript(ref)
    if (!script || !web.current) return false
    pending.current = ref ? 'on' : 'off'
    web.current.injectJavaScript(script)
    return true
  }

  const onMessage = async (text: string) => {
    const m = readRoomMessage(text)
    if (!m) return
    if (m.type === 'room') {
      if (m.code !== code) return
      setPushOn(m.pushOn)
      await changeRooms((list) => updateRoom(list, room, { roomId: m.roomId, pushOn: m.pushOn }))
      const known = (await loadRooms()).find((r) => r.origin === origin && r.code === code)
      if (m.push && !m.pushOn && !known?.pushAsked && (await pushOfferable())) setOffer('ask')
    } else if (m.type === 'moment') {
      momentHaptic(m.moment)
    } else if (m.type === 'push') {
      const asked = pending.current
      pending.current = null
      // A failed change leaves things as they were: the server still has (or still lacks) the address.
      if (m.ok) {
        setPushOn(m.pushOn)
        await changeRooms((list) => updateRoom(list, room, { pushOn: m.pushOn }))
      }
      if (asked === 'on') setOffer(m.ok && m.pushOn ? 'on' : 'failed')
      else if (asked === 'off' && !m.ok) Alert.alert('Couldn’t turn off notifications', 'Check your connection and try again.')
    } else if (m.type === 'ended') {
      setOffer(null)
      setPushOn(false)
      await changeRooms((list) => forgetRoom(list, { roomId: m.roomId, origin, code }))
    }
  }

  const notifyMe = async () => {
    setOffer('asking')
    await changeRooms((list) => updateRoom(list, room, { pushAsked: true }))
    // null: the person said no (Settings can change that); a throw: the phone couldn't get its address (no
    // connection), which Settings would not fix.
    let ref: string | null
    try {
      ref = await askForPush()
    } catch {
      return setOffer('failed')
    }
    if (!ref) return setOffer('denied')
    if (!sendPush(ref)) setOffer('failed')
  }

  const notNow = async () => {
    setOffer(null)
    await changeRooms((list) => updateRoom(list, room, { pushAsked: true }))
  }

  const turnOff = () =>
    Alert.alert('Notifications for this room', 'You get one when a new question opens or the results come in.', [
      { text: 'Keep them', style: 'cancel' },
      { text: 'Turn off', style: 'destructive', onPress: () => sendPush(null) },
    ])

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <Stack.Screen
        options={{
          title: formatRoomCode(code),
          headerBackTitle: 'Back',
          headerRight: pushOn
            ? () => (
                <Pressable testID="room-notifications" onPress={turnOff} hitSlop={8} accessibilityRole="button" accessibilityLabel="Notifications on for this room">
                  <Text style={{ color: t.accent, fontSize: 15 }}>Notifications on</Text>
                </Pressable>
              )
            : undefined,
        }}
      />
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
          <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace('/join'))}>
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
          // Only the room's own page talks to the app (the message source is checked too).
          onMessage={(e) => {
            if (!e.nativeEvent.url || !e.nativeEvent.url.startsWith(`${origin}/`)) return
            void onMessage(e.nativeEvent.data)
          }}
          ref={web}
          allowsBackForwardNavigationGestures
          mediaPlaybackRequiresUserAction
          sharedCookiesEnabled={false}
        />
      )}
      {offer && !failed ? (
        <View testID="push-offer" style={[s.offer, { backgroundColor: t.card, borderColor: t.line }]}>
          {offer === 'ask' || offer === 'asking' ? (
            <>
              <Text style={[s.offerText, { color: t.text }]}>Get a notification when a new question opens or the results come in?</Text>
              <View style={s.offerRow}>
                <Pressable testID="push-not-now" onPress={() => void notNow()} style={[s.small, { borderColor: t.line }]} disabled={offer === 'asking'}>
                  <Text style={{ color: t.text, fontSize: 16 }}>Not now</Text>
                </Pressable>
                <Pressable testID="push-yes" onPress={() => void notifyMe()} style={[s.small, { backgroundColor: t.accent, borderColor: t.accent }]} disabled={offer === 'asking'}>
                  <Text style={{ color: t.accentText, fontSize: 16, fontWeight: '700' }}>{offer === 'asking' ? 'Turning on…' : 'Notify me'}</Text>
                </Pressable>
              </View>
            </>
          ) : offer === 'denied' ? (
            <>
              <Text style={[s.offerText, { color: t.text }]}>Notifications are off for Slatebox. You can turn them on in Settings.</Text>
              <View style={s.offerRow}>
                <Pressable onPress={() => setOffer(null)} style={[s.small, { borderColor: t.line }]}>
                  <Text style={{ color: t.text, fontSize: 16 }}>Close</Text>
                </Pressable>
                <Pressable
                  testID="push-settings"
                  onPress={() => {
                    setOffer(null)
                    void Linking.openSettings()
                  }}
                  style={[s.small, { backgroundColor: t.accent, borderColor: t.accent }]}
                >
                  <Text style={{ color: t.accentText, fontSize: 16, fontWeight: '700' }}>Open Settings</Text>
                </Pressable>
              </View>
            </>
          ) : (
            <Text style={[s.offerText, { color: t.text }]}>
              {offer === 'on' ? 'Notifications are on for this room.' : 'Couldn’t turn on notifications. Try again later.'}
            </Text>
          )}
        </View>
      ) : null}
    </View>
  )
}

const s = StyleSheet.create({
  notice: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 32 },
  title: { fontSize: 22, fontWeight: '700', textAlign: 'center' },
  body: { fontSize: 16, textAlign: 'center' },
  button: { height: 50, borderRadius: 12, paddingHorizontal: 24, alignItems: 'center', justifyContent: 'center' },
  loading: { alignItems: 'center', justifyContent: 'center' },
  offer: { position: 'absolute', left: 12, right: 12, bottom: 24, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, padding: 16, gap: 12 },
  offerText: { fontSize: 16, lineHeight: 22 },
  offerRow: { flexDirection: 'row', justifyContent: 'flex-end', gap: 12 },
  small: { height: 44, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center' },
})
