import type { Feed, Section } from './types.ts'

export interface Group { section: Section | null; feeds: Feed[] }

export const isBold = (f: Feed) => f.unread > 0 && !f.muted

const byRow = (a: Feed, b: Feed) => Number(isBold(b)) - Number(isBold(a)) || b.latestId - a.latestId || a.id - b.id

/** The source list: sections in their own order, then sources without one. */
export function groupFeeds(feeds: Feed[], sections: Section[]): Group[] {
  const live = sections.filter(s => !s.deleted).sort((a, b) => a.position - b.position || (a.name < b.name ? -1 : 1))
  const groups = new Map<string, Group>(live.map(s => [s.id, { section: s, feeds: [] }]))
  const other: Group = { section: null, feeds: [] }
  for (const f of feeds) if (!f.deletedAt && !f.erased) (groups.get(f.section ?? '') ?? other).feeds.push(f)
  const all = [...groups.values()]
  if (other.feeds.length || !all.length) all.push(other)
  for (const g of all) g.feeds.sort(byRow)
  return all
}

export const sectionUnread = (feeds: Feed[]) => feeds.reduce((n, f) => n + (f.muted ? 0 : f.unread), 0)
