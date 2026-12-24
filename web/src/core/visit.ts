import type { Visit } from './types.ts'

/** A visit remembers where reading started, so leaving early loses nothing. */
export const openVisit = (feed: number, marker: number, newest: number, seen: number): Visit =>
  ({ feed, from: marker, to: Math.max(newest, marker), seen: Math.max(seen, marker), final: false })

export const see = (v: Visit, id: number): Visit => (id > v.seen ? { ...v, seen: id } : v)

/** "Mark unread from here" settles the marker; leaving doesn't change it again. */
export const setMarker = (v: Visit): Visit => ({ ...v, final: true })

export const reopen = (v: Visit | undefined | null): Visit | null => (v && typeof v.feed === 'number' ? v : null)

/** What "Keep 42 unread" would do, given the ids in the feed. */
export function keepOffer(v: Visit, ids: number[]): { marker: number; count: number } | null {
  if (v.final) return null
  const count = ids.filter(id => id > v.seen && id <= v.to).length
  return count ? { marker: v.seen, count } : null
}
