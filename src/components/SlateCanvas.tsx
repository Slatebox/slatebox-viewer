'use dom'
// The slate itself: the shipped SlateboxJS engine, read-only, in an Expo DOM component (a web view
// on the phone). This is the only part of the app that reuses the web's code; everything around it
// is native. Pan and pinch are the engine's own touch handling.
import { useEffect, useRef, useState } from 'react'
import { Slatebox } from 'slateboxjs'
import 'slateboxjs/style.css'
import { readOnlyDocument, viewerSlateOptions } from '../lib/readonly'

export type CanvasCommand = { n: number; op: 'fit' | 'present' | 'next' | 'prev' | 'stop' }
export type CanvasStep = { presenting: boolean; step: number; total: number }

export default function SlateCanvas({
  documentJson,
  command,
  startPresenting,
  onReady,
  onStep,
  onFailure,
}: {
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
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let gone = false
    ;(async () => {
      try {
        const doc = readOnlyDocument(JSON.parse(documentJson))
        const slate: any = await new (Slatebox as any).slate(viewerSlateOptions(doc, host.current), {}).init()
        if (gone) return slate.destroy?.()
        slateRef.current = slate
        await slate.loadJSON(JSON.stringify(doc))
        const steps = slate.presentation?.getTotalSteps?.() ?? 0
        slate.controller.scaleToFitAndCenter(() => {
          requestAnimationFrame(() => {
            void onReady({ notes: doc.nodes.length, steps })
            if (startPresenting && steps > 0) {
              slate.presentation.start(600)
              report(slate, true)
            }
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
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documentJson])

  function report(slate: any, presenting: boolean) {
    setTimeout(() => {
      const p = slate.presentation
      void onStep({ presenting, step: p?.getCurrentStep?.() ?? 0, total: p?.getTotalSteps?.() ?? 0 })
    }, 650)
  }

  useEffect(() => {
    const slate = slateRef.current
    if (!slate || !command?.n) return
    const p = slate.presentation
    switch (command.op) {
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [command?.n])

  return (
    <div style={{ position: 'fixed', inset: 0, touchAction: 'none', overflow: 'hidden', WebkitUserSelect: 'none', userSelect: 'none' }}>
      <div ref={host} data-testid="slate-canvas" style={{ width: '100%', height: '100%', opacity: failed ? 0 : 1 }} />
    </div>
  )
}
