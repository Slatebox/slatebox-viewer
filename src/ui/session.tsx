// Who is signed in where: the chosen server, its session (tokens in the Keychain), the read API and
// the offline copies for that account. One context for every screen.
import * as WebBrowser from 'expo-web-browser'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import identity from '../../identity'
import { createApi, type Api } from '@/lib/api'
import { createCache, namespaceFor } from '@/lib/cache'
import { beginSignIn, exchangeCode, OAuthError, readCallback, refreshTokens, revokeTokens, type TokenSet } from '@/lib/oauth'
import { discoverServer, rememberServer, scopesFor, serverChoice, type ServerChoice } from '@/lib/server'
import { deviceCrypto } from '@/platform/crypto'
import { deviceFiles, readPrefs, writePrefs } from '@/platform/files'
import { deleteSession, loadSession, saveSession, type StoredSession } from '@/platform/secure'

WebBrowser.maybeCompleteAuthSession()

// What the app asks every server for (identity.js); signIn asks a server only for what it offers.
const client = { clientId: identity.clientId, redirectUri: identity.redirectUri, scopes: [...identity.scopes] }
export const cache = createCache(deviceFiles)

type Prefs = { origin: string; recent: string[] }

type SessionState = {
  ready: boolean
  server: ServerChoice
  recentServers: ServerChoice[]
  session: StoredSession | null
  api: Api | null
  /** The offline namespace for the signed-in account, or null. */
  ns: string | null
  busy: boolean
  signIn(): Promise<void>
  signOut(): Promise<void>
  /** Checks the address is a Slatebox server, then makes it the current one. */
  chooseServer(origin: string): Promise<void>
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
  const sessionRef = useRef<StoredSession | null>(null)
  sessionRef.current = session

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
    return createApi({
      origin,
      fetch: (url, init) => fetch(url, init),
      getTokens: async () => sessionRef.current?.tokens ?? null,
      saveTokens: async (tokens: TokenSet) => {
        const current = sessionRef.current
        if (current) await persist({ ...current, tokens })
      },
      refresh: (tokens) => refreshTokens(tokens, origin, meta, client, (url, init) => fetch(url, init)),
    })
    // A new API only when the server or account changes, not on every token rotation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.origin, session?.account.id])

  const signIn = useCallback(async () => {
    setBusy(true)
    try {
      const origin = prefs.origin
      const meta = await discoverServer(origin, (url, init) => fetch(url, init))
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
    setSession(null)
    await deleteSession(s.origin)
    await cache.clear(namespaceFor(s.origin, s.account.id))
    // Ends the connection on the server too (it also shows under Profile › Developer › Connected apps).
    void revokeTokens(s.tokens, s.meta, client, (url, init) => fetch(url, init))
  }, [])

  const chooseServer = useCallback(
    async (origin: string) => {
      if (origin !== identity.cloudOrigin) await discoverServer(origin, (url, init) => fetch(url, init))
      const next = { origin, recent: rememberServer(prefs.recent, origin) }
      await writePrefs(next)
      setPrefs(next)
      setSession(await loadSession(origin))
    },
    [prefs.recent]
  )

  const value: SessionState = {
    ready,
    server: serverChoice(prefs.origin, identity.cloudOrigin),
    recentServers: [...new Set([identity.cloudOrigin, ...prefs.recent])].map((o) => serverChoice(o, identity.cloudOrigin)),
    session,
    api,
    ns: session ? namespaceFor(session.origin, session.account.id) : null,
    busy,
    signIn,
    signOut,
    chooseServer,
  }
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
