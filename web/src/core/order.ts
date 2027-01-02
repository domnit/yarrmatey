import { asking } from './trial.ts'
import { nameOf, type Feed, type Section } from './types.ts'

/** `shown` of the feeds come first; the rest wait behind "More". */
export interface Group { section: Section | null; feeds: Feed[]; shown: number }

export const isBold = (f: Feed) => f.unread > 0 && !f.muted

/** Unread, or so new that it has never had a post, or waiting for an answer. */
const inSight = (f: Feed) => isBold(f) || !f.latestId || asking(f)

/** The time its row shows. */
const newest = (f: Feed) => f.latest?.published ?? 0

const names = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })

const inOrder = (a: Feed, b: Feed, byName: boolean) => (byName && names.compare(nameOf(a), nameOf(b))) || newest(b) - newest(a) || b.latestId - a.latestId || a.id - b.id

const byRow = (a: Feed, b: Feed, byName: boolean) => Number(inSight(b)) - Number(inSight(a)) || inOrder(a, b, byName)

/** The source list: sections in their own order, then sources without one. In
 *  each, unread ones come first, then the newest, or go by name. */
export function groupFeeds(feeds: Feed[], sections: Section[], byName = false): Group[] {
  const live = sections.filter(s => !s.deleted).sort((a, b) => a.position - b.position || (a.name < b.name ? -1 : 1))
  const groups = new Map<string, Group>(live.map(s => [s.id, { section: s, feeds: [], shown: 0 }]))
  const other: Group = { section: null, feeds: [], shown: 0 }
  for (const f of feeds) if (!f.deletedAt && !f.erased) (groups.get(f.section ?? '') ?? other).feeds.push(f)
  const all = [...groups.values()]
  if (other.feeds.length || !all.length) all.push(other)
  for (const g of all) {
    g.feeds.sort((a, b) => byRow(a, b, byName))
    g.shown = g.feeds.filter(inSight).length
  }
  return all
}

export const sectionUnread = (feeds: Feed[]) => feeds.reduce((n, f) => n + (f.muted ? 0 : f.unread), 0)

/** Brings a source folded away among the read ones back into sight, once it's
 *  unread again. Nothing else moves. */
export function surface<R extends { ids: number[]; shown: number }>(row: R, id: number, feeds: Map<number, Feed>, byName = false): R {
  const at = row.ids.indexOf(id), f = feeds.get(id)
  if (at < row.shown || !f || !isBold(f)) return row
  const ids = row.ids.filter(i => i !== id)
  let to = ids.findIndex((i, n) => n >= row.shown || byRow(f, feeds.get(i) ?? f, byName) < 0)
  if (to < 0) to = row.shown
  ids.splice(to, 0, id)
  return { ...row, ids, shown: row.shown + 1 }
}

/** Folds away what has nothing new any more. Nothing else moves. */
export function fold<R extends { ids: number[]; shown: number }>(row: R, feeds: Map<number, Feed>, byName = false): R {
  const stays = (id: number) => { const f = feeds.get(id); return !f || inSight(f) }
  const top = row.ids.slice(0, row.shown), keep = top.filter(stays)
  if (keep.length === top.length) return row
  const rest = row.ids.slice(row.shown)
  for (const id of top) if (!stays(id)) {
    const f = feeds.get(id)!, to = rest.findIndex(i => byRow(f, feeds.get(i) ?? f, byName) < 0)
    rest.splice(to < 0 ? rest.length : to, 0, id)
  }
  return { ...row, ids: [...keep, ...rest], shown: keep.length }
}

/** The next source down the list with something new, or up it, and round from
 *  one end to the other. None is 0. From one that's folded away, it goes on from
 *  where that would be if it wasn't: it may have been folded as it was read. */
export function nextSource(layout: { ids: number[]; shown: number }[], feeds: Map<number, Feed>, from: number, way: 1 | -1, byName = false): number {
  const ids = layout.flatMap(g => {
    const f = feeds.get(from)
    if (!f || g.ids.indexOf(from) < g.shown) return g.ids
    const all = g.ids.filter(i => i !== from), to = all.findIndex((i, n) => n >= g.shown || inOrder(f, feeds.get(i) ?? f, byName) < 0)
    all.splice(to < 0 ? all.length : to, 0, from)
    return all
  })
  if (way < 0) ids.reverse()
  const at = ids.indexOf(from)
  return [...ids.slice(at + 1), ...ids.slice(0, Math.max(0, at))].find(id => { const f = feeds.get(id); return f && isBold(f) }) ?? 0
}

/** What Catch up goes through, before it's shuffled: the sources with something
 *  new. With `section`, only that one's, or those without one if it's ''. To
 *  browse, those with nothing new as well. */
export function catchUpOrder(layout: { section: Section | null; ids: number[] }[], feeds: Map<number, Feed>, section?: string, browse = false): number[] {
  return layout.filter(g => section === undefined || (g.section?.id ?? '') === section).flatMap(g => g.ids).filter(id => {
    const f = feeds.get(id)
    return f && !f.deletedAt && !f.erased && !f.muted && (browse ? f.latestId > 0 : f.unread > 0)
  })
}

/** In random order. Each source draws a lot once, and keeps it in `lots`, so
 *  that shuffling again moves none of them. */
export function shuffle(ids: number[], lots: Map<number, number>): number[] {
  for (const id of ids) if (!lots.has(id)) lots.set(id, Math.random())
  return [...ids].sort((a, b) => lots.get(a)! - lots.get(b)!)
}
