// Who you are signed in as, where; sign out (ends the connection on the server and removes this
// account's offline copies from the phone); switch server.
import { router } from 'expo-router'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSession } from '@/ui/session'
import { useTheme } from '@/ui/theme'

export default function AccountSheet() {
  const { session, server, signOut } = useSession()
  const t = useTheme()
  const account = session?.account

  return (
    <ScrollView style={{ backgroundColor: t.bg }} contentContainerStyle={s.wrap}>
      <View style={[s.group, { backgroundColor: t.card }]}>
        <Row label="Name" value={account?.name || '—'} t={t} />
        <Row label="Email" value={account?.email || '—'} t={t} border />
        <Row label="Server" value={server.label} t={t} border />
      </View>
      <Pressable
        testID="switch-server"
        onPress={() => {
          router.back()
          router.push('/server')
        }}
        style={({ pressed }) => [s.button, { backgroundColor: t.card, opacity: pressed ? 0.6 : 1 }]}
      >
        <Text style={{ color: t.accent, fontSize: 17 }}>Switch server</Text>
      </Pressable>
      <Pressable
        testID="sign-out"
        onPress={async () => {
          await signOut()
          router.dismissTo('/welcome')
        }}
        style={({ pressed }) => [s.button, { backgroundColor: t.card, opacity: pressed ? 0.6 : 1 }]}
      >
        <Text style={{ color: t.danger, fontSize: 17 }}>Sign out</Text>
      </Pressable>
      <Text style={[s.fine, { color: t.muted }]}>Signing out removes the slates saved on this phone for this account. Besides adding your photos, the app can’t change, share or delete a slate.</Text>
    </ScrollView>
  )
}

function Row({ label, value, t, border }: { label: string; value: string; t: ReturnType<typeof useTheme>; border?: boolean }) {
  return (
    <View style={[s.row, border && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.line }]}>
      <Text style={{ color: t.muted, fontSize: 16 }}>{label}</Text>
      <Text style={{ color: t.text, fontSize: 16, flexShrink: 1, textAlign: 'right' }} numberOfLines={1}>
        {value}
      </Text>
    </View>
  )
}

const s = StyleSheet.create({
  wrap: { padding: 16, gap: 12 },
  group: { borderRadius: 12, overflow: 'hidden' },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 16, paddingHorizontal: 16, paddingVertical: 14 },
  button: { borderRadius: 12, height: 50, alignItems: 'center', justifyContent: 'center' },
  fine: { fontSize: 13, marginHorizontal: 4 },
})
