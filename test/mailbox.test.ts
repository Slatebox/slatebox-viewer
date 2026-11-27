import { describe, expect, it } from 'vitest'
import { createMailbox, MAILBOX_GLOBAL, middleOf, takeExpression } from '../src/lib/mailbox'

describe('canvas mailbox', () => {
  it('hands the canvas only what it has not seen', () => {
    const m = createMailbox()
    expect(m.take('s1', 0, 0)).toBeNull()
    m.document('s1', '{"a":1}')
    m.command('s1', { n: 1, op: 'present' })
    m.command('s1', { n: 2, op: 'next' })
    expect(JSON.parse(m.take('s1', 0, 0)!)).toEqual({
      commands: [{ n: 1, op: 'present' }, { n: 2, op: 'next' }],
      document: { n: 1, json: '{"a":1}' },
    })
    expect(JSON.parse(m.take('s1', 1, 1)!)).toEqual({ commands: [{ n: 2, op: 'next' }], document: null })
    expect(m.take('s1', 2, 1)).toBeNull()
  })
  it('counts a new copy of the slate only when it differs', () => {
    const m = createMailbox()
    m.document('s1', 'x')
    m.document('s1', 'x')
    expect(JSON.parse(m.take('s1', 0, 0)!).document.n).toBe(1)
    m.document('s1', 'y')
    expect(JSON.parse(m.take('s1', 0, 1)!).document).toEqual({ n: 2, json: 'y' })
  })
  it('keeps slates apart and forgets a closed one', () => {
    const m = createMailbox()
    m.command('s1', { n: 1, op: 'fit' })
    expect(m.take('s2', 0, 0)).toBeNull()
    m.clear('s1')
    expect(m.take('s1', 0, 0)).toBeNull()
  })
  it('keeps the last 20 commands', () => {
    const m = createMailbox()
    for (let n = 1; n <= 30; n++) m.command('s1', { n, op: 'next' })
    const mail = JSON.parse(m.take('s1', 0, 0)!)
    expect(mail.commands.length).toBe(20)
    expect(mail.commands[0].n).toBe(11)
  })
  it('builds the expression the canvas evaluates, with the key quoted', () => {
    const expr = takeExpression('a"b', 3, 4.7)
    expect(expr).toBe(`(globalThis.${MAILBOX_GLOBAL} ? globalThis.${MAILBOX_GLOBAL}.take("a\\"b", 3, 4) : null)`)
    const m = createMailbox()
    m.command('a"b', { n: 4, op: 'stop' })
    const run = new Function(`return ${expr}`)
    ;(globalThis as any)[MAILBOX_GLOBAL] = m
    try {
      expect(JSON.parse(run())).toEqual({ commands: [{ n: 4, op: 'stop' }], document: null })
    } finally {
      delete (globalThis as any)[MAILBOX_GLOBAL]
    }
    expect(run()).toBeNull()
    expect(takeExpression('k', Number.NaN, Infinity)).toContain('take("k", 0, 0)')
  })
})

describe('the where command', () => {
  it('travels through the mailbox like any other command', () => {
    const m = createMailbox()
    m.command('s1', { n: 1, op: 'fit' })
    m.command('s1', { n: 2, op: 'where' })
    expect(JSON.parse(m.take('s1', 1, 0)!).commands).toEqual([{ n: 2, op: 'where' }])
  })
  it('answers with the middle of the viewbox, in canvas units', () => {
    expect(middleOf({ x: 100, y: -50, width: 400, height: 300 })).toEqual({ x: 300, y: 100 })
    expect(middleOf(null)).toBeNull()
    expect(middleOf({ x: NaN, y: 0, width: 1, height: 1 })).toBeNull()
  })
})
