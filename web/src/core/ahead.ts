// Changes the screen shows before the copy has made them. The copy answers in
// order, but it can be busy, and an answer to one change says nothing about the
// ones after it. So those are laid over every answer until their own arrives.
import type { Feed, OpBody } from './types.ts'
import { afterKeeping, isUnread, keptUpTo } from './unread.ts'

export interface Ahead {
  op: OpBody
  /** How many posts it leaves unread, when that's known. */
  unread?: number
}

export function foresee(f: Feed, { op, unread }: Ahead): Feed {
  if (!('feed' in op) || op.feed !== f.id) return f
  if (op.type === 'read') {
    // The marker stays: only the copy knows every post that was passed over.
    const n = op.items.filter(id => isUnread(f, id)).length
    return n ? { ...f, unread: Math.max(0, f.unread - n), kept: f.kept?.filter(id => !op.items.includes(id)), seen: [...(f.seen ?? []), ...op.items] } : f
  }
  if (op.type === 'unread') {
    if (op.item > f.marker && f.seen?.includes(op.item)) return { ...f, unread: f.unread + 1, seen: f.seen.filter(id => id !== op.item) }
    const now = afterKeeping(f, op.item)
    return now ? { ...f, ...now, unread: f.unread + 1 } : f
  }
  if (op.type !== 'marker') return f
  const kept = keptUpTo(op.kept ?? f.kept ?? [], op.marker)
  if (!f.seen && f.marker === op.marker && f.prevMarker === op.prev && String(f.kept ?? []) === String(kept)) return f // it's in, and this count is the real one
  return { ...f, marker: op.marker, prevMarker: op.prev, kept, seen: undefined, unread: op.marker >= f.latestId ? kept.length : unread ?? f.unread }
}

export function foreseeSaved(ids: Iterable<number>, ahead: Ahead[]): Set<number> {
  const saved = new Set(ids)
  for (const { op } of ahead) {
    if (op.type === 'save') saved.add(op.item)
    if (op.type === 'unsave') saved.delete(op.item)
  }
  return saved
}
