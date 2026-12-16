// Who is signed in where: the chosen server, its session (tokens in the Keychain), the read API and
// the offline copies for that account. One context for every screen.
import * as WebBrowser from 'expo-web-browser'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import identity from '../../identity'
import { createApi, type Api } from '@/lib/api'
import { createCache, namespaceFor } from '@/lib/cache'
import { beginSignIn, exchangeCode, OAuthError, readCallback, refreshTokens, revokeTokens, type TokenSet } from '@/lib/oauth'
import { AccessBlockedError, InstallChangedError, PhonesOffError, trustInstall } from '@/lib/install'
import { discoverServer, rememberServer, scopesFor, serverChoice, type ServerChoice } from '@/lib/server'
import { deviceCrypto } from '@/platform/crypto'
import { deviceFiles, readPrefs, writePrefs } from '@/platform/files'
import { deleteSession, forgetInstallPin, installPins, loadSession, saveSession, type StoredSession } from '@/platform/secure'

WebBrowser.maybeCompleteAuthSession()

// What the app asks every server for (identity.js); signIn asks a server only for what it offers.
const client = { clientId: identity.clientId, redirectUri: identity.redirectUri, scopes: [...identity.scopes] }
export const cache = createCache(deviceFiles)

type Prefs = { origin: string; recent: string[] }

const trustDeps = { fetch: (url: string, init?: any) => fetch(url, init), randomBytes: (n: number) => deviceCrypto.randomBytes(n), pins: installPins }
/** The install check before tokens go to an address; keep: pin a first install (at sign-in). */
const trust = (origin: string, keep = false) => trustInstall(origin, trustDeps, { keep })
/** Errors that stop the app from using the signed-in server until the person acts. */
const stops = (e: unknown) => e instanceof InstallChangedError || e instanceof PhonesOffError || e instanceof AccessBlockedError

type SessionState = {
  ready: boolean
  server: ServerChoice
  recentServers: ServerChoice[]
  session: StoredSession | null
  api: Api | null
  /** The offline namespace for the signed-in account, or null. */
  ns: string | null
  busy: boolean
  /**
   * Why the signed-in server can't be used right now (phones switched off, a sign-in page in front,
   * or the address now answers as another install), or null. While set, no token goes to it.
   */
  blocked: { kind: 'changed' | 'phones-off' | 'access'; message: string } | null
  /** Checks the server again (after the admin switched phones back on, say). */
  recheck(): Promise<void>
  signIn(): Promise<void>
  /** Signs out here and on the server; when the server is not the one signed in to, on this phone only. */
  signOut(): Promise<void>
  /** Checks the address is a Slatebox server, then makes it the current one. */
  chooseServer(origin: string): Promise<void>
  /** Forgets an address's sign-in and its install on this phone, sending nothing to it. */
  forgetServer(origin: string): Promise<void>
}

const Ctx = createContext<SessionState | null>(null)

