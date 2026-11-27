#!/usr/bin/env node
// The photo proof against a TEST Slatebox server (never production): the app's one write, end to end.
//
//   node scripts/proof/photo-e2e.mjs <scratch-dir>
//
//   1. account.mjs create: a disposable guest with two slates, saved as an account
//   2. account.mjs token: the app's own sign-in (PKCE, slates:read slates:add-photo), and one for reading only
//   3. a second browser has the slate open on the web, signed in as the account
//   4. POST /api/v1/slates/{id}/photos with a JPEG that carries a GPS location (fixtures/gps-photo.jpg) and a center
//      → 201, a nodeId; GET the slate: the note is there, its image the stored address, the revision went up
//   5. the stored photo has no EXIF (a dependency-free read of its segments); the open web page drew the note live
//   6. the same token on slates.applyOperations → 403 token_not_for_this; the reading-only token on photos →
//      403 insufficient_scope
//   7. finally: account.mjs delete (users.delete)
//
// The tokens stay in the scratch account file; nothing secret is printed. Needs Playwright (PLAYWRIGHT=...).
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const origin = process.env.SLATEBOX_ORIGIN || 'https://test.slatebox.com'
if (/^https:\/\/(app\.)?slatebox\.com$/.test(origin)) throw new Error('Refusing to write to production.')
const dir = process.argv[2]
if (!dir) throw new Error('usage: photo-e2e.mjs <scratch-dir>')
mkdirSync(dir, { recursive: true, mode: 0o700 })
const file = join(dir, 'photo-account.json')
const here = fileURLToPath(new URL('.', import.meta.url))
const account = (...args) => execFileSync(process.execPath, [join(here, 'account.mjs'), ...args], { encoding: 'utf8', env: { ...process.env, SLATEBOX_ORIGIN: origin }, stdio: ['ignore', 'pipe', 'inherit'] })

/** The tags of a JPEG's EXIF IFD0, and whether it points at a GPS IFD; null when it has no EXIF. */
export function exifOf(jpeg) {
  for (let at = 2; at + 4 < jpeg.length; ) {
    if (jpeg[at] !== 0xff) return null
    const marker = jpeg[at + 1]
    const length = jpeg.readUInt16BE(at + 2)
    if (marker === 0xe1 && jpeg.subarray(at + 4, at + 10).toString('latin1') === 'Exif\0\0') {
      const tiff = at + 10
      const little = jpeg.subarray(tiff, tiff + 2).toString('latin1') === 'II'
      const u16 = (o) => (little ? jpeg.readUInt16LE(o) : jpeg.readUInt16BE(o))
      const u32 = (o) => (little ? jpeg.readUInt32LE(o) : jpeg.readUInt32BE(o))
      const ifd = tiff + u32(tiff + 4)
      const tags = []
      for (let i = 0; i < u16(ifd); i++) tags.push(u16(ifd + 2 + i * 12))
      return { tags, gps: tags.includes(0x8825) }
    }
    if (marker === 0xda) return null
    at += 2 + length
  }
  return null
}

const check = (ok, what) => {
  if (!ok) throw new Error(`FAILED: ${what}`)
  console.log(`ok  ${what}`)
}

const photo = readFileSync(join(here, 'fixtures/gps-photo.jpg'))
check(exifOf(photo)?.gps === true, 'the fixture photo carries a GPS location')

