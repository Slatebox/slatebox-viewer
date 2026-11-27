#!/usr/bin/env node
// A disposable account on a TEST Slatebox server for the simulator proof, and its removal.
//
//   node scripts/proof/account.mjs create <out.json>   a guest makes two slates, then saves the
//                                                       account with a random @example.test email
//   node scripts/proof/account.mjs inspect <out.json>  what the viewer's sign-in page shows (no writes)
//   node scripts/proof/account.mjs edit <out.json> [text]  signs in on the web and renames the first
//                                                       slate's first note (the live-update proof)
//   node scripts/proof/account.mjs token <out.json> [scopes]  signs in and runs the app's own sign-in
//                                                       (PKCE, client slatebox-viewer; scopes default
//                                                       "slates:read slates:add-photo"), allows it on
//                                                       the consent page and keeps the tokens in the
//                                                       account file (never printed)
//   node scripts/proof/account.mjs delete <out.json>   signs in and removes the account (users.delete)
//
// Needs Playwright (PLAYWRIGHT=/path/to/node_modules/playwright, or installed here). Refuses
// app.slatebox.com: never write to production.
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const origin = process.env.SLATEBOX_ORIGIN || 'https://test.slatebox.com'
if (/^https:\/\/(app\.)?slatebox\.com$/.test(origin)) throw new Error('Refusing to write to production.')
const [cmd, out] = process.argv.slice(2)
if (!cmd || !out) throw new Error('usage: account.mjs create|inspect|delete <file.json>')

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT || 'playwright')
const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {})
// A fresh profile every time: no cookie or stored login from any other session.
const context = await browser.newContext({ viewport: { width: 1200, height: 900 } })
const page = await context.newPage()

