import type { Feed } from './types.ts'

// A source is unread from one place on, past its marker. There are no gaps:
// whatever is before what was read counts as read too.
type Place = Pick<Feed, 'marker' | 'prevMarker'>

export const isUnread = (f: Pick<Feed, 'marker'>, id: number) => id > f.marker

/** Reads up to a post. `from` is where the last batch began. Null when it was
 *  read already. */
export const readTo = (f: Place, id: number, from: number): Place | null =>
  isUnread(f, id) ? { marker: id, prevMarker: Math.min(from, f.marker) } : null

/** Unread from a post on. Null when it's unread already. */
export const unreadFrom = (f: Place, id: number): Place | null =>
  isUnread(f, id) ? null : { marker: id - 1, prevMarker: Math.min(f.prevMarker, id - 1) }
