// Sign-in sessions in the Keychain (iOS) / Keystore (Android), one per server, readable only while
// the phone is unlocked and never synced to other devices.
import * as SecureStore from 'expo-secure-store'
import type { Account } from '@/lib/api'
import type { TokenSet } from '@/lib/oauth'
import type { AuthServerMetadata } from '@/lib/server'
import type { InstallPin, PinStore } from '@/lib/install'

export type StoredSession = { origin: string; meta: AuthServerMetadata; tokens: TokenSet; account: Account }

const key = (origin: string) => `session.${origin.replace(/^https:\/\//, '').replace(/[^A-Za-z0-9._-]/g, '_')}`
const options: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }

export async function loadSession(origin: string): Promise<StoredSession | null> {
  try {
    const text = await SecureStore.getItemAsync(key(origin), options)
    const value = text ? (JSON.parse(text) as StoredSession) : null
    return value?.origin === origin && value.tokens?.accessToken ? value : null
  } catch {
    return null
  }
}

export async function saveSession(session: StoredSession) {
  await SecureStore.setItemAsync(key(session.origin), JSON.stringify(session), options)
}

export async function deleteSession(origin: string) {
  await SecureStore.deleteItemAsync(key(origin), options).catch(() => {})
}

// The install each server proved it was when this phone first signed in there (src/lib/install.ts).
// Kept apart from the session, so signing out does not forget which install an address belongs to.
const pinKey = (origin: string) => `pin.${origin.replace(/^https:\/\//, '').replace(/[^A-Za-z0-9._-]/g, '_')}`

export const installPins: PinStore = {
  async load(origin) {
    try {
      const text = await SecureStore.getItemAsync(pinKey(origin), options)
      const value = text ? (JSON.parse(text) as InstallPin) : null
      return value && typeof value.fingerprint === 'string' ? value : null
    } catch {
      return null
    }
  },
  async save(origin, pin) {
    await SecureStore.setItemAsync(pinKey(origin), JSON.stringify(pin), options)
  },
}

export async function forgetInstallPin(origin: string) {
  await SecureStore.deleteItemAsync(pinKey(origin), options).catch(() => {})
}