try {
  if (cmd === 'create') {
    const shareIds = []
    for (const template of ['sign-in-outage', 'sign-in-outage']) {
      await page.goto(`${origin}/new/${template}`)
      await page.waitForURL(/\/canvas\/[A-Za-z0-9_-]+$/, { timeout: 90_000 })
      shareIds.push(new URL(page.url()).pathname.split('/').pop())
      await page.waitForTimeout(2500)
    }
    const email = `viewer-proof-${randomUUID().slice(0, 8)}@example.test`
    const password = randomBytes(18).toString('base64url')
    await page.goto(`${origin}/profile`)
    const claim = page.getByTestId('guest-account-claim')
    await claim.getByLabel('Email address').fill(email)
    await claim.locator('input[type=password]').fill(password)
    await claim.getByRole('button', { name: 'Save my Slatebox' }).click()
    await page.waitForFunction(() => window.Meteor?.user()?.isAnonymous === false, null, { timeout: 30_000 })
    const userId = await page.evaluate(() => window.Meteor.userId())
    writeFileSync(out, JSON.stringify({ origin, email, password, userId, shareIds, createdAt: new Date().toISOString() }, null, 2), { mode: 0o600 })
    console.log(JSON.stringify({ origin, userId, shareIds, email }))
  } else if (cmd === 'inspect') {
    const url = `${origin}/oauth/authorize?client_id=slatebox-viewer&response_type=code&redirect_uri=${encodeURIComponent('com.slatebox.viewer://oauth')}&code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM&code_challenge_method=S256&state=inspect&scope=slates%3Aread`
    await page.goto(url)
    await page.waitForTimeout(6000)
    console.log(page.url())
    const fields = await page.$$eval('input,button,a[role=button],[role=tab]', (els) =>
      els.filter((e) => e.offsetParent !== null).map((e) => `${e.tagName} type=${e.getAttribute('type')} name=${e.getAttribute('name')} label=${e.getAttribute('aria-label')} ph=${e.getAttribute('placeholder')} text=${(e.textContent || '').trim().slice(0, 40)}`)
    )
    console.log(fields.join('\n'))
    await page.screenshot({ path: out.replace(/\.json$/, '') + '-signin.png' })
  } else if (cmd === 'edit') {
    const acct = JSON.parse(readFileSync(out, 'utf8'))
    if (acct.origin !== origin) throw new Error(`The account is on ${acct.origin}; set SLATEBOX_ORIGIN.`)
    const text = process.argv[4] || `Edited on the web ${new Date().toISOString().slice(11, 19)}`
    await page.goto(`${origin}/`)
    await page.waitForFunction(() => !!window.Meteor, null, { timeout: 60_000 })
    await page.evaluate(
      ({ email, password }) => new Promise((resolve, reject) => window.Meteor.loginWithPassword(email, password, (e) => (e ? reject(e) : resolve()))),
      { email: acct.email, password: acct.password }
    )
    await page.goto(`${origin}/canvas/${acct.shareIds[0]}`)
    await page.waitForFunction(() => window.slate?.nodes?.allNodes?.length > 0, null, { timeout: 90_000 })
    // Let the canvas join its room before editing, so the edit goes out live as well as saved.
    await page.waitForTimeout(5000)
    const before = await page.evaluate((t) => {
      // The page's slate is the engine's v1 facade; the note itself is its v2.
      const node = window.slate.nodes.allNodes[0]
      const note = node.v2 ?? node
      const was = note.options.text
      note.setText(t)
      return was
    }, text)
    // Give the save and the relay time to carry it.
    await page.waitForTimeout(8000)
    // Proof it was saved: a fresh load of the slate shows the new text.
    await page.reload()
    await page.waitForFunction(() => window.slate?.nodes?.allNodes?.length > 0, null, { timeout: 90_000 })
    const saved = await page.evaluate((t) => window.slate.nodes.allNodes.some((n) => (n.v2 ?? n).options.text === t), text)
    console.log(JSON.stringify({ edited: acct.shareIds[0], from: before, to: text, saved }))
  } else if (cmd === 'token') {
    const acct = JSON.parse(readFileSync(out, 'utf8'))
    if (acct.origin !== origin) throw new Error(`The account is on ${acct.origin}; set SLATEBOX_ORIGIN.`)
    const scopes = process.argv[4] || 'slates:read slates:add-photo'
    const redirect = 'com.slatebox.viewer://oauth'
    await page.goto(`${origin}/`)
    await page.waitForFunction(() => !!window.Meteor, null, { timeout: 60_000 })
    await page.evaluate(
      ({ email, password }) => new Promise((resolve, reject) => window.Meteor.loginWithPassword(email, password, (e) => (e ? reject(e) : resolve()))),
      { email: acct.email, password: acct.password }
    )
    const verifier = randomBytes(32).toString('base64url')
    const challenge = createHash('sha256').update(verifier).digest('base64url')
    const state = randomBytes(12).toString('base64url')
    const resource = `${origin}/api/v1/viewer`
    // The browser is sent back to the app's scheme, which no page opens: catch the address as it leaves.
    let back = null
    const seen = (url) => {
      if (!back && typeof url === 'string' && url.startsWith(redirect)) back = url
    }
    await page.route((url) => url.href.startsWith(redirect), (route) => {
      seen(route.request().url())
      return route.abort()
    })
    page.on('request', (request) => seen(request.url()))
    page.on('requestfailed', (request) => seen(request.url()))
    page.on('framenavigated', (frame) => seen(frame.url()))
    const query = new URLSearchParams({ response_type: 'code', client_id: 'slatebox-viewer', redirect_uri: redirect, scope: scopes, code_challenge: challenge, code_challenge_method: 'S256', state, resource })
    await page.goto(`${origin}/oauth/authorize?${query}`)
    await page.getByRole('button', { name: 'Allow' }).click({ timeout: 60_000 })
    for (let i = 0; i < 100 && !back; i++) await page.waitForTimeout(200)
    if (!back) throw new Error('The consent page never sent the browser back to the app.')
    const returned = new URL(back)
    if (returned.searchParams.get('state') !== state) throw new Error('The sign-in came back with another state.')
    const code = returned.searchParams.get('code')
    if (!code) throw new Error(`The sign-in came back without a code (${returned.searchParams.get('error') || 'no error'}).`)
    const answer = await fetch(`${origin}/oauth/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams({ grant_type: 'authorization_code', client_id: 'slatebox-viewer', code, code_verifier: verifier, redirect_uri: redirect, resource }),
    })
    const tokens = await answer.json()
    if (!answer.ok || !tokens.access_token) throw new Error(`The token exchange answered ${answer.status} ${tokens.error || ''}`)
    acct.viewerTokens = { ...(acct.viewerTokens || {}), [scopes]: { accessToken: tokens.access_token, refreshToken: tokens.refresh_token ?? null, scope: tokens.scope, expiresAt: Date.now() + (tokens.expires_in || 3600) * 1000 } }
    writeFileSync(out, JSON.stringify(acct, null, 2), { mode: 0o600 })
    // The token stays in the account file; only what was granted is printed.
    console.log(JSON.stringify({ token: 'saved', scope: tokens.scope }))
  } else if (cmd === 'delete') {
    const acct = JSON.parse(readFileSync(out, 'utf8'))
    if (acct.origin !== origin) throw new Error(`The account is on ${acct.origin}; set SLATEBOX_ORIGIN.`)
    await page.goto(`${origin}/`)
    await page.waitForFunction(() => !!window.Meteor, null, { timeout: 60_000 })
    const result = await page.evaluate(
      async ({ email, password }) => {
        await new Promise((resolve, reject) => window.Meteor.loginWithPassword(email, password, (e) => (e ? reject(e) : resolve())))
        const id = window.Meteor.userId()
        await window.Meteor.callAsync('users.delete')
        return id
      },
      { email: acct.email, password: acct.password }
    )
    if (result !== acct.userId) throw new Error(`Signed in as ${result}, expected ${acct.userId}`)
    // Proof the account is gone: the same sign-in is refused now.
    const refused = await page.evaluate(
      ({ email, password }) => new Promise((resolve) => window.Meteor.loginWithPassword(email, password, (e) => resolve(!!e))),
      { email: acct.email, password: acct.password }
    )
    if (!refused) throw new Error('The account still signs in after users.delete')
    console.log(JSON.stringify({ deleted: acct.userId, signInRefused: refused }))
  } else throw new Error(`unknown command ${cmd}`)
} finally {
  await browser.close()
}
