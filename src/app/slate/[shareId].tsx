// One slate, read-only. The saved copy shows at once when there is one; the server's copy replaces
// it when it arrives, and is kept for offline viewing. While it is open it stays live: an edit on
// the web redraws it in place (src/lib/live.ts). Native toolbar: fit, present, step through, share.
import { router, Stack, useLocalSearchParams } from 'expo-router'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, AppState, Pressable, Share, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import SlateCanvas, { type CanvasCommand, type CanvasStep } from '@/components/SlateCanvas'
import { OfflineError, SignedOutError } from '@/lib/api'
import { withDeck, type Deck } from '@/lib/deck'
import { createLiveWatcher, type LiveMode } from '@/lib/live'
import { relativeTime } from '@/lib/format'
import { shareUrl } from '@/lib/links'
import { canvasMailbox } from '@/ui/mailbox'
import { cache, useSession } from '@/ui/session'
import { useTheme } from '@/ui/theme'

type Shown = { name: string; document: any; deck: Deck | null; savedAt: number | null; revision: number | null }

export default function SlateScreen() {
  const { shareId, name: listedName, present } = useLocalSearchParams<{ shareId: string; name?: string; present?: string }>()
  const { api, ns, session, signOut } = useSession()
  const t = useTheme()
  const insets = useSafeAreaInsets()
  const [shown, setShown] = useState<Shown | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [ready, setReady] = useState<{ notes: number; steps: number } | null>(null)
  const [step, setStep] = useState<CanvasStep>({ presenting: false, step: 0, total: 0 })
  const [command, setCommand] = useState<CanvasCommand>({ n: 0, op: 'fit' })
  const commandN = useRef(0)
  const send = (op: CanvasCommand['op']) => {
    const next = { n: ++commandN.current, op }
    if (shareId) canvasMailbox.command(shareId, next)
    setCommand(next)
  }
  const [live, setLive] = useState<LiveMode>('stopped')
  // A newer copy that came while presenting: drawn when the presenter is done, so a step doesn't jump.
  const [held, setHeld] = useState<Shown | null>(null)
  const presenting = useRef(false)
  presenting.current = step.presenting
  const watcher = useRef<ReturnType<typeof createLiveWatcher> | null>(null)
  // The slate's deck, or none: a deck that can't be read never keeps the slate from showing.
  const deckOf = (id: string): Promise<Deck | null> => (api ? api.presentation(id).catch(() => null) : Promise.resolve(null))

  useEffect(() => {
    if (!api || !ns || !shareId) return
    let gone = false
    ;(async () => {
      const saved = await cache.getSlate(ns, shareId)
      if (saved && !gone) setShown({ name: saved.name, document: saved.document, deck: saved.deck ?? null, savedAt: saved.savedAt, revision: saved.revision })
      try {
        // The deck alongside the slate: Present plays it. Without one (or if it can't be read), Present
        // steps through the notes.
        const [slate, deck] = await Promise.all([api.getSlate(shareId), deckOf(shareId)])
        if (gone) return
        watcher.current?.shown(slate.revision)
        // Redraw only when the server's copy (or its deck) differs from the one on screen.
        const sameDeck = JSON.stringify(deck) === JSON.stringify(saved?.deck ?? null)
        if (!saved || saved.revision === null || slate.revision !== saved.revision || !sameDeck)
          setShown({ name: slate.name, document: slate.document, deck, savedAt: null, revision: slate.revision })
        else setShown((s) => (s ? { ...s, savedAt: null } : s))
        await cache.saveSlate(ns, { shareId, name: slate.name, revision: slate.revision, document: slate.document, deck })
      } catch (e) {
        if (gone) return
        if (e instanceof SignedOutError) {
          await signOut()
          router.replace('/welcome')
        } else if (e instanceof OfflineError) {
          if (!saved) setProblem('You’re offline, and this slate wasn’t saved on this phone yet.')
        } else setProblem((e as Error).message)
      }
    })()
    return () => {
      gone = true
    }
  }, [api, ns, shareId, signOut])

  // Live: watch the slate's room while it is open and the app is in front.
  useEffect(() => {
    if (!api || !ns || !shareId || !session) return
    let gone = false
    const w = createLiveWatcher({
      origin: session.origin,
      seat: () => api.live(shareId),
      revision: () => api.revision(shareId),
      connect: (url) => new WebSocket(url) as any,
      onMode: (m) => !gone && setLive(m),
      onChange: async () => {
        try {
          // A restyle on the web changes the deck with the slate: read both again.
          const [slate, deck] = await Promise.all([api.getSlate(shareId), deckOf(shareId)])
          if (gone) return
          w.shown(slate.revision)
          const next: Shown = { name: slate.name, document: slate.document, deck, savedAt: null, revision: slate.revision }
          if (presenting.current) setHeld(next)
          else setShown(next)
          await cache.saveSlate(ns, { shareId, name: slate.name, revision: slate.revision, document: slate.document, deck })
        } catch {
          /* the next edit, or the next poll, tries again */
        }
      },
    })
    watcher.current = w
    w.start()
    const sub = AppState.addEventListener('change', (state) => (state === 'active' ? w.start() : w.stop()))
    return () => {
      gone = true
      sub.remove()
      w.stop()
      watcher.current = null
    }
  }, [api, ns, shareId, session])

  // Done presenting: draw the copy that came meanwhile.
  useEffect(() => {
    if (!step.presenting && held) {
      setShown(held)
      setHeld(null)
    }
  }, [step.presenting, held])

  // The deck rides with the document, so it reaches the canvas the same way (prop or mailbox).
  const documentJson = useMemo(() => (shown ? JSON.stringify(withDeck(shown.document, shown.deck)) : ''), [shown?.document, shown?.deck])
  // The canvas reads newer copies from the mailbox too (props don't reach it on Android).
  useEffect(() => {
    if (shareId && documentJson) canvasMailbox.document(shareId, documentJson)
  }, [shareId, documentJson])
  useEffect(
    () => () => {
      if (shareId) canvasMailbox.clear(shareId)
    },
    [shareId]
  )

  const share = () => {
    if (!session || !shareId) return
    const url = shareUrl(session.origin, shareId, step.presenting)
    const title = shown?.name ?? listedName ?? 'Slate'
    void Share.share({ url, message: `${title}\n${url}`, title })
  }

  const title = shown?.name ?? listedName ?? ''

  return (
    <View style={{ flex: 1, backgroundColor: shown?.document?.options?.containerStyle?.backgroundColor ?? t.bg }}>
      <Stack.Screen
        options={{
          title,
          headerRight: () => (
            <Pressable testID="share" accessibilityLabel="Share" onPress={share} hitSlop={10}>
              <Text style={{ color: t.accent, fontSize: 17 }}>Share</Text>
            </Pressable>
          ),
        }}
      />
      {documentJson ? (
        <SlateCanvas
          slateKey={shareId ?? ''}
          documentJson={documentJson}
          command={command}
          startPresenting={present === '1'}
          dom={{ style: { flex: 1 }, scrollEnabled: false, bounces: false, matchContents: false, unstable_useExpoModulesBridge: true } as any}
          onReady={async (info) => setReady(info)}
          onStep={async (s) => setStep(s)}
          onFailure={async (message) => setProblem(`This slate couldn’t be drawn. ${message}`)}
        />
      ) : null}

      {!ready && !problem ? (
        <View style={s.center} pointerEvents="none">
          <ActivityIndicator />
        </View>
      ) : null}
      {problem ? (
        <View style={[s.center, { padding: 32 }]}>
          <Text testID="slate-problem" style={{ color: t.text, fontSize: 16, textAlign: 'center' }}>
            {problem}
          </Text>
        </View>
      ) : null}

      {shown?.savedAt ? (
        <View style={[s.saved, { top: 8, backgroundColor: t.banner }]} pointerEvents="none">
          <Text style={{ color: t.text, fontSize: 13 }}>Saved copy from {relativeTime(shown.savedAt).toLowerCase()}</Text>
        </View>
      ) : null}

      {held ? (
        <View testID="held-update" style={[s.saved, { top: 8, backgroundColor: t.banner }]} pointerEvents="none">
          <Text style={{ color: t.text, fontSize: 13 }}>Updated on the web. It shows when you’re done presenting.</Text>
        </View>
      ) : null}

      {ready ? (
        <View style={[s.toolbar, { paddingBottom: Math.max(insets.bottom, 10), backgroundColor: t.card, borderTopColor: t.line }]}>
          {step.presenting ? (
            <>
              <ToolButton id="prev" label="‹ Back" onPress={() => send('prev')} color={t.accent} />
              <Text testID="step" style={{ color: t.text, fontVariant: ['tabular-nums'] }}>
                {step.total ? `${step.step + 1} of ${step.total}` : ''}
              </Text>
              <ToolButton id="next" label="Next ›" onPress={() => send('next')} color={t.accent} />
              <ToolButton id="stop" label="Done" onPress={() => send('stop')} color={t.text} />
            </>
          ) : (
            <>
              <ToolButton id="fit" label="Fit" onPress={() => send('fit')} color={t.accent} />
              <Text testID="slate-status" style={{ color: t.muted, fontSize: 13 }}>
                {ready.notes} note{ready.notes === 1 ? '' : 's'} · read only{live === 'live' ? ' · live' : ''}
              </Text>
              <ToolButton id="present" label="Present" onPress={() => send('present')} color={ready.steps > 0 ? t.accent : t.muted} disabled={ready.steps === 0} />
            </>
          )}
        </View>
      ) : null}
    </View>
  )
}

function ToolButton({ id, label, onPress, color, disabled }: { id: string; label: string; onPress: () => void; color: string; disabled?: boolean }) {
  return (
    <Pressable testID={`tool-${id}`} onPress={onPress} disabled={disabled} hitSlop={8} style={({ pressed }) => ({ opacity: pressed ? 0.5 : 1, paddingHorizontal: 6, paddingVertical: 6 })}>
      <Text style={{ color, fontSize: 17, fontWeight: '600' }}>{label}</Text>
    </Pressable>
  )
}

const s = StyleSheet.create({
  center: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  saved: { position: 'absolute', alignSelf: 'center', borderRadius: 14, paddingHorizontal: 12, paddingVertical: 6 },
  toolbar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth },
})
