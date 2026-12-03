// Join: scan a room's QR code, or type the code shown beside it. A typed code joins on the server the app uses;
// a scanned link names its own server, and one that isn't the app's asks first. A scanned slate link opens the slate.
import { CameraView, useCameraPermissions } from 'expo-camera'
import { router } from 'expo-router'
import { useRef, useState } from 'react'
import { Alert, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import identity from '../../identity'
import { normalizeRoomCode, parseJoinLink, type JoinLink } from '@/lib/join'
import { parseSlateLink } from '@/lib/links'
import { useSession } from '@/ui/session'
import { useTheme } from '@/ui/theme'

export default function Join() {
  const { server } = useSession()
  const t = useTheme()
  const [permission, requestPermission] = useCameraPermissions()
  const [typed, setTyped] = useState('')
  const [error, setError] = useState<string | null>(null)
  const handling = useRef(false)

  const open = (link: JoinLink) => {
    const go = () =>
      router.replace({ pathname: '/j/[code]', params: { code: link.code, server: link.origin, ...(link.secret ? { k: link.secret } : {}) } })
    if (link.origin === server.origin) return go()
    const host = new URL(link.origin).host
    handling.current = true
    Alert.alert(`Join on ${host}?`, `This room is on ${host}, not ${server.label}.`, [
      { text: 'Cancel', style: 'cancel', onPress: () => (handling.current = false) },
      { text: 'Join', onPress: go },
    ])
  }

  const scanned = (data: string) => {
    if (handling.current) return
    const join = parseJoinLink(data, identity.scheme)
    if (join) {
      handling.current = true
      return open(join)
    }
    const slate = parseSlateLink(data, identity.scheme)
    if (slate) {
      handling.current = true
      return router.replace({ pathname: '/open', params: { server: slate.origin, slate: slate.shareId, present: slate.present ? '1' : '' } })
    }
    setError('That QR code isn’t a Slatebox room or slate.')
  }

  const submit = () => {
    const code = normalizeRoomCode(typed)
    if (!code) return setError('Codes are 6 letters and numbers, like K7Q-4MZ.')
    setError(null)
    open({ origin: server.origin, code })
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: t.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={s.camera}>
        {permission?.granted ? (
          <CameraView
            testID="join-scanner"
            style={StyleSheet.absoluteFill}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={({ data }) => scanned(data)}
          />
        ) : (
          <View style={[s.ask, { backgroundColor: t.card }]}>
            <Text style={[s.body, { color: t.muted }]}>Point the camera at the QR code on the screen to join.</Text>
            {permission && !permission.canAskAgain ? (
              <Text style={[s.body, { color: t.muted }]}>The camera is off for Slatebox. Turn it on in Settings, or type the code below.</Text>
            ) : (
              <Pressable testID="allow-camera" onPress={() => void requestPermission()} style={[s.button, { backgroundColor: t.accent }]}>
                <Text style={{ color: t.accentText, fontSize: 17, fontWeight: '700' }}>Scan a QR code</Text>
              </Pressable>
            )}
          </View>
        )}
      </View>
      <View style={s.form}>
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
        {error ? <Text style={{ color: t.danger, fontSize: 15 }}>{error}</Text> : null}
      </View>
    </KeyboardAvoidingView>
  )
}

const s = StyleSheet.create({
  camera: { flex: 1, margin: 16, borderRadius: 16, overflow: 'hidden' },
  ask: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 24 },
  form: { gap: 12, paddingHorizontal: 16, paddingBottom: 24 },
  label: { fontSize: 16, fontWeight: '600' },
  input: { height: 52, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 16, fontSize: 22, letterSpacing: 4, fontWeight: '700' },
  body: { fontSize: 16, textAlign: 'center' },
  button: { height: 50, borderRadius: 12, paddingHorizontal: 24, alignItems: 'center', justifyContent: 'center' },
})
