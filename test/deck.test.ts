import { describe, expect, it } from 'vitest'
import { createDeckPlayer, deckFrom, DECK_KEY, frameOf, splitDeck, viewboxFor, withDeck, type Box } from '../src/lib/deck'

const doc = {
  options: { name: 'Plan' },
  nodes: [
    { options: { id: 'a', xPos: 0, yPos: 0, width: 100, height: 50 } },
    { options: { id: 'b', xPos: 200, yPos: 100, width: 100, height: 50 } },
    { options: { id: 'card', xPos: 1000, yPos: 1000, width: 400, height: 200 } },
  ],
}

// What presentations.get answers (the app's web/app/server/actions/presentations.mjs).
const served = {
  presentationId: 'p1',
  version: 3,
  style: 'neon',
  steps: [
    { step: 0, layout: 'title', kicker: '', caption: 'Plan', notes: 0, nodeIds: [], box: { x: 1000, y: 1000, width: 400, height: 200 }, fill: 0.92, hide: [], duration: 4200 },
    { step: 1, layout: 'dive', kicker: 'First', caption: 'Start here', notes: 1, nodeIds: ['a'], box: null, fill: 0.86, hide: ['card'], duration: 3200 },
    { step: 2, layout: 'group', kicker: '', caption: 'Both', notes: 2, nodeIds: ['a', 'b'], box: null, fill: 0.5, hide: ['card'], duration: 3000 },
  ],
}

describe('deckFrom', () => {
  it('reads each step\'s notes and frame', () => {
    const deck = deckFrom(served)!
    expect(deck.presentationId).toBe('p1')
    expect(deck.steps).toHaveLength(3)
    expect(deck.steps[0].box).toEqual({ x: 1000, y: 1000, width: 400, height: 200 })
    expect(deck.steps[1]).toMatchObject({ nodeIds: ['a'], box: null, fill: 0.86, hide: ['card'], caption: 'Start here' })
  })
  it('is null for an older server that names neither notes nor frames, or no steps', () => {
    expect(deckFrom({ steps: [{ step: 0, layout: 'group', caption: 'x', notes: 2 }] })).toBeNull()
    expect(deckFrom({ steps: [] })).toBeNull()
    expect(deckFrom(null)).toBeNull()
  })
  it('drops a broken box and an out-of-range fill', () => {
    const deck = deckFrom({ steps: [{ nodeIds: ['a'], box: { x: 0, y: 0, width: 0, height: 10 }, fill: 4 }] })!
    expect(deck.steps[0].box).toBeNull()
    expect(deck.steps[0].fill).toBe(0.86)
  })
})

describe('the deck rides with the document', () => {
  it('goes in and comes out whole, and the engine never sees it', () => {
    const deck = deckFrom(served)!
    const carried = JSON.parse(JSON.stringify(withDeck(doc, deck)))
    expect(carried[DECK_KEY]).toBeTruthy()
    const { document, deck: back } = splitDeck(carried)
    expect(document).toEqual(doc)
    expect(back).toEqual(deck)
    expect(splitDeck(doc)).toEqual({ document: doc, deck: null })
    expect(withDeck(doc, null)).toBe(doc)
  })
})

describe('frames', () => {
  const deck = deckFrom(served)!
  it('a step frames its box, else its notes as drawn, else the whole slate', () => {
    expect(frameOf(deck, 0, doc)).toEqual({ x: 1000, y: 1000, width: 400, height: 200 })
    expect(frameOf(deck, 1, doc)).toEqual({ x: 0, y: 0, width: 100, height: 50 })
    expect(frameOf(deck, 2, doc)).toEqual({ x: 0, y: 0, width: 300, height: 150 })
    const gone = deckFrom({ steps: [{ nodeIds: ['missing'] }] })!
    expect(frameOf(gone, 0, doc)).toEqual({ x: 0, y: 0, width: 1400, height: 1200 })
    expect(frameOf(deck, 9, doc)).toBeNull()
  })
  it('the viewbox centers the box at its fill of the screen', () => {
    const vb = viewboxFor({ x: 0, y: 0, width: 100, height: 50 }, 0.5, { w: 400, h: 800 })
    // 0.5 × 400 px across 100 units: 2 px a unit, so the screen shows 200 × 400 units.
    expect(vb).toEqual({ x: -50, y: -175, width: 200, height: 400 })
    // Never closer than 8 px a unit (a tiny note isn't blown up).
    expect(viewboxFor({ x: 0, y: 0, width: 1, height: 1 }, 0.9, { w: 400, h: 400 }).width).toBe(50)
  })
})

describe('createDeckPlayer', () => {
  it('steps through the deck: camera to each frame, the other steps\' cards hidden, all back on Done', () => {
    const moves: { box: Box; duration: number }[] = []
    const hides: string[][] = []
    const player = createDeckPlayer(deckFrom(served)!, doc, {
      viewport: () => ({ w: 400, h: 400 }),
      moveTo: (box, duration) => moves.push({ box, duration }),
      hide: (hidden) => hides.push([...hidden]),
    })
    expect(player.total()).toBe(3)
    expect(player.presenting()).toBe(false)
    expect(player.previous()).toBe(false)
    player.start(600)
    expect(player.current()).toBe(0)
    expect(hides.at(-1)).toEqual([])
    // The title card, filling 92% across.
    expect(moves[0].box.width).toBeCloseTo(400 / ((0.92 * 400) / 400))
    expect(moves[0].duration).toBe(600)
    expect(player.next()).toBe(true)
    expect(hides.at(-1)).toEqual(['card'])
    expect(player.next()).toBe(true)
    expect(player.next()).toBe(false)
    expect(player.current()).toBe(2)
    expect(player.previous()).toBe(true)
    expect(player.current()).toBe(1)
    player.stop()
    expect(player.presenting()).toBe(false)
    expect(hides.at(-1)).toEqual([])
    expect(moves).toHaveLength(4)
  })
})
