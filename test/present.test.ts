import { describe, expect, it } from 'vitest'
import { presentationSteps } from '../src/lib/readonly'

describe('presentationSteps', () => {
  it('lays the stops out on load, so Present is on for a slate with notes', () => {
    let laid = 0
    const slate = {
      presentation: {
        steps: [] as any[],
        extractLayout() {
          laid++
          this.steps = [{ nodeId: 'a', index: 0 }, { nodeId: 'b', index: 1 }, { nodeId: 'c', index: 2 }]
          return this.steps
        },
        getTotalSteps() {
          return this.steps.length
        },
      },
    }
    expect(slate.presentation.getTotalSteps()).toBe(0) // what the engine says before laying out
    expect(presentationSteps(slate)).toBe(3)
    expect(laid).toBe(1)
  })
  it('falls back to the engine count, and to none', () => {
    expect(presentationSteps({ presentation: { getTotalSteps: () => 2 } })).toBe(2)
    expect(presentationSteps({ presentation: { extractLayout: () => { throw new Error('x') }, getTotalSteps: () => 1 } })).toBe(1)
    expect(presentationSteps({})).toBe(0)
    expect(presentationSteps(null)).toBe(0)
  })
})
