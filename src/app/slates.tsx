// My slates: a native list with search, Mine/Team, pull to refresh and a long-press share. When the
// server can't be reached, the last list and the slates kept offline still show.
import { router, Stack, useFocusEffect } from 'expo-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Pressable, RefreshControl, SectionList, Share, StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import { OfflineError, SignedOutError, type SlateSummary } from '@/lib/api'
import { AccessBlockedError, InstallChangedError, PhonesOffError } from '@/lib/install'
import { relativeTime, sectionsByAge } from '@/lib/format'
import { shareUrl } from '@/lib/links'
import { cache, useSession } from '@/ui/session'
import { useTheme } from '@/ui/theme'

type Scope = 'mine' | 'team'

// The list's widest column: on a tablet the rows sit in the middle instead of stretching edge to edge.
const LIST_WIDTH = 720

export default function Slates() {
  const { api, ns, session, server, signOut, blocked, recheck } = useSession()
  const t = useTheme()
  const { width } = useWindowDimensions()
  const gutter = Math.max(16, (width - LIST_WIDTH) / 2)
  const [scope, setScope] = useState<Scope>('mine')
  const [query, setQuery] = useState('')
  const [slates, setSlates] = useState<SlateSummary[] | null>(null)
  const [offline, setOffline] = useState<number | null>(null)
  const [kept, setKept] = useState<Set<string>>(new Set())
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const seq = useRef(0)

  const load = useCallback(
    async (quiet = false) => {
      if (!api || !ns) return
      const mine = ++seq.current
      if (!quiet) setRefreshing(true)
      try {
        const list = await api.listSlates({ scope, q: query })
        if (mine !== seq.current) return
        setSlates(list)
        setOffline(null)
        setError(null)
        if (scope === 'mine' && !query.trim()) void cache.saveList(ns, list)
      } catch (e) {
        if (mine !== seq.current) return
        // Phones off, a sign-in page in front, or another install: the session's notice says which.
        if (e instanceof PhonesOffError || e instanceof AccessBlockedError || e instanceof InstallChangedError) return
        if (e instanceof SignedOutError) {
          await signOut()
          router.replace('/welcome')
          return
        }
        if (e instanceof OfflineError) {
          const saved = await cache.getList(ns)
          setOffline(saved?.savedAt ?? 0)
          if (saved) setSlates(saved.slates)
          else setSlates((s) => s ?? [])
        } else setError((e as Error).message)
      } finally {
        if (mine === seq.current) setRefreshing(false)
      }
    },
    [api, ns, scope, query, signOut]
  )

  useEffect(() => {
    if (!session) router.replace('/welcome')
  }, [session])

  useEffect(() => {
    const id = setTimeout(() => void load(slates !== null), query ? 250 : 0)
    return () => clearTimeout(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, query, api])

  useFocusEffect(
    useCallback(() => {
      if (ns) void cache.recent(ns).then((r) => setKept(new Set(r.map((s) => s.shareId))))
    }, [ns])
  )

  const visible = useMemo(() => {
    const list = slates ?? []
    // Offline, the saved list is filtered here; online the server searched it.
    if (offline === null || !query.trim()) return list
    const q = query.trim().toLowerCase()
    return list.filter((s) => s.name.toLowerCase().includes(q))
  }, [slates, offline, query])
  const sections = useMemo(() => sectionsByAge(visible), [visible])

  const share = (slate: SlateSummary) => {
    if (!session) return
    const url = shareUrl(session.origin, slate.shareId)
    void Share.share({ url, message: `${slate.name}\n${url}`, title: slate.name })
  }

  const initials = (session?.account.name || session?.account.email || '?').trim().slice(0, 1).toUpperCase()

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <Stack.Screen
        options={{
          headerSearchBarOptions: {
            placeholder: 'Search slates',
            onChangeText: (e: any) => setQuery(e.nativeEvent.text),
            onCancelButtonPress: () => setQuery(''),
            hideWhenScrolling: false,
          },
          headerLeft: () => (
            <Pressable testID="join" accessibilityRole="button" onPress={() => router.push('/join')} hitSlop={10}>
              <Text style={{ color: t.accent, fontSize: 17 }}>Join</Text>
            </Pressable>
          ),
          headerRight: () => (
            <Pressable testID="account" accessibilityLabel="Account" onPress={() => router.push('/account')} hitSlop={10} style={[s.avatar, { backgroundColor: t.accent }]}>
              <Text style={[s.avatarText, { color: t.accentText }]}>{initials}</Text>
            </Pressable>
          ),
        }}
      />
      <SectionList
        testID="slate-list"
        contentInsetAdjustmentBehavior="automatic"
        sections={sections}
        keyExtractor={(item) => item.shareId}
        stickySectionHeadersEnabled={false}
        refreshControl={<RefreshControl refreshing={refreshing && slates !== null} onRefresh={() => load()} />}
        ListHeaderComponent={
          <View style={{ gap: 10, paddingTop: 4 }}>
            <View style={[s.segment, { backgroundColor: t.line }]}>
              {(['mine', 'team'] as Scope[]).map((value) => (
                <Pressable key={value} testID={`scope-${value}`} onPress={() => setScope(value)} style={[s.segmentItem, scope === value && { backgroundColor: t.card }]}>
                  <Text style={[s.segmentText, { color: t.text, fontWeight: scope === value ? '600' : '400' }]}>{value === 'mine' ? 'Mine' : 'Team'}</Text>
                </Pressable>
              ))}
            </View>
            {offline !== null ? (
              <View testID="offline-banner" style={[s.banner, { backgroundColor: t.banner }]}>
                <Text style={{ color: t.text, fontSize: 14 }}>
                  {server.cloud ? 'You’re offline.' : `You’re offline, or ${server.label} can’t be reached right now.`} {offline ? `This list is from ${relativeTime(offline).toLowerCase()}.` : 'Nothing was saved yet.'} Slates marked “Offline” open anyway.
                </Text>
              </View>
            ) : null}
            {blocked ? (
              <View testID={`blocked-${blocked.kind}`} style={[s.banner, { backgroundColor: t.banner, gap: 10 }]}>
                <Text style={{ color: t.text, fontSize: 15 }}>{blocked.message}</Text>
                <View style={{ flexDirection: 'row', gap: 16 }}>
                  {blocked.kind !== 'changed' ? (
                    <Pressable testID="blocked-retry" onPress={() => void recheck().then(() => load())} hitSlop={8}>
                      <Text style={{ color: t.accent, fontSize: 15, fontWeight: '600' }}>Try again</Text>
                    </Pressable>
                  ) : null}
                  <Pressable
                    testID="blocked-sign-out"
                    onPress={() => void signOut().then(() => router.replace('/welcome'))}
                    hitSlop={8}
                  >
                    <Text style={{ color: t.danger, fontSize: 15, fontWeight: '600' }}>{blocked.kind === 'changed' ? 'Sign out on this phone' : 'Sign out'}</Text>
                  </Pressable>
                </View>
              </View>
            ) : null}
            {error ? <Text style={{ color: t.danger, paddingHorizontal: 4 }}>{error}</Text> : null}
          </View>
        }
        renderSectionHeader={({ section }) => <Text style={[s.sectionTitle, { color: t.muted }]}>{section.title.toUpperCase()}</Text>}
        renderItem={({ item, index, section }) => (
          <Pressable
            testID={`slate-${item.shareId}`}
            onPress={() => router.push({ pathname: '/slate/[shareId]', params: { shareId: item.shareId, name: item.name } })}
            onLongPress={() => share(item)}
            style={({ pressed }) => [
              s.row,
              { backgroundColor: pressed ? t.line : t.card },
              index === 0 && s.first,
              index === section.data.length - 1 && s.last,
              index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.line },
            ]}
          >
            <View style={[s.thumb, { backgroundColor: t.ink }]}>
              <Text style={{ color: t.brand, fontWeight: '800', fontSize: 16 }}>{(item.name || '?').slice(0, 1).toUpperCase()}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[s.name, { color: t.text }]} numberOfLines={1}>
                {item.name || 'Untitled slate'}
              </Text>
              <Text style={[s.meta, { color: t.muted }]} numberOfLines={1}>
                {[relativeTime(item.updated), item.owner === 'team' ? 'Team' : null, item.visibility === 'private' ? null : item.visibility === 'public' ? 'Public' : 'Link'].filter(Boolean).join(' · ')}
              </Text>
            </View>
            {kept.has(item.shareId) ? (
              <View style={[s.pill, { borderColor: t.muted }]}>
                <Text style={{ color: t.muted, fontSize: 11 }}>Offline</Text>
              </View>
            ) : null}
            <Text style={{ color: t.muted, fontSize: 20 }}>›</Text>
          </Pressable>
        )}
        ListEmptyComponent={
          slates === null ? (
            <ActivityIndicator style={{ marginTop: 40 }} />
          ) : (
            <View style={{ alignItems: 'center', marginTop: 48, gap: 8, paddingHorizontal: 24 }}>
              <Text style={{ color: t.text, fontSize: 17, fontWeight: '600' }}>{query ? 'No slates match' : 'No slates yet'}</Text>
              <Text style={{ color: t.muted, textAlign: 'center' }}>
                {query ? 'Try another word.' : `Slates you make on ${server.cloud ? 'slatebox.com' : server.label} show here.`}
              </Text>
            </View>
          )
        }
        contentContainerStyle={{ paddingHorizontal: gutter, paddingBottom: 40 }}
      />
    </View>
  )
}

const s = StyleSheet.create({
  avatar: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontWeight: '700', fontSize: 15 },
  segment: { flexDirection: 'row', borderRadius: 9, padding: 2 },
  segmentItem: { flex: 1, alignItems: 'center', paddingVertical: 6, borderRadius: 7 },
  segmentText: { fontSize: 14 },
  banner: { borderRadius: 10, padding: 12 },
  sectionTitle: { fontSize: 13, marginTop: 18, marginBottom: 6, marginLeft: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 12, minHeight: 64 },
  first: { borderTopLeftRadius: 12, borderTopRightRadius: 12 },
  last: { borderBottomLeftRadius: 12, borderBottomRightRadius: 12 },
  thumb: { width: 40, height: 40, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  name: { fontSize: 17 },
  meta: { fontSize: 13, marginTop: 2 },
  pill: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 8, paddingHorizontal: 6, paddingVertical: 2 },
})
