// A slate link: <scheme>://open?server=…&slate=…[&present=1], and the web links routed here
// (canvas/[shareId], present/[shareId]). A link to another server offers to switch to it.
// <scheme>://open?server=…&join=CODE is a room's join link: it goes to j/[code] (Join by phone needs no sign-in).
import { Redirect, router, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import identity from '../../identity'
import { parseJoinLink } from '@/lib/join'
import { parseSlateLink } from '@/lib/links'
import { useSession } from '@/ui/session'
import { useTheme } from '@/ui/theme'

export default function OpenLink() {
  const params = useLocalSearchParams<{ server?: string; slate?: string; present?: string; join?: string }>()
  const { server, chooseServer, session } = useSession()
  const t = useTheme()
  const [error, setError] = useState<string | null>(null)
  if (params.join) {
    const join = parseJoinLink(`${identity.scheme}://open?server=${encodeURIComponent(params.server ?? server.origin)}&join=${encodeURIComponent(params.join)}`, identity.scheme)
    return join ? <Redirect href={{ pathname: '/j/[code]', params: { code: join.code, server: join.origin } }} /> : <Redirect href="/join" />
  }
  const link = parseSlateLink(
    `${identity.scheme}://open?server=${encodeURIComponent(params.server ?? server.origin)}&slate=${encodeURIComponent(params.slate ?? '')}&present=${params.present ?? ''}`,
    identity.scheme
  )
  if (!link) return <Redirect href="/" />
  const target = { pathname: '/slate/[shareId]' as const, params: { shareId: link.shareId, present: link.present ? '1' : '' } }
  if (link.origin === server.origin) return session ? <Redirect href={target} /> : <Redirect href="/welcome" />
  const host = new URL(link.origin).host
  return (
    <View style={[s.wrap, { backgroundColor: t.bg }]}>
      <Text style={[s.title, { color: t.text }]}>This slate is on {host}</Text>
      <Text style={{ color: t.muted, fontSize: 16, textAlign: 'center' }}>You’re using {server.label}. Switch to {host} to open it? You may need to sign in there.</Text>
      <Pressable
        testID="switch-and-open"
        onPress={async () => {
          try {
            await chooseServer(link.origin)
            router.replace(target)
          } catch (e) {
            setError((e as Error).message)
          }
        }}
        style={[s.button, { backgroundColor: t.accent }]}
      >
        <Text style={{ color: t.accentText, fontSize: 17, fontWeight: '700' }}>Switch to {host}</Text>
      </Pressable>
      <Pressable onPress={() => router.replace('/')}>
        <Text style={{ color: t.accent, fontSize: 17 }}>Not now</Text>
      </Pressable>
      {error ? <Text style={{ color: t.danger }}>{error}</Text> : null}
    </View>
  )
}

const s = StyleSheet.create({
  wrap: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 32 },
  title: { fontSize: 22, fontWeight: '700', textAlign: 'center' },
  button: { height: 50, borderRadius: 12, paddingHorizontal: 24, alignItems: 'center', justifyContent: 'center' },
})
