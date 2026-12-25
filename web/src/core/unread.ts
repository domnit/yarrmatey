import type { Feed } from './types.ts'

// Posts are unread past the marker, and before it if they were kept: passed
// over, or put back one by one. The server has the same rule and the same cap.
const MOST = 1000

type Reach = Pick<Feed, 'marker' | 'kept' | 'seen'>

export const isUnread = (f: Reach, id: number) => (id > f.marker && !f.seen?.includes(id)) || !!f.kept?.includes(id)

/** Everything up to here has been read. */
export const before = (f: Reach) => Math.min(f.marker, (f.kept?.[0] ?? Infinity) - 1)

export const keptUpTo = (ids: number[], marker: number) =>
  [...new Set(ids)].filter(id => id <= marker).sort((a, b) => a - b).slice(-MOST)

/** Reads some posts. `between` is every post from the marker on, so the ones
 *  passed over can be kept. Null when they were read already. */
export function afterReading(f: Reach, ids: number[], between: number[]): { marker: number; kept: number[] } | null {
  if (!ids.some(id => isUnread(f, id))) return null
  const read = new Set(ids), marker = Math.max(f.marker, ...ids)
  return { marker, kept: keptUpTo([...(f.kept ?? []), ...between.filter(id => id > f.marker)].filter(id => !read.has(id)), marker) }
}

/** Puts one post back. Null when it's unread already. */
export const afterKeeping = (f: Reach, id: number): { marker: number; kept: number[] } | null =>
  isUnread(f, id) ? null : { marker: f.marker, kept: keptUpTo([...(f.kept ?? []), id], f.marker) }
