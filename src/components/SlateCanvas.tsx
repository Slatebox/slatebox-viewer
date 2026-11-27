'use dom'
// The slate itself: the shipped SlateboxJS engine, read-only, in an Expo DOM component (a web view
// on the phone). This is the only part of the app that reuses the web's code; everything around it
// is native. Pan and pinch are the engine's own touch handling.
import { useEffect, useRef, useState } from 'react'
import { Slatebox } from 'slateboxjs'
import 'slateboxjs/style.css'
import { middleOf, takeExpression, type CanvasPoint, type Mail, type MailCommand } from '../lib/mailbox'
import { presentationSteps, readOnlyDocument, viewerSlateOptions } from '../lib/readonly'
import { createDeckPlayer, splitDeck, type Box, type DeckPlayer } from '../lib/deck'

export type CanvasCommand = MailCommand
export type CanvasStep = { presenting: boolean; step: number; total: number }
export type { CanvasPoint }

export default function SlateCanvas({
  slateKey,
  documentJson,
  command,
  startPresenting,
  onReady,
  onStep,
  onWhere,
  onFailure,
}: {
  /** Which slate this is: the engine starts again only when it changes. */
  slateKey: string
  documentJson: string
  command: CanvasCommand
  startPresenting?: boolean
  onReady: (info: { notes: number; steps: number }) => Promise<void>
  onStep: (step: CanvasStep) => Promise<void>
  /** The answer to a 'where' command: the middle of the screen in canvas units, or null. */
  onWhere?: (point: CanvasPoint | null) => Promise<void>
  onFailure: (message: string) => Promise<void>
  dom?: import('expo/dom').DOMProps
}) {
  const host = useRef<HTMLDivElement>(null)
  const slateRef = useRef<any>(null)
  const drawn = useRef<string>('')
  const [failed, setFailed] = useState(false)
  // The slate's presentation deck, when the server gave one: Present plays it (the web's steps and
  // camera); without one Present steps through the notes (the engine's own presentation).
  const deck = useRef<DeckPlayer | null>(null)

  // A copy as it arrives (the document, with its deck alongside): what the engine draws, and the deck.
  function prepare(json: string) {
    const { document, deck: plan } = splitDeck(JSON.parse(json))
    const doc = readOnlyDocument(document)
    return { doc, plan }
  }
  function playDeckOf(slate: any, plan: ReturnType<typeof prepare>['plan'], doc: any) {
    deck.current?.stop()
    deck.current = plan ? createDeckPlayer(plan, doc, deckView(slate)) : null
  }
  const stepsOf = (slate: any) => deck.current?.total() ?? presentationSteps(slate)

  // The newest copy of the slate, from the prop or the mailbox.
  const latest = useRef(documentJson)
  const lastProp = useRef(documentJson)
  if (lastProp.current !== documentJson) {
    lastProp.current = documentJson
    latest.current = documentJson
  }

  // A newer copy of a slate already on screen (a live update): redraw it in place, keeping where
  // the person has panned and zoomed to. One redraw at a time; the newest copy wins.
  const redrawing = useRef(false)
  async function redraw() {
    const slate = slateRef.current
    if (!slate || redrawing.current) return
    redrawing.current = true
    try {
      while (slateRef.current === slate && latest.current && drawn.current !== latest.current) {
        const json = latest.current
        drawn.current = json
        const { doc, plan } = prepare(json)
        await slate.loadJSON(JSON.stringify(doc), false, true)
        playDeckOf(slate, plan, doc)
        void onReady({ notes: doc.nodes.length, steps: stepsOf(slate) })
      }
    } catch (e: any) {
      void onFailure(String(e?.message || e))
    } finally {
      redrawing.current = false
    }
  }

  useEffect(() => {
    void redraw()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documentJson])

  useEffect(() => {
    let gone = false
    ;(async () => {
      try {
        const json = latest.current
        const { doc, plan } = prepare(json)
        const slate: any = await new (Slatebox as any).slate(viewerSlateOptions(doc, host.current), {}).init()
        if (gone) return slate.destroy?.()
        await slate.loadJSON(JSON.stringify(doc))
        if (gone) return slate.destroy?.()
        drawn.current = json
        slateRef.current = slate
        playDeckOf(slate, plan, doc)
        const steps = stepsOf(slate)
        slate.controller.scaleToFitAndCenter(() => {
          requestAnimationFrame(() => {
            void onReady({ notes: doc.nodes.length, steps })
            if (startPresenting && steps > 0) {
              if (deck.current) deck.current.start(600)
              else slate.presentation.start(600)
              report(slate, true)
            }
            // A newer copy arrived while the engine started.
            void redraw()
          })
        }, 0)
      } catch (e: any) {
        setFailed(true)
        void onFailure(String(e?.message || e))
      }
    })()
    return () => {
      gone = true
      deck.current?.stop()
      deck.current = null
      slateRef.current?.destroy?.()
      slateRef.current = null
      drawn.current = ''
    }
    // The engine starts once per slate; later copies of it are drawn in place (redraw).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slateKey])

  function report(slate: any, presenting: boolean) {
    setTimeout(() => {
      const d = deck.current
      if (d) return void onStep({ presenting, step: Math.max(0, d.current()), total: d.total() })
      const p = slate.presentation
      void onStep({ presenting, step: p?.getCurrentStep?.() ?? 0, total: p?.getTotalSteps?.() ?? 0 })
    }, 650)
  }

  // Each command once, whether it came as a prop or through the mailbox.
  const lastCommand = useRef(0)
  function run(c: CanvasCommand | null | undefined) {
    const slate = slateRef.current
    if (!slate || !c?.n || c.n <= lastCommand.current) return
    lastCommand.current = c.n
    // The deck when there is one, else the engine's step-through of the notes.
    const p = deck.current ?? slate.presentation
    switch (c.op) {
      case 'fit':
        slate.controller.scaleToFitAndCenter(undefined, 300)
        return
      case 'present':
        p?.start?.(600)
        return report(slate, true)
      case 'next':
        p?.next?.(600)
        return report(slate, true)
      case 'prev':
        p?.previous?.(600)
        return report(slate, true)
      case 'stop':
        p?.stop?.()
        slate.controller.scaleToFitAndCenter(undefined, 300)
        return report(slate, false)
      case 'where': {
        let point: CanvasPoint | null = null
        try {
          point = middleOf(slate.canvas.viewbox())
        } catch {
          point = null
        }
        void onWhere?.(point)
        return
      }
    }
  }

  useEffect(() => {
    run(command)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [command?.n])

  // The mailbox (src/lib/mailbox.ts): what the screen sent after the first draw, read through the
  // Expo modules bridge, because new props don't reach the web view on Android.
  const lastDocument = useRef(0)
  useEffect(() => {
    const bridge = (globalThis as any).ExpoDomWebView
    if (typeof bridge?.eval !== 'function') return
    const timer = setInterval(() => {
      if (!slateRef.current) return
      let raw: unknown
      try {
        raw = bridge.eval(takeExpression(slateKey, lastCommand.current, lastDocument.current))
      } catch {
        return
      }
      if (typeof raw !== 'string' || !raw) return
      let mail: Mail
      try {
        mail = JSON.parse(raw)
      } catch {
        return
      }
      if (mail.document && mail.document.n > lastDocument.current) {
        lastDocument.current = mail.document.n
        latest.current = mail.document.json
        void redraw()
      }
      for (const c of mail.commands ?? []) run(c)
    }, 200)
    return () => clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slateKey])

  return (
    <div style={{ position: 'fixed', inset: 0, touchAction: 'none', overflow: 'hidden', WebkitUserSelect: 'none', userSelect: 'none' }}>
      <div ref={host} data-testid="slate-canvas" style={{ width: '100%', height: '100%', opacity: failed ? 0 : 1 }} />
    </div>
  )
}

// The canvas as the deck player sees it: its size, a camera that tweens the engine's viewbox, and
// notes shown or hidden (a worn style's cards and captions of other steps).
function deckView(slate: any) {
  let raf: number | null = null
  return {
    viewport() {
      const size = slate.panZoom?.getViewportSize?.()
      if (size?.w && size?.h) return { w: size.w, h: size.h }
      return { w: window.innerWidth, h: window.innerHeight }
    },
    moveTo(to: Box, duration: number) {
      const canvas = slate.canvas
      const set = (b: Box) => {
        try {
          canvas.viewbox(b.x, b.y, b.width, b.height)
        } catch {
          /* best effort, like the engine's own presentation */
        }
      }
      if (raf != null) cancelAnimationFrame(raf)
      raf = null
      let from: Box | null = null
      try {
        const vb = canvas.viewbox()
        from = { x: vb.x, y: vb.y, width: vb.width, height: vb.height }
      } catch {
        from = null
      }
      if (!from || !duration || duration <= 0) return set(to)
      const start = from
      const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2)
      let t0: number | null = null
      const tick = (now: number) => {
        if (t0 === null) t0 = now
        const e = ease(Math.min(1, (now - t0) / duration))
        set({
          x: start.x + (to.x - start.x) * e,
          y: start.y + (to.y - start.y) * e,
          width: start.width + (to.width - start.width) * e,
          height: start.height + (to.height - start.height) * e,
        })
        raf = e < 1 ? requestAnimationFrame(tick) : null
      }
      raf = requestAnimationFrame(tick)
    },
    hide(hidden: Set<string>) {
      for (const node of slate.nodes?.allNodes ?? []) {
        const el: any = node?.svgGroup?.node ?? document.querySelector(`g[data-node-id="${CSS.escape(String(node?.id))}"]`)
        if (!el?.style) continue
        el.style.transition = 'opacity .4s ease'
        el.style.opacity = hidden.has(String(node.id)) ? '0' : ''
      }
      // A line to or from a hidden note goes with it.
      document.querySelectorAll('[data-source-node-id]').forEach((line: any) => {
        const off = hidden.has(line.getAttribute('data-source-node-id')) || hidden.has(line.getAttribute('data-target-node-id'))
        line.style.opacity = off ? '0' : ''
      })
    },
  }
}
