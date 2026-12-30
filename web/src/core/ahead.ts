// Changes the screen shows before the copy has made them. The copy answers in
// order, but it can be busy, and an answer to one change says nothing about the
// ones after it. So those are laid over every answer until their own arrives.
import type { Feed, OpBody } from './types.ts'
import { readTo, unreadFrom } from './unread.ts'

export interface Ahead {
  op: OpBody
  /** How many posts it leaves unread, when that's known. */
  unread?: number
}

export function foresee(f: Feed, { op, unread }: Ahead): Feed {
  if (!('feed' in op) || op.feed !== f.id) return f
  const now = op.type === 'read' ? readTo(f, op.item, op.from) : op.type === 'unread' ? unreadFrom(f, op.item) : op.type === 'marker' ? { marker: op.marker, prevMarker: op.prev } : null
  if (!now || (now.marker === f.marker && now.prevMarker === f.prevMarker)) return f // it's in, and this count is the real one
  return { ...f, ...now, unread: now.marker >= f.latestId ? 0 : unread ?? f.unread }
}

export function foreseeSaved(ids: Iterable<number>, ahead: Ahead[]): Set<number> {
  const saved = new Set(ids)
  for (const { op } of ahead) {
    if (op.type === 'save') saved.add(op.item)
    if (op.type === 'unsave') saved.delete(op.item)
  }
  return saved
}
