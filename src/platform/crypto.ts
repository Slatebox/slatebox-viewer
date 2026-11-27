// The phone's randomness and SHA-256 for the PKCE sign-in (src/lib/oauth.ts).
import * as ExpoCrypto from 'expo-crypto'
import type { Crypto } from '@/lib/oauth'

export const deviceCrypto: Crypto = {
  randomBytes: (n) => ExpoCrypto.getRandomBytes(n),
  async sha256(text) {
    const digest = await ExpoCrypto.digest(ExpoCrypto.CryptoDigestAlgorithm.SHA256, new TextEncoder().encode(text))
    return new Uint8Array(digest)
  },
}
