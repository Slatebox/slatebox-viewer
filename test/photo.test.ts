import { describe, expect, it } from 'vitest'
import { photoAllowed, photoKey, photoProblem, PICK_SOURCES, uploadPayload } from '../src/lib/photo'
import { OfflineError } from '../src/lib/api'

const server = { scopes_supported: ['slates:read', 'slates:write', 'slates:add-photo'] }
const oldServer = { scopes_supported: ['slates:read', 'slates:write'] }
const withPhotos = { scope: 'slates:read slates:add-photo' }
const readOnly = { scope: 'slates:read' }

describe('photoAllowed', () => {
  it.each([
    // tokens, server, canEdit → show, needsSignIn
    [withPhotos, server, true, true, false],
    [withPhotos, server, false, false, false],
    [withPhotos, oldServer, true, false, false],
    [withPhotos, null, true, false, false],
    [readOnly, server, true, true, true],
    [readOnly, server, false, false, false],
    [readOnly, oldServer, true, false, false],
    [null, server, true, true, true],
  ] as const)('%j on %j, may edit %s → show %s, sign in again %s', (tokens, srv, canEdit, show, needsSignIn) => {
    expect(photoAllowed({ tokens, server: srv, canEdit })).toEqual({ show, needsSignIn })
  })
  it('reads the scope as words, not a substring', () => {
    expect(photoAllowed({ tokens: { scope: 'slates:add-photos' }, server, canEdit: true }).needsSignIn).toBe(true)
  })
})

describe('uploadPayload', () => {
  it('sends the photo, the middle of the screen rounded, and the key', () => {
    expect(uploadPayload('QUJD', { x: 10.4, y: -20.6 }, 'k1')).toEqual({ base64: 'QUJD', center: { x: 10, y: -21 }, idempotencyKey: 'k1' })
  })
  it('drops a data: prefix and line breaks', () => {
    expect(uploadPayload('data:image/jpeg;base64,QU\nJD', null, 'k').base64).toBe('QUJD')
  })
  it('leaves center out when there is no usable point', () => {
    expect(uploadPayload('QUJD', null, 'k').center).toBeNull()
    expect(uploadPayload('QUJD', { x: NaN, y: 1 }, 'k').center).toBeNull()
    expect(uploadPayload('QUJD', undefined, 'k').center).toBeNull()
  })
})

describe('the choice sheet and the words', () => {
  it('offers Take photo, Choose from library, Cancel', () => {
    expect(PICK_SOURCES.map((p) => [p.source, p.label])).toEqual([
      ['camera', 'Take photo'],
      ['library', 'Choose from library'],
      [null, 'Cancel'],
    ])
  })
  it('says what went wrong in a short line', () => {
    expect(photoProblem(new OfflineError())).toBe('You’re offline. The photo wasn’t added.')
    expect(photoProblem({ status: 413, message: 'x' })).toBe('Photos must be under 8 MB.')
    expect(photoProblem({ status: 403, message: 'x' })).toBe('You can’t edit this slate.')
    expect(photoProblem({ status: 415, message: 'Send a JPEG, PNG or WebP photo.' })).toBe('Send a JPEG, PNG or WebP photo.')
  })
  it('makes a fresh key for each photo', () => {
    let n = 0
    const a = photoKey(() => 0.25, () => 1000)
    const b = photoKey(() => 0.75, () => 1000)
    expect(a).not.toBe(b)
    expect(photoKey(() => (n++ ? 0.5 : 0.1))).toMatch(/^photo-[a-z0-9]+-[a-z0-9]+$/)
  })
})
