// The offline copies' folder (src/lib/cache.ts): the app's own Documents/offline, never backed up to
// another app or shared.
import { Directory, File, Paths } from 'expo-file-system'
import type { FileStore } from '@/lib/cache'

const folder = () => {
  const dir = new Directory(Paths.document, 'offline')
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true })
  return dir
}

export const deviceFiles: FileStore = {
  async read(name) {
    const file = new File(folder(), name)
    return file.exists ? file.text() : null
  },
  async write(name, text) {
    const file = new File(folder(), name)
    if (!file.exists) file.create({ overwrite: true })
    file.write(text)
  },
  async remove(name) {
    const file = new File(folder(), name)
    if (file.exists) file.delete()
  },
  async list() {
    return folder()
      .list()
      .filter((entry): entry is File => entry instanceof File)
      .map((file) => file.name)
  },
}

/** Small non-secret preferences (the chosen server, recent servers), next to the offline copies. */
export async function readPrefs<T>(fallback: T): Promise<T> {
  try {
    const file = new File(Paths.document, 'prefs.json')
    return file.exists ? { ...fallback, ...JSON.parse(await file.text()) } : fallback
  } catch {
    return fallback
  }
}

export async function writePrefs(value: unknown) {
  const file = new File(Paths.document, 'prefs.json')
  if (!file.exists) file.create({ overwrite: true })
  file.write(JSON.stringify(value))
}
