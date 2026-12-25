import { describe, expect, test } from 'vitest'
import { groupFeeds } from './order.ts'
import { answer, asking, says, toAsk, tomorrow } from './trial.ts'
import type { Feed, Trial } from './types.ts'

const now = 1000000
const trial = (over: Partial<Trial> = {}): Trial => ({ from: 1, until: now - 1, posts: 0, opened: 0, saved: 0, ...over })
const feed = (id: number, over: Partial<Feed> = {}): Feed => ({ id, title: 'F' + id, marker: 0, markerAt: 0, prevMarker: 0, unread: 0, latestId: id, oldestId: 1, ...over })

describe('trials', () => {
  test('the question is for those that are over, until it’s answered', () => {
    expect(asking(feed(1), now)).toBe(false)
    expect(asking(feed(1, { trial: trial({ until: now + 1 }) }), now)).toBe(false)
    expect(asking(feed(1, { trial: trial() }), now)).toBe(true)
    expect(asking(feed(1, { trial: trial({ later: now + 1 }) }), now)).toBe(true)
    expect(asking(feed(1, { trial: trial(), deletedAt: 5 }), now)).toBe(false)
  })
  test('the card has them in the list’s order, but for those put off', () => {
    const all = [feed(1, { trial: trial() }), feed(2), feed(3, { trial: trial({ later: now + 1 }) }), feed(4, { trial: trial({ later: now }), muted: true }), feed(5, { trial: trial({ until: now + 1 }) })]
    expect(toAsk([{ ids: [4, 5] }, { ids: [3, 2, 1] }], new Map(all.map(f => [f.id, f])), now)).toEqual([4, 1])
  })
  test('one that is over stays in sight in the list', () => {
    const g = groupFeeds([feed(1, { trial: trial({ until: 1 }) }), feed(2), feed(3), feed(4, { unread: 1 })], [])[0]
    expect(g.feeds.map(f => f.id)).toEqual([4, 1, 3, 2])
    expect(g.shown).toBe(2)
  })
  test('says what came of it', () => {
    expect(says(trial({ posts: 41, opened: 9, saved: 3 }))).toBe('41 posts · opened 9 times · 3 saved')
    expect(says(trial({ posts: 1, opened: 1 }))).toBe('1 post · opened once')
    expect(says(trial())).toBe('No posts · never opened')
  })
  test('says what was answered', () => {
    expect(answer(feed(1, { trial: trial() }), now)).toBe('')
    expect(answer(feed(1), now)).toBe('Kept')
    expect(answer(feed(1, { trial: trial(), deletedAt: 5 }), now)).toBe('Unsubscribed')
    expect(answer(feed(1, { trial: trial({ until: now + 1 }) }), now)).toMatch(/^Until /)
  })
  test('tomorrow is when the date changes, however late it is', () => {
    expect(tomorrow(new Date(2026, 11, 31, 23, 50))).toBe(new Date(2027, 0, 1).getTime() / 1000)
    expect(tomorrow(new Date(2026, 11, 31, 0, 10))).toBe(new Date(2027, 0, 1).getTime() / 1000)
  })
})
