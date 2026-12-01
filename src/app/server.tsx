// The server switcher: Slatebox Cloud, or the team's own address. Each server keeps its own sign-in.
import { router } from 'expo-router'
import { useState } from 'react'
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { InstallChangedError } from '@/lib/install'
import { normalizeServer } from '@/lib/server'
import { useSession } from '@/ui/session'
import { useTheme } from '@/ui/theme'

export default function ServerSheet() {
  const { server, recentServers, chooseServer, forgetServer } = useSession()
  const t = useTheme()
  const [address, setAddress] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [checking, setChecking] = useState<string | null>(null)
  // An address that now answers as another install than the one this phone signed in to.
  const [changed, setChanged] = useState<string | null>(null)

  const pick = async (origin: string) => {
    setError(null)
    setChanged(null)
    setChecking(origin)
    try {
      await chooseServer(origin)
      router.dismissTo('/')
    } catch (e) {
      setError((e as Error).message)
      if (e instanceof InstallChangedError) setChanged(origin)
    } finally {
      setChecking(null)
    }
  }

  const connect = () => {
    try {
      void pick(normalizeServer(address))
    } catch (e) {
      setError((e as Error).message)
    }
  }

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: t.bg }}>
      <ScrollView contentContainerStyle={s.wrap} keyboardShouldPersistTaps="handled">
        <Text style={[s.section, { color: t.muted }]}>SERVERS</Text>
        <View style={[s.group, { backgroundColor: t.card }]}>
          {recentServers.map((choice, i) => (
            <Pressable
              key={choice.origin}
              testID={`server-${choice.cloud ? 'cloud' : choice.label}`}
              onPress={() => pick(choice.origin)}
              style={({ pressed }) => [s.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.line }, pressed && { opacity: 0.6 }]}
            >
              <View style={{ flex: 1 }}>
                <Text style={[s.rowTitle, { color: t.text }]}>{choice.label}</Text>
                <Text style={[s.rowSub, { color: t.muted }]}>{choice.cloud ? 'app.slatebox.com' : 'Your team’s server'}</Text>
              </View>
              {checking === choice.origin ? <ActivityIndicator /> : choice.origin === server.origin ? <Text style={[s.check, { color: t.accent }]}>✓</Text> : null}
            </Pressable>
          ))}
        </View>

        <Text style={[s.section, { color: t.muted }]}>YOUR TEAM’S OWN SERVER</Text>
        <View style={[s.group, { backgroundColor: t.card }]}>
          <TextInput
            testID="server-address"
            value={address}
            onChangeText={setAddress}
            onSubmitEditing={connect}
            placeholder="boards.yourcompany.com"
            placeholderTextColor={t.muted}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            returnKeyType="go"
            textContentType="URL"
            style={[s.input, { color: t.text }]}
          />
        </View>
        <Pressable testID="server-connect" onPress={connect} style={({ pressed }) => [s.connect, { backgroundColor: t.accent, opacity: pressed ? 0.7 : 1 }]}>
          <Text style={[s.connectText, { color: t.accentText }]}>Connect</Text>
        </Pressable>
        {error ? <Text style={[s.error, { color: t.danger }]}>{error}</Text> : null}
        {changed ? (
          <Pressable
            testID="server-forget"
            onPress={() => void forgetServer(changed).then(() => pick(changed))}
            style={({ pressed }) => [s.forget, { borderColor: t.danger, opacity: pressed ? 0.7 : 1 }]}
          >
            <Text style={[s.forgetText, { color: t.danger }]}>My admin confirmed the move: forget it on this phone</Text>
          </Pressable>
        ) : null}
        <Text style={[s.fine, { color: t.muted }]}>Self-hosted Slatebox works the same way: you sign in on your server’s own page, and the app reads only.</Text>
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

const s = StyleSheet.create({
  wrap: { padding: 16, gap: 8, paddingBottom: 40 },
  section: { fontSize: 13, marginTop: 12, marginLeft: 16 },
  group: { borderRadius: 12, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, minHeight: 56 },
  rowTitle: { fontSize: 17 },
  rowSub: { fontSize: 13, marginTop: 2 },
  check: { fontSize: 20, fontWeight: '700' },
  input: { fontSize: 17, paddingHorizontal: 16, height: 50 },
  connect: { marginTop: 8, height: 50, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  connectText: { fontSize: 17, fontWeight: '700' },
  error: { fontSize: 15, marginTop: 4, marginHorizontal: 4 },
  forget: { marginTop: 4, minHeight: 48, borderRadius: 12, borderWidth: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  forgetText: { fontSize: 15, fontWeight: '600', textAlign: 'center' },
  fine: { fontSize: 13, marginTop: 8, marginHorizontal: 4 },
})
