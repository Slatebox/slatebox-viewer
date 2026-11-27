// Small display helpers.

/** "Just now", "5 min ago", "3 h ago", "Yesterday", "4 days ago", else a short date. */
export function relativeTime(when: string | number | null | undefined, now = Date.now()): string {
  if (when === null || when === undefined || when === '') return ''
  const t = typeof when === 'number' ? when : Date.parse(when)
  if (!Number.isFinite(t)) return ''
  const s = Math.max(0, Math.round((now - t) / 1000))
  if (s < 60) return 'Just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} h ago`
  const d = Math.round(h / 24)
  if (d === 1) return 'Yesterday'
  if (d < 7) return `${d} days ago`
  const date = new Date(t)
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  const sameYear = date.getUTCFullYear() === new Date(now).getUTCFullYear()
  return `${months[date.getUTCMonth()]} ${date.getUTCDate()}${sameYear ? '' : `, ${date.getUTCFullYear()}`}`
}

/** Groups a slate list for the section list: those updated today, this week, earlier. */
export function sectionsByAge<T extends { updated: string | null }>(items: T[], now = Date.now()) {
  const day = 86_400_000
  const startOfToday = now - (now % day)
  const groups: { title: string; data: T[] }[] = [
    { title: 'Today', data: [] },
    { title: 'This week', data: [] },
    { title: 'Earlier', data: [] },
  ]
  for (const item of items) {
    const t = item.updated ? Date.parse(item.updated) : NaN
    if (Number.isFinite(t) && t >= startOfToday) groups[0].data.push(item)
    else if (Number.isFinite(t) && t >= startOfToday - 6 * day) groups[1].data.push(item)
    else groups[2].data.push(item)
  }
  return groups.filter((g) => g.data.length)
}
