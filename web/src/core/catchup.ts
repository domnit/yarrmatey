import type { Feed } from './types.ts'

const LAST = 20
const FAIR = 5

/** Share of the last 20 appearances that were opened; null until there are five. */
export function score(history: string): number | null {
  const last = history.slice(-LAST)
  return last.length < FAIR ? null : [...last].filter(c => c === '1').length / last.length
}

export const record = (history: string, opened: boolean) => (history + (opened ? '1' : '0')).slice(-LAST)

/** Sources to go through, those you usually open first. */
export function catchUpOrder(feeds: Feed[], browse = false): Feed[] {
  const s = (f: Feed) => score(f.catchUp) ?? 2
  return feeds
    .filter(f => !f.deletedAt && !f.erased && !f.muted && (browse ? f.latestId > 0 : f.unread > 0))
    .sort((a, b) => s(b) - s(a) || b.latestId - a.latestId)
}
