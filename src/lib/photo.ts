// Adding a photo to a slate: the app's one write. Pure: who may, what is sent, and the words the
// choice sheet shows. The camera and the photo library are src/platform/photos.ts.
import type { TokenSet } from './oauth'
import { PHOTO_SCOPE, supportsPhotos, type AuthServerMetadata } from './server'

/**
 * Whether the Photo button shows: this sign-in allows adding photos, the server takes them, and the
 * person may edit this slate. A sign-in from before photos (or with photos left off) still shows the
 * button when the rest holds, so the person can sign in again and allow them (`needsSignIn`).
 */
export function photoAllowed({
  tokens,
  server,
  canEdit,
}: {
  tokens: Pick<TokenSet, 'scope'> | null | undefined
  server: Pick<AuthServerMetadata, 'scopes_supported'> | null | undefined
  canEdit: boolean
}): { show: boolean; needsSignIn: boolean } {
  if (!canEdit || !supportsPhotos(server)) return { show: false, needsSignIn: false }
  const granted = String(tokens?.scope ?? '').split(/\s+/).includes(PHOTO_SCOPE)
  return { show: true, needsSignIn: !granted }
}

/** The body of POST /slates/{id}/photos: the photo, and where its middle goes when the canvas said. */
export function uploadPayload(base64: string, center: { x: number; y: number } | null | undefined, idempotencyKey: string) {
  const clean = String(base64 ?? '').replace(/^data:[^,]*,/, '').replace(/\s+/g, '')
  const ok = center && Number.isFinite(center.x) && Number.isFinite(center.y)
  return { base64: clean, center: ok ? { x: Math.round(center.x), y: Math.round(center.y) } : null, idempotencyKey }
}

export type PhotoSource = 'camera' | 'library'

/** The choice sheet, in order: Take photo, Choose from library, Cancel. */
export const PICK_SOURCES: ReadonlyArray<{ source: PhotoSource | null; label: string }> = Object.freeze([
  { source: 'camera', label: 'Take photo' },
  { source: 'library', label: 'Choose from library' },
  { source: null, label: 'Cancel' },
])

/** The short line a failed photo shows. */
export function photoProblem(error: unknown): string {
  const e = error as { name?: string; status?: number; message?: string }
  if (e?.name === 'OfflineError') return 'You’re offline. The photo wasn’t added.'
  if (e?.status === 413) return 'Photos must be under 8 MB.'
  if (e?.status === 403 || e?.status === 404) return 'You can’t edit this slate.'
  return e?.message || 'The photo wasn’t added.'
}

/** A fresh key for one photo: a retry of the same upload adds it once. */
export function photoKey(random: () => number = Math.random, now: () => number = Date.now): string {
  return `photo-${now().toString(36)}-${Math.floor(random() * 2 ** 48).toString(36)}`
}
