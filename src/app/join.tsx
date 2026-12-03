// Join: scan a room's QR code, or type the code shown beside it. A typed code joins on the server the app uses;
// a scanned link names its own server, and one that isn't the app's asks first. A scanned slate link opens the slate.
// The scanner frames the code, buzzes once when it reads one, says once (not on every frame) when a code isn't
// Slatebox's, and has a light for dark rooms. Recent rooms (src/lib/rooms.ts) open again with one tap.
import { CameraView, useCameraPermissions } from 'expo-camera'
import * as Linking from 'expo-linking'
import { router, useFocusEffect } from 'expo-router'
import { useCallback, useRef, useState } from 'react'
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import identity from '../../identity'
import { formatRoomCode, normalizeRoomCode, parseJoinLink, type JoinLink } from '@/lib/join'
import { parseSlateLink } from '@/lib/links'
import { forgetRoom, freshSighting, sinceText, type RecentRoom } from '@/lib/rooms'
import { momentHaptic } from '@/platform/notify'
import { changeRooms, useRecentRooms } from '@/ui/rooms'
import { useSession } from '@/ui/session'
import { useTheme } from '@/ui/theme'

export default function Join() {
  const { server } = useSession()
  const t = useTheme()
  const [permission, requestPermission] = useCameraPermissions()
  const [typed, setTyped] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [torch, setTorch] = useState(false)
  const [scanning, setScanning] = useState(true)
  const handling = useRef(false)
  const lastSighting = useRef<{ data: string; at: number } | null>(null)
  const recent = useRecentRooms()

  // Back on this screen (from a room, or a "Join on…?" Cancel): the scanner reads again, the light goes off.
  useFocusEffect(
    useCallback(() => {
      handling.current = false
      lastSighting.current = null
      setScanning(true)
      return () => {
        setTorch(false)
        setScanning(false)
      }
    }, [])
  )

  const go = (link: JoinLink) =>
    router.push({ pathname: '/j/[code]', params: { code: link.code, server: link.origin, ...(link.secret ? { k: link.secret } : {}) } })

  const open = (link: JoinLink) => {
    if (link.origin === server.origin) return go(link)
    const host = new URL(link.origin).host
    handling.current = true
    Alert.alert(`Join on ${host}?`, `This room is on ${host}, not ${server.label}.`, [
      { text: 'Cancel', style: 'cancel', onPress: () => (handling.current = false) },
      { text: 'Join', onPress: () => go(link) },
    ])
  }

  const scanned = (data: string) => {
    if (handling.current) return
    const now = Date.now()
    if (!freshSighting(lastSighting.current, data, now)) return
    lastSighting.current = { data, at: now }
    const join = parseJoinLink(data, identity.scheme)
    if (join) {
      handling.current = true
      momentHaptic('scanned')
      setError(null)
      return open(join)
    }
    const slate = parseSlateLink(data, identity.scheme)
    if (slate) {
      handling.current = true
      momentHaptic('scanned')
      setError(null)
      return router.push({ pathname: '/open', params: { server: slate.origin, slate: slate.shareId, present: slate.present ? '1' : '' } })
    }
    setError(
      /^http:\/\//i.test(data.trim())
        ? 'That QR code isn’t a secure (https) link, so Slatebox won’t open it.'
        : 'That QR code isn’t a Slatebox room or slate. Look for the code beside it and type it below.'
    )
  }

  const submit = () => {
    const code = normalizeRoomCode(typed)
    if (!code) return setError('Codes are 6 letters and numbers, like K7Q-4MZ.')
    setError(null)
    open({ origin: server.origin, code })
  }

  const reopen = (room: RecentRoom) =>
    router.push({ pathname: '/j/[code]', params: { code: room.code, server: room.origin, ...(room.secret ? { k: room.secret } : {}) } })

  const remove = (room: RecentRoom) =>
    Alert.alert(`Remove ${formatRoomCode(room.code)}?`, 'It comes off this list. You stay in the room until it ends.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => void changeRooms((list) => forgetRoom(list, { origin: room.origin, code: room.code })) },
    ])

  const denied = permission && !permission.granted && !permission.canAskAgain

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: t.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={s.camera}>
        {permission?.granted ? (
          <>
            <CameraView
              testID="join-scanner"
              style={StyleSheet.absoluteFill}
              facing="back"
              enableTorch={torch}
              active={scanning}
              barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
              onBarcodeScanned={scanning ? ({ data }) => scanned(data) : undefined}
            />
            {/* The frame to aim at, and the light. */}
            <View pointerEvents="none" style={s.frameWrap}>
              <View style={s.frame} />
              <Text style={s.hint}>Point at the QR code on the screen</Text>
            </View>
            <Pressable
              testID="join-torch"
              onPress={() => setTorch((on) => !on)}
              accessibilityRole="button"
              accessibilityLabel={torch ? 'Turn the light off' : 'Turn the light on'}
              style={[s.torch, { backgroundColor: torch ? t.accent : 'rgba(0,0,0,0.55)' }]}
            >
              <Text style={{ color: torch ? t.accentText : '#fff', fontSize: 15, fontWeight: '600' }}>{torch ? 'Light on' : 'Light'}</Text>
            </Pressable>
          </>
        ) : (
          <View style={[s.ask, { backgroundColor: t.card }]}>
            <Text style={[s.body, { color: t.muted }]}>Point the camera at the QR code on the screen to join.</Text>
            {denied ? (
              <>
                <Text style={[s.body, { color: t.muted }]}>The camera is off for Slatebox. Turn it on in Settings, or type the code below.</Text>
                <Pressable testID="camera-settings" onPress={() => void Linking.openSettings()} style={[s.button, { backgroundColor: t.accent }]}>
                  <Text style={{ color: t.accentText, fontSize: 17, fontWeight: '700' }}>Open Settings</Text>
                </Pressable>
              </>
            ) : (
              <Pressable testID="allow-camera" onPress={() => void requestPermission()} style={[s.button, { backgroundColor: t.accent }]}>
                <Text style={{ color: t.accentText, fontSize: 17, fontWeight: '700' }}>Scan a QR code</Text>
              </Pressable>
            )}
          </View>
        )}
      </View>
      <ScrollView style={s.below} contentContainerStyle={s.form} keyboardShouldPersistTaps="handled">
        <Text style={[s.label, { color: t.text }]}>Or type the code</Text>
        <TextInput
          testID="join-code"
          value={typed}
          onChangeText={(v) => {
            setTyped(v)
            setError(null)
          }}
          onSubmitEditing={submit}
          placeholder="K7Q-4MZ"
          placeholderTextColor={t.muted}
          autoCapitalize="characters"
          autoCorrect={false}
          returnKeyType="go"
          maxLength={12}
          style={[s.input, { color: t.text, backgroundColor: t.card, borderColor: t.line }]}
        />
        <Pressable testID="join-submit" onPress={submit} style={[s.button, { backgroundColor: t.accent }]}>
          <Text style={{ color: t.accentText, fontSize: 17, fontWeight: '700' }}>Join on {server.label}</Text>
        </Pressable>
        {error ? (
          <Text testID="join-error" style={{ color: t.danger, fontSize: 15 }}>
            {error}
          </Text>
        ) : null}
        {recent.length ? (
          <View testID="recent-rooms" style={s.recent}>
            <Text style={[s.label, { color: t.text }]}>Recent rooms</Text>
            {recent.map((room) => {
              const host = new URL(room.origin).host
              return (
                <Pressable
                  key={`${room.origin}/${room.code}`}
                  testID={`recent-${room.code}`}
                  onPress={() => reopen(room)}
                  onLongPress={() => remove(room)}
                  accessibilityRole="button"
                  accessibilityLabel={`Room ${formatRoomCode(room.code)} on ${host}`}
                  accessibilityHint="Opens the room. Press and hold to remove it from this list."
                  style={[s.row, { backgroundColor: t.card, borderColor: t.line }]}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: t.text, fontSize: 17, fontWeight: '700', letterSpacing: 1 }}>{formatRoomCode(room.code)}</Text>
                    <Text style={{ color: t.muted, fontSize: 14 }}>
                      {host} · {sinceText(room.lastAt, Date.now())}
                      {room.pushOn ? ' · Notifications on' : ''}
                    </Text>
                  </View>
                  <Text style={{ color: t.accent, fontSize: 16 }}>Open</Text>
                </Pressable>
              )
            })}
          </View>
        ) : null}
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

const s = StyleSheet.create({
  camera: { flex: 1, minHeight: 240, margin: 16, borderRadius: 16, overflow: 'hidden' },
  frameWrap: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', gap: 12 },
  frame: { width: '62%', aspectRatio: 1, borderRadius: 20, borderWidth: 3, borderColor: 'rgba(255,255,255,0.9)' },
  hint: { color: '#fff', fontSize: 15, fontWeight: '600', textShadowColor: 'rgba(0,0,0,0.6)', textShadowRadius: 4 },
  torch: { position: 'absolute', right: 12, bottom: 12, height: 40, paddingHorizontal: 14, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  ask: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 24 },
  below: { flexGrow: 0, maxHeight: '55%' },
  form: { gap: 12, paddingHorizontal: 16, paddingBottom: 24 },
  label: { fontSize: 16, fontWeight: '600' },
  input: { height: 52, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 16, fontSize: 22, letterSpacing: 4, fontWeight: '700' },
  body: { fontSize: 16, textAlign: 'center' },
  button: { height: 50, borderRadius: 12, paddingHorizontal: 24, alignItems: 'center', justifyContent: 'center' },
  recent: { gap: 8, marginTop: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 16, paddingVertical: 12 },
})