export function useSession() {
  const value = useContext(Ctx)
  if (!value) throw new Error('useSession outside SessionProvider')
  return value
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [prefs, setPrefs] = useState<Prefs>({ origin: identity.cloudOrigin, recent: [identity.cloudOrigin] })
  const [session, setSession] = useState<StoredSession | null>(null)
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [blocked, setBlocked] = useState<SessionState['blocked']>(null)
  const sessionRef = useRef<StoredSession | null>(null)
  sessionRef.current = session
  const blockedRef = useRef<SessionState['blocked']>(null)
  blockedRef.current = blocked
  // The install check for the signed-in server, once per server and account: every call waits on it.
  const checked = useRef<{ key: string; promise: Promise<void> } | null>(null)

  const block = useCallback((e: unknown) => {
    const kind = e instanceof InstallChangedError ? 'changed' : e instanceof PhonesOffError ? 'phones-off' : 'access'
    const next = { kind, message: (e as Error).message } as const
    blockedRef.current = next
    setBlocked(next)
  }, [])

  const checkInstall = useCallback(
    (origin: string, key: string, again = false): Promise<void> => {
      if (!again && checked.current?.key === key) return checked.current.promise
      const promise = trust(origin)
        .then(() => {
          blockedRef.current = null
          setBlocked(null)
        })
        .catch((e) => {
          if (stops(e)) {
            block(e)
            throw e
          }
          // Unreachable: no token gets anywhere anyway; the next call or start checks again.
          checked.current = null
        })
      checked.current = { key, promise }
      return promise
    },
    [block]
  )

  useEffect(() => {
    ;(async () => {
      const p = await readPrefs<Prefs>({ origin: identity.cloudOrigin, recent: [identity.cloudOrigin] })
      setPrefs(p)
      setSession(await loadSession(p.origin))
      setReady(true)
    })()
  }, [])

  const persist = useCallback(async (s: StoredSession) => {
    await saveSession(s)
    setSession(s)
  }, [])

  const api = useMemo(() => {
    if (!session) return null
    const { origin, meta } = session
    // In-flight calls belong to this server and account, even during a deep-link switch.
    const currentAccount = () => {
      const current = sessionRef.current
      return current?.origin === origin && current.account.id === session.account.id ? current : null
    }
    return createApi({
      origin,
      fetch: (url, init) => fetch(url, init),
      // No token leaves the phone until the address proved it is the install signed in to.
      getTokens: async () => {
        await checkInstall(origin, `${origin} ${session.account.id}`)
        return currentAccount()?.tokens ?? null
      },
      saveTokens: async (tokens: TokenSet) => {
        const current = currentAccount()
        if (current) await persist({ ...current, tokens })
      },
      // The refresh token is the one that lasts: checked against the pin right before it is sent.
      refresh: async (tokens) => {
        await checkInstall(origin, `${origin} ${session.account.id}`, true)
        return refreshTokens(tokens, origin, meta, client, (url, init) => fetch(url, init))
      },
    })
    // A new API only when the server or account changes, not on every token rotation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.origin, session?.account.id])

  const signIn = useCallback(async () => {
    setBusy(true)
    try {
      const origin = prefs.origin
      const meta = await discoverServer(origin, (url, init) => fetch(url, init))
      // The install at this address: phones on, and the same one signed in to before (pinned the first time).
      await trust(origin, true)
      // Photos only from a server that takes them; an older one is asked for reading alone.
      const asking = { ...client, scopes: scopesFor(meta, client.scopes) }
      const pending = await beginSignIn(origin, meta, asking, deviceCrypto)
      const result = await WebBrowser.openAuthSessionAsync(pending.url, client.redirectUri)
      if (result.type !== 'success') throw new OAuthError('cancelled', 'Sign-in was cancelled.')
      const code = readCallback(result.url, pending, meta, asking)
      const tokens = await exchangeCode(code, pending, meta, asking, (url, init) => fetch(url, init))
      const probe = createApi({ origin, fetch: (url, init) => fetch(url, init), getTokens: async () => tokens, saveTokens: async () => {}, refresh: async () => tokens })
      const account = await probe.me()
      const before = sessionRef.current
      checked.current = { key: `${origin} ${account.id}`, promise: Promise.resolve() }
      setBlocked(null)
      await persist({ origin, meta, tokens, account })
      // Signed in again here (to allow photos): the earlier connection ends, so one shows in Connected apps.
      if (before && before.origin === origin && before.tokens.accessToken !== tokens.accessToken)
        void revokeTokens(before.tokens, before.meta, client, (url, init) => fetch(url, init))
    } finally {
      setBusy(false)
    }
  }, [prefs.origin, persist])

  const signOut = useCallback(async () => {
    const s = sessionRef.current
    if (!s) return
    const changed = blockedRef.current?.kind === 'changed'
    setSession(null)
    setBlocked(null)
    checked.current = null
    await deleteSession(s.origin)
    await cache.clear(namespaceFor(s.origin, s.account.id))
    // Another install answers at this address: nothing is sent to it, not even the revoke. The pin
    // goes too, so the next sign-in (once the admin confirmed the move) keeps the new install.
    if (changed) {
      await forgetInstallPin(s.origin)
      return
    }
    // Ends the connection on the server too (it also shows under Profile › Developer › Connected apps).
    void revokeTokens(s.tokens, s.meta, client, (url, init) => fetch(url, init))
  }, [])

  const recheck = useCallback(async () => {
    const s = sessionRef.current
    if (!s) return
    await checkInstall(s.origin, `${s.origin} ${s.account.id}`, true).catch(() => {})
  }, [checkInstall])

  const chooseServer = useCallback(
    async (origin: string) => {
      let changed: InstallChangedError | null = null
      if (origin !== identity.cloudOrigin) {
        await discoverServer(origin, (url, init) => fetch(url, init))
        // Phones off, a sign-in page in front, or another install than the one signed in to: said now.
        try {
          await trust(origin)
        } catch (e) {
          // Signed in there before: switch, but blocked, so the only way on is signing out on this phone.
          if (!(e instanceof InstallChangedError) || !(await loadSession(origin))) throw e
          changed = e
        }
      }
      const next = { origin, recent: rememberServer(prefs.recent, origin) }
      // Restore the account before publishing the selected origin. A link must
      // never be opened on the new server using the previous server's session.
      const stored = await loadSession(origin)
      await writePrefs(next)
      setPrefs(next)
      checked.current = null
      setBlocked(null)
      if (changed && stored) {
        const refused = Promise.reject(changed)
        refused.catch(() => {})
        checked.current = { key: `${origin} ${stored.account.id}`, promise: refused }
        block(changed)
      }
      setSession(stored)
    },
    [prefs.recent, block]
  )

  const forgetServer = useCallback(async (origin: string) => {
    // On this phone only: nothing is sent to the address.
    await forgetInstallPin(origin)
    await deleteSession(origin)
    if (sessionRef.current?.origin === origin) {
      setSession(null)
      setBlocked(null)
      checked.current = null
    }
  }, [])

  const value: SessionState = {
    ready,
    server: serverChoice(prefs.origin, identity.cloudOrigin),
    recentServers: [...new Set([identity.cloudOrigin, ...prefs.recent])].map((o) => serverChoice(o, identity.cloudOrigin)),
    session,
    api,
    ns: session ? namespaceFor(session.origin, session.account.id) : null,
    busy,
    blocked,
    recheck,
    signIn,
    signOut,
    chooseServer,
    forgetServer,
  }
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
