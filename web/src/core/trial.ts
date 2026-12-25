// Sources being tried. Nothing happens to one when its time is up, but that the
// app asks whether to keep it.
import type { Feed, Trial } from './types.ts'

const clock = () => Date.now() / 1000

/** Its trial is over, and nobody has said yet whether to keep it. */
export const asking = (f: Feed, now = clock()) => !!f.trial && f.trial.until <= now && !f.deletedAt && !f.erased

/** The same, but for one that was put off until tomorrow. */
export const due = (f: Feed | undefined, now = clock()) => !!f && asking(f, now) && (f.trial!.later ?? 0) <= now

/** Those to ask about now, in the layout's order. */
export const toAsk = (layout: { ids: number[] }[], feeds: Map<number, Feed>, now = clock()): number[] => layout.flatMap(g => g.ids).filter(id => due(feeds.get(id), now))

/** When the date next changes, in seconds. */
export const tomorrow = (now = new Date()) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() / 1000

export const day = (seconds: number) => new Date(seconds * 1000).toLocaleDateString(undefined, { month: 'long', day: 'numeric' })

/** What became of a source that was asked about, or nothing yet. */
export const answer = (f: Feed, now = clock()): string =>
  f.deletedAt ? 'Unsubscribed' : !f.trial ? 'Kept' : f.trial.until > now ? 'Until ' + day(f.trial.until) : ''

/** What came of it. */
export const says = ({ posts, opened, saved }: Trial): string => [
  posts ? `${posts.toLocaleString()} post${posts === 1 ? '' : 's'}` : 'No posts',
  opened > 1 ? `opened ${opened.toLocaleString()} times` : opened ? 'opened once' : 'never opened',
  saved > 0 && `${saved.toLocaleString()} saved`,
].filter(Boolean).join(' · ')
