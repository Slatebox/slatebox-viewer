// The recent rooms list, shared by the Join screen, the room screen and the notification tap: one copy in memory,
// saved to the Keychain/Keystore (src/platform/secure.ts) after each change.
import { useEffect, useState } from 'react'
import { recentRooms, type RecentRoom } from '@/lib/rooms'
import { loadRecentRooms, saveRecentRooms } from '@/platform/secure'

let current: RecentRoom[] = []
let loaded: Promise<RecentRoom[]> | null = null
const listeners = new Set<(list: RecentRoom[]) => void>()

/** The list as stored (old rooms dropped). */
export function loadRooms(): Promise<RecentRoom[]> {
  loaded ??= loadRecentRooms().then((stored) => {
    current = recentRooms(stored, Date.now())
    listeners.forEach((l) => l(current))
    return current
  })
  return loaded
}

/** Changes the list: change(list, now) → the new list. */
export async function changeRooms(change: (list: RecentRoom[], now: number) => RecentRoom[]) {
  await loadRooms()
  current = recentRooms(change(current, Date.now()), Date.now())
  listeners.forEach((l) => l(current))
  await saveRecentRooms(current)
}

export function useRecentRooms(): RecentRoom[] {
  const [list, setList] = useState<RecentRoom[]>(current)
  useEffect(() => {
    listeners.add(setList)
    void loadRooms().then(setList)
    return () => {
      listeners.delete(setList)
    }
  }, [])
  return list
}
