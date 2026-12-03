import { describe, expect, it } from 'vitest'
import { formatRoomCode, joinPageUrl, normalizeRoomCode, parseJoinLink } from '../src/lib/join'

const scheme = 'com.slatebox.viewer'
const secret = 'AbCdEfGhIjKlMnOpQrStUv' // 22 base64url characters

describe('room codes', () => {
  it('reads what people type off a screen', () => {
    expect(normalizeRoomCode('k7q-4mz')).toBe('K7Q4MZ')
    expect(normalizeRoomCode(' K7Q 4MZ ')).toBe('K7Q4MZ')
    expect(normalizeRoomCode('K7Q.4MZ')).toBe('K7Q4MZ')
    expect(formatRoomCode('K7Q4MZ')).toBe('K7Q-4MZ')
  })
  it('refuses codes the server can never hand out', () => {
    for (const bad of ['', 'K7Q4M', 'K7Q4MZZ', 'K0Q4MZ', 'KOQ4MZ', 'K1Q4MZ', 'KIQ4MZ', 'KLQ4MZ', 'x'.repeat(41), null, 42])
      expect(normalizeRoomCode(bad as any)).toBeNull()
  })
})

describe('join links', () => {
  it.each([
    ['https://app.slatebox.com/j/K7Q4MZ', { origin: 'https://app.slatebox.com', code: 'K7Q4MZ' }],
    ['https://app.slatebox.com/j/k7q-4mz', { origin: 'https://app.slatebox.com', code: 'K7Q4MZ' }],
    [`https://acme.slatebox.team/j/K7Q4MZ#k=${secret}`, { origin: 'https://acme.slatebox.team', code: 'K7Q4MZ', secret }],
    ['https://boards.acme.com:8443/j/K7Q4MZ#k=short', { origin: 'https://boards.acme.com:8443', code: 'K7Q4MZ' }],
    [`${scheme}://open?server=https%3A%2F%2Fapp.slatebox.com&join=K7Q-4MZ`, { origin: 'https://app.slatebox.com', code: 'K7Q4MZ' }],
  ])('%s', (raw, want) => {
    expect(parseJoinLink(raw, scheme)).toEqual(want)
  })
  it.each([
    'http://app.slatebox.com/j/K7Q4MZ',
    'https://user:pw@app.slatebox.com/j/K7Q4MZ',
    'https://app.slatebox.com/j/K0Q4MZ',
    'https://app.slatebox.com/j/K7Q4MZ/extra',
    'https://app.slatebox.com/canvas/abc',
    `${scheme}://open?server=http%3A%2F%2Fapp.slatebox.com&join=K7Q4MZ`,
    `${scheme}://open?join=K7Q4MZ`,
    `${scheme}://oauth?code=x`,
    'javascript:alert(1)',
    'K7Q4MZ',
    '',
  ])('refuses %s', (raw) => {
    expect(parseJoinLink(raw, scheme)).toBeNull()
  })
  it('opens the server join page, secret kept in the fragment', () => {
    expect(joinPageUrl({ origin: 'https://app.slatebox.com', code: 'K7Q4MZ' })).toBe('https://app.slatebox.com/j/K7Q4MZ')
    expect(joinPageUrl({ origin: 'https://app.slatebox.com', code: 'K7Q4MZ', secret })).toBe(`https://app.slatebox.com/j/K7Q4MZ#k=${secret}`)
  })
})
