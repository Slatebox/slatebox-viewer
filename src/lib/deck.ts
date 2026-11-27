// The slate's presentation deck, played the way the web's Present plays it: a camera over the slate
// as it is. Each step frames a box on the canvas (presentations.get gives it, in canvas units, with
// how much of the screen it fills), hides the style's cards and captions that belong to other steps,
// and names the notes it shows. A worn style's title cards and captions are real notes on the slate,
// so the player draws nothing of its own. Pure: the canvas's view is passed in.

export type Box = { x: number; y: number; width: number; height: number }

export type DeckStep = {
  layout: string
  kicker: string
  caption: string
  nodeIds: string[]
  /** What the camera frames, in canvas units; null: the step's notes (or the whole slate) as drawn. */
  box: Box | null
  fill: number
  hide: string[]
  duration: number
}

export type Deck = { presentationId: string; version: number; style: string | null; steps: DeckStep[] }

/** Where the deck rides along with the slate's document to the canvas (and the mailbox). */
export const DECK_KEY = 'viewerDeck'

const isBox = (b: any): b is Box =>
  !!b && [b.x, b.y, b.width, b.height].every((n) => typeof n === 'number' && Number.isFinite(n)) && b.width > 0 && b.height > 0

const strings = (v: any): string[] => (Array.isArray(v) ? v.filter((x) => x != null && x !== '').map(String) : [])

/**
 * The deck from presentations.get, or null when there is nothing to play: no steps, or a server that
 * names neither a step's notes nor its frame (an older one), where Present steps through the notes.
 */
export function deckFrom(raw: any): Deck | null {
  const steps: DeckStep[] = (Array.isArray(raw?.steps) ? raw.steps : [])
    .filter((s: any) => s && typeof s === 'object')
    .map((s: any) => ({
      layout: typeof s.layout === 'string' ? s.layout : 'group',
      kicker: typeof s.kicker === 'string' ? s.kicker : '',
      caption: typeof s.caption === 'string' ? s.caption : '',
      nodeIds: strings(s.nodeIds),
      box: isBox(s.box) ? { x: s.box.x, y: s.box.y, width: s.box.width, height: s.box.height } : null,
      fill: typeof s.fill === 'number' && s.fill > 0 && s.fill <= 1 ? s.fill : 0.86,
      hide: strings(s.hide),
      duration: typeof s.duration === 'number' && s.duration > 0 ? s.duration : 3200,
    }))
  if (!steps.length || !steps.some((s) => s.box || s.nodeIds.length)) return null
  return {
    presentationId: String(raw.presentationId ?? ''),
    version: typeof raw.version === 'number' ? raw.version : 1,
    style: typeof raw.style === 'string' ? raw.style : null,
    steps,
  }
}

/** The slate's document with its deck alongside (null: none). */
export function withDeck(doc: any, deck: Deck | null): any {
  if (!deck || !doc || typeof doc !== 'object') return doc
  return { ...doc, [DECK_KEY]: deck }
}

/** The document and the deck it carries, apart (the engine never sees the deck). */
export function splitDeck(parsed: any): { document: any; deck: Deck | null } {
  if (!parsed || typeof parsed !== 'object' || !(DECK_KEY in parsed)) return { document: parsed, deck: null }
  const { [DECK_KEY]: raw, ...document } = parsed
  return { document, deck: deckFrom(raw) }
}

const num = (v: any) => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v) || 0)

/** Each note's box on the canvas, by id (the stored xPos/yPos, or x/y). */
export function boxesOf(doc: any): Map<string, Box> {
  const out = new Map<string, Box>()
  for (const node of Array.isArray(doc?.nodes) ? doc.nodes : []) {
    const o = node?.options || {}
    if (o.id == null) continue
    out.set(String(o.id), { x: num(o.xPos ?? o.x), y: num(o.yPos ?? o.y), width: num(o.width), height: num(o.height) })
  }
  return out
}

export function union(boxes: Box[]): Box | null {
  if (!boxes.length) return null
  const x = Math.min(...boxes.map((b) => b.x))
  const y = Math.min(...boxes.map((b) => b.y))
  const right = Math.max(...boxes.map((b) => b.x + b.width))
  const bottom = Math.max(...boxes.map((b) => b.y + b.height))
  return { x, y, width: Math.max(1, right - x), height: Math.max(1, bottom - y) }
}

/** What step `index` frames: its box, else its notes as drawn, else the whole slate. */
export function frameOf(deck: Deck, index: number, doc: any): Box | null {
  const step = deck.steps[index]
  if (!step) return null
  if (step.box) return step.box
  const boxes = boxesOf(doc)
  const named = step.nodeIds.map((id) => boxes.get(id)).filter((b): b is Box => !!b)
  return union(named) ?? union([...boxes.values()])
}

/**
 * The canvas viewbox that shows `box` filling `fill` of a `viewport` (in screen pixels), centered,
 * never closer than `maxScale` screen pixels per canvas unit.
 */
export function viewboxFor(box: Box, fill: number, viewport: { w: number; h: number }, maxScale = 8): Box {
  const w = Math.max(1, viewport.w)
  const h = Math.max(1, viewport.h)
  const scale = Math.min(maxScale, (fill * w) / Math.max(1, box.width), (fill * h) / Math.max(1, box.height))
  const width = w / scale
  const height = h / scale
  return { x: box.x + box.width / 2 - width / 2, y: box.y + box.height / 2 - height / 2, width, height }
}

/** The notes hidden on step `index` (a style's cards and captions of other steps); none when not presenting. */
export function hiddenOn(deck: Deck, index: number): Set<string> {
  return new Set(deck.steps[index]?.hide ?? [])
}

export type DeckView = {
  /** The canvas's size on screen, in pixels. */
  viewport(): { w: number; h: number }
  /** Moves the camera to show `box` (a viewbox in canvas units) over `duration` ms. */
  moveTo(box: Box, duration: number): void
  /** Shows every note but `hidden`. */
  hide(hidden: Set<string>): void
}

/** Plays `deck` over the slate drawn from `doc`: start, next, previous, stop. */
export function createDeckPlayer(deck: Deck, doc: any, view: DeckView) {
  let current = -1
  const go = (index: number, duration: number) => {
    if (index < 0 || index >= deck.steps.length) return false
    current = index
    view.hide(hiddenOn(deck, index))
    const frame = frameOf(deck, index, doc)
    if (frame) view.moveTo(viewboxFor(frame, deck.steps[index].fill, view.viewport()), duration)
    return true
  }
  return {
    total: () => deck.steps.length,
    current: () => current,
    presenting: () => current >= 0,
    start: (duration = 600) => go(0, duration),
    next: (duration = 600) => go(current + 1, duration),
    previous: (duration = 600) => (current > 0 ? go(current - 1, duration) : false),
    stop() {
      current = -1
      view.hide(new Set())
    },
  }
}

export type DeckPlayer = ReturnType<typeof createDeckPlayer>
