import { describe, expect, it } from 'vitest'
import { redirectSystemPath } from '../src/app/+native-intent'
import { parseSlateLink, pendingSlate, signInRoute, slateRoute } from '../src/lib/links'
import { parseJoinLink } from '../src/lib/join'
import identity from '../identity'

const cloud = identity.cloudOrigin
describe.each([true, false])('system links (cold start = %s)', initial => {
  const route = (path: string) => redirectSystemPath({ path, initial })

  it('normalizes nested canvas and presentation links and ignores routing overrides', () => {
    expect(route(cloud + '/canvas/abc/xyz/embed')).toBe('/canvas/abc')
    expect(route(cloud + '/canvas/abc?shareId=other')).toBe('/canvas/abc')
    expect(route(cloud + '/present/abc/?server=https://other.com')).toBe('/present/abc')
    expect(route('https://other.com/present/abc')).toBe('/')
    expect(route('https://alice@example.com/canvas/abc')).toBe('/')
    expect(route('http://app.slatebox.com/canvas/abc')).toBe('/')
    expect(route(cloud + '/present/invalid/more')).toBe('/')
  })

  it('keeps join link secrets out of router state, rejects malformed scans and leaves OAuth alone', () => {
    expect(route(cloud + '/j/k7q-4mz?server=https://other.com#k=AbCdEfGhIjKlMnOpQrStUv')).toBe('/j/K7Q4MZ')
    expect(route(cloud + '/j/%E2%AA')).toBe('/')
    expect(parseJoinLink(cloud + '/j/%', identity.scheme)).toBeNull()
    expect(route(identity.redirectUri)).toBe(identity.redirectUri)
  })
})

describe('return after sign-in', () => {
  it.each(['present', 'canvas'])('retains the %s destination on the correct server', path => {
    const link = parseSlateLink('https://boards.example.com/' + path + '/a1', identity.scheme)!
    const { params } = signInRoute(link)
    const pending = pendingSlate(link.origin, params)
    expect(pending).toEqual(link)
    expect(slateRoute(pending!).params).toEqual({ shareId: 'a1', present: path === 'present' ? '1' : '' })
    expect(pendingSlate(cloud, params)).toBeNull()
  })

  it('refuses invalid destinations', () => {
    expect(pendingSlate(cloud, { server: cloud, slate: '/profile' })).toBeNull()
    expect(pendingSlate(cloud, { server: cloud, slate: '' })).toBeNull()
    expect(pendingSlate(cloud, { slate: 'abc' })).toBeNull()
    expect(parseSlateLink('https://user@app.slatebox.com/canvas/abc', identity.scheme)).toBeNull()
  })
})