let created = false
const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT || 'playwright')
const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {})
try {
  account('create', file)
  created = true
  account('token', file, 'slates:read slates:add-photo')
  account('token', file, 'slates:read')
  const acct = JSON.parse(readFileSync(file, 'utf8'))
  const photos = acct.viewerTokens['slates:read slates:add-photo']
  const reader = acct.viewerTokens['slates:read']
  check(photos.scope === 'slates:read slates:add-photo', 'the app sign-in grants reading and photos')
  check(reader.scope === 'slates:read', 'a reading-only sign-in grants reading alone')
  const shareId = acct.shareIds[0]
  const api = (path, token, init = {}) =>
    fetch(`${origin}/api/v1${path}`, { ...init, headers: { authorization: `Bearer ${token}`, accept: 'application/json', ...(init.body && { 'content-type': 'application/json' }), ...init.headers } })
      .then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }))

  const before = await api(`/slates/${shareId}?include=full&limit=1`, photos.accessToken)
  check(before.status === 200 && before.body.access?.canEdit === true, 'the owner may edit the slate')

  // The slate open on the web, signed in as the account: the photo must appear there without a reload.
  const context = await browser.newContext({ viewport: { width: 1200, height: 900 } })
  const web = await context.newPage()
  await web.goto(`${origin}/`)
  await web.waitForFunction(() => !!window.Meteor, null, { timeout: 60_000 })
  await web.evaluate(
    ({ email, password }) => new Promise((resolve, reject) => window.Meteor.loginWithPassword(email, password, (e) => (e ? reject(e) : resolve()))),
    { email: acct.email, password: acct.password }
  )
  await web.goto(`${origin}/canvas/${shareId}`)
  await web.waitForFunction(() => window.slate?.nodes?.allNodes?.length > 0, null, { timeout: 90_000 })
  await web.waitForTimeout(4000)
  const webCount = await web.evaluate(() => window.slate.nodes.allNodes.length)

  const added = await api(`/slates/${shareId}/photos`, photos.accessToken, {
    method: 'POST',
    headers: { 'idempotency-key': `photo-e2e-${Date.now()}` },
    body: JSON.stringify({ photo: photo.toString('base64'), center: { x: 400, y: 300 } }),
  })
  check(added.status === 201 && typeof added.body?.nodeId === 'string', `the photo is added (201, a nodeId): ${added.status}`)
  check(added.body.outcome === 'saved', 'the app’s photo is saved, not an agent’s suggestion')
  // Turned upright: the sideways 64 by 48 is stored 48 by 64.
  check(added.body.width === 48 && added.body.height === 64, 'the stored photo was turned upright')

  const after = await api(`/slates/${shareId}?include=full&limit=1`, photos.accessToken)
  const note = after.body.document.nodes.find((n) => n.options.id === added.body.nodeId)
  check(Boolean(note), 'the note is on the slate')
  check(note.options.image === added.body.url, 'its picture is the stored photo')
  check(after.body.revision > before.body.revision, 'the slate’s revision went up')
  check(Math.round(note.options.xPos + note.options.width / 2) === 400 && Math.round(note.options.yPos + note.options.height / 2) === 300, 'it sits at the middle of the screen')

  const stored = Buffer.from(await (await fetch(added.body.url.startsWith('http') ? added.body.url : `${origin}${added.body.url}`)).arrayBuffer())
  check(stored[0] === 0xff && stored[1] === 0xd8, 'the stored photo is a JPEG')
  check(exifOf(stored) === null, 'the stored photo has no EXIF, so no GPS location')

  await web.waitForFunction((n) => window.slate.nodes.allNodes.length > n, webCount, { timeout: 30_000 })
  check(true, 'the slate open on the web drew the photo live')

  const write = await api(`/slates/${shareId}/operations`, photos.accessToken, { method: 'POST', body: JSON.stringify({ expectedRevision: after.body.revision, plan: { message: 'x', operations: [] } }) })
  check(write.status === 403 && write.body?.error?.code === 'token_not_for_this', 'the app’s token still makes no other write')
  const unscoped = await api(`/slates/${shareId}/photos`, reader.accessToken, { method: 'POST', body: JSON.stringify({ photo: photo.toString('base64') }) })
  check(unscoped.status === 403 && unscoped.body?.error?.code === 'insufficient_scope', 'a sign-in without photos cannot add one')
  console.log('photo proof passed')
} finally {
  await browser.close()
  if (created) console.log(account('delete', file).trim())
}
