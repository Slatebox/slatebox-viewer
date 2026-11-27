'use dom'
// The slate itself: the shipped SlateboxJS engine, read-only, in an Expo DOM component (a web view
// on the phone). This is the only part of the app that reuses the web's code; everything around it
// is native. Pan and pinch are the engine's own touch handling.
import { useEffect, useRef, useState } from 'react'
import { Slatebox } from 'slateboxjs'
import 'slateboxjs/style.css'
import { takeExpression, type Mail, type MailCommand } from '../lib/mailbox'
import { presentationSteps, readOnlyDocument, viewerSlateOptions } from '../lib/readonly'

export type CanvasCommand = MailCommand
export type CanvasStep = { presenting: boolean; step: number; total: number }

export default function SlateCanvas({
  slateKey,
  documentJson,
  command,
  startPresenting,
  onReady,
  onStep,
  onFailure,
}: {
  /** Which slate this is: the engine starts again only when it changes. */
  slateKey: string
  documentJson: string
  command: CanvasCommand
  startPresenting?: boolean
  onReady: (info: { notes: number; steps: number }) => Promise<void>
  onStep: (step: CanvasStep) => Promise<void>
  onFailure: (message: string) => Promise<void>
  dom?: import('expo/dom').DOMProps
}) {
  const host = useRef<HTMLDivElement>(null)
  const slateRef = useRef<any>(null)
  const drawn = useRef<string>('')
  const [failed, setFailed] = useState(false)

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
        const doc = readOnlyDocument(JSON.parse(json))
        await slate.loadJSON(JSON.stringify(doc), false, true)
        void onReady({ notes: doc.nodes.length, steps: presentationSteps(slate) })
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
        const doc = readOnlyDocument(JSON.parse(json))
        const slate: any = await new (Slatebox as any).slate(viewerSlateOptions(doc, host.current), {}).init()
        if (gone) return slate.destroy?.()
        await slate.loadJSON(JSON.stringify(doc))
        if (gone) return slate.destroy?.()
        drawn.current = json
        slateRef.current = slate
        const steps = presentationSteps(slate)
        slate.controller.scaleToFitAndCenter(() => {
          requestAnimationFrame(() => {
            void onReady({ notes: doc.nodes.length, steps })
            if (startPresenting && steps > 0) {
              slate.presentation.start(600)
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
      slateRef.current?.destroy?.()
      slateRef.current = null
      drawn.current = ''
    }
    // The engine starts once per slate; later copies of it are drawn in place (redraw).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slateKey])

  function report(slate: any, presenting: boolean) {
    setTimeout(() => {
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
    const p = slate.presentation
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
