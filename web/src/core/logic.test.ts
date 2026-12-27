import { describe, expect, test } from 'vitest'
import { foresee, foreseeSaved, type Ahead } from './ahead.ts'
import { current } from './current.ts'
import { catchUpOrder, groupFeeds, nextSource, sectionUnread, shuffle, surface } from './order.ts'
import { swipeResult, canStart, COMMIT, progress, resist, flick } from './swipe.ts'
import { afterKeeping, afterReading, before, isUnread } from './unread.ts'
import { ago, errorText, posted } from './format.ts'
import type { Feed, OpBody, Section } from './types.ts'

const feed = (id: number, over: Partial<Feed> = {}): Feed => ({
  id, title: 'F' + id, marker: 0, markerAt: 0, prevMarker: 0, unread: 0, latestId: id, oldestId: 1, ...over,
})
const section = (id: string, position: number, over: Partial<Section> = {}): Section => ({ id, name: id, position, collapsed: false, ...over })

describe('source list order', () => {
  test('unread first by newest arrival, then read by latest item', () => {
    const g = groupFeeds([feed(1), feed(2, { unread: 1 }), feed(3), feed(4, { unread: 9 })], [])
    expect(g).toHaveLength(1)
    expect(g[0].section).toBeNull()
    expect(g[0].feeds.map(f => f.id)).toEqual([4, 2, 3, 1])
  })
  test('newest is by the time the row shows, not by when it was fetched', () => {
    const at = (published: number) => ({ latest: { title: '', published } })
    const g = groupFeeds([feed(1, { unread: 1, ...at(300) }), feed(2, { unread: 1, ...at(100) }), feed(3, at(200)), feed(4, at(400)), feed(5, { unread: 1, ...at(300) })], [])
    expect(g[0].feeds.map(f => f.id)).toEqual([5, 1, 2, 4, 3])
  })
  test('each group knows how many to show before the rest', () => {
    const shown = (fs: Feed[], ss: Section[] = []) => groupFeeds(fs, ss).map(g => g.shown)
    expect(shown([feed(1, { unread: 1 }), feed(2), feed(3), feed(4, { unread: 2 })])).toEqual([2])
    expect(shown([feed(1), feed(2), feed(3)])).toEqual([0])
    // Muted ones wait with the rest, however much they have.
    expect(shown([feed(1, { unread: 1 }), feed(2, { unread: 5, muted: true }), feed(3)])).toEqual([1])
    // Even one with nothing new waits there.
    expect(shown([feed(1, { unread: 1 }), feed(2)])).toEqual([1])
    expect(shown([feed(1)])).toEqual([0])
    // A source that has never had a post is new, so it stays in sight.
    expect(shown([feed(1), feed(2), feed(3, { latestId: 0 })])).toEqual([1])
    expect(groupFeeds([feed(1), feed(2), feed(3, { latestId: 0 })], [])[0].feeds.map(f => f.id)).toEqual([3, 2, 1])
  })
  test('by name, unread ones still come first, and what is folded away stays the same', () => {
    const all = [feed(1, { title: 'delta', unread: 1 }), feed(2, { title: 'Zoo', name: 'Alpha' }), feed(3, { title: 'Éclair', unread: 1 }), feed(4, { title: 'beta' }), feed(5, { title: 'Part 10' }), feed(6, { title: 'Part 9' }), feed(7, { title: 'Fig', unread: 1 }), feed(8, { title: 'Aye', unread: 4, muted: true })]
    const g = groupFeeds(all, [], true)[0]
    expect(g.feeds.map(f => f.id)).toEqual([1, 3, 7, 2, 8, 4, 6, 5])
    expect(g.shown).toBe(groupFeeds(all, [])[0].shown)
  })
  test('muted sources never move up', () => {
    const g = groupFeeds([feed(1, { unread: 1 }), feed(9, { unread: 5, muted: true })], [])
    expect(g[0].feeds.map(f => f.id)).toEqual([1, 9])
    expect(sectionUnread(g[0].feeds)).toBe(1)
  })
  test('sections keep their order, Other is last, empty sections stay, deleted sources go', () => {
    const g = groupFeeds([feed(1), feed(2, { section: 'b' }), feed(3, { section: 'gone' }), feed(4, { deletedAt: 5 })], [section('a', 2), section('b', 1)])
    expect(g.map(x => x.section?.id ?? 'other')).toEqual(['b', 'a', 'other'])
    expect(g[2].feeds.map(f => f.id)).toEqual([3, 1])
  })
})

describe('what Catch up goes through', () => {
  const at = (id: number, unread: number, over: Partial<Feed> = {}) => feed(id, { unread, ...over })
  const all = [at(1, 1, { section: 'b' }), at(2, 1, { section: 'a' }), at(3, 0, { section: 'a' }), at(4, 2, { section: 'a' }), at(5, 3, { muted: true }), at(6, 1)]
  const feeds = new Map(all.map(f => [f.id, f])), layout = groupFeeds(all, [section('a', 1), section('b', 2)]).map(g => ({ section: g.section, ids: g.feeds.map(f => f.id) }))

  test('is only what is new', () => {
    expect(catchUpOrder(layout, feeds)).toEqual([4, 2, 1, 6])
  })
  test('keeps to one section, or to the sources without one', () => {
    expect(catchUpOrder(layout, feeds, 'a')).toEqual([4, 2])
    expect(catchUpOrder(layout, feeds, '')).toEqual([6])
    expect(catchUpOrder(layout, feeds, 'a', true)).toEqual([4, 2, 3])
  })
  test('is shuffled, and any order can come up', () => {
    const seen = new Set(Array.from({ length: 500 }, () => shuffle([1, 2, 3], new Map()).join()))
    expect([...seen].sort()).toEqual(['1,2,3', '1,3,2', '2,1,3', '2,3,1', '3,1,2', '3,2,1'])
  })
  test('keeps its order when shuffled again, whatever comes or goes', () => {
    const lots = new Map<number, number>(), ids = Array.from({ length: 20 }, (_, i) => i + 1)
    const was = shuffle(ids, lots)
    expect(shuffle([...ids].reverse(), lots)).toEqual(was)
    expect(shuffle([...ids.slice(5), 21, 22], lots).filter(id => id <= 20)).toEqual(was.filter(id => id > 5))
  })
})

describe('swipes', () => {
  test('commits past 35% or on a flick, else springs back', () => {
    expect(COMMIT).toBe(0.35)
    expect(swipeResult(150, 400, 0)).toBe('right')
    expect(swipeResult(-150, 400, 0)).toBe('left')
    expect(swipeResult(130, 400, 0)).toBe(null)
    expect(swipeResult(60, 400, 0.8)).toBe('right')
    expect(swipeResult(-60, 400, -0.8)).toBe('left')
    expect(swipeResult(60, 400, -0.8)).toBe(null) // flicked back
    expect(swipeResult(10, 400, 2)).toBe(null) // too short to mean anything
  })
  test('leaves both edges to Android', () => {
    expect([10, 23, 24, 200, 376, 377, 395].map(x => canStart(x, 400))).toEqual([false, false, true, true, true, false, false])
  })
  test('progress reaches 1 exactly where letting go acts', () => {
    expect(progress(0, 400)).toBe(0)
    expect(progress(70, 400)).toBeCloseTo(0.5)
    expect(progress(-70, 400)).toBeCloseTo(0.5)
    expect(progress(140, 400)).toBe(1)
    expect(progress(400, 400)).toBe(1)
  })
  test('resistance starts gently, never passes its limit, and works both ways', () => {
    expect(resist(0, 100)).toBe(0)
    expect(resist(20, 100)).toBeGreaterThan(8)
    expect(resist(20, 100)).toBeLessThan(20)
    expect(resist(200, 100)).toBeGreaterThan(resist(100, 100))
    expect(resist(5000, 100)).toBeLessThan(100)
    expect(resist(-50, 100)).toBe(-resist(50, 100))
  })
  test('a flick counts only along its main direction', () => {
    const track: [number, number, number][] = [[0, 0, 0], [50, 40, 10], [100, 80, 20]]
    expect(flick(track, 100)).toEqual({ x: 0.8, y: 0 })
    expect(flick(track.map(([t, x, y]) => [t, y, x]), 100)).toEqual({ x: 0, y: 0.8 })
    expect(flick(track, 400)).toEqual({ x: 0, y: 0 }) // held still before letting go
    expect(flick([], 0)).toEqual({ x: 0, y: 0 })
  })
})

describe('unread posts', () => {
  const f = feed(1, { marker: 10, kept: [4, 7], latestId: 15 })
  test('are those past the marker, and those kept', () => {
    expect([3, 4, 7, 10, 11, 15].filter(i => isUnread(f, i))).toEqual([4, 7, 11, 15])
    expect(before(f)).toBe(3)
    expect(before(feed(1, { marker: 10 }))).toBe(10)
  })
  test('reading some leaves the ones passed over unread', () => {
    expect(afterReading(f, [12, 13], [11, 12, 13])).toEqual({ marker: 13, kept: [4, 7, 11] })
    expect(afterReading(f, [7], [])).toEqual({ marker: 10, kept: [4] })
    expect(afterReading(f, [3, 10], [])).toBeNull()
  })
  test('one can be put back', () => {
    expect(afterKeeping(f, 5)).toEqual({ marker: 10, kept: [4, 5, 7] })
    expect(afterKeeping(f, 7)).toBeNull()
    expect(afterKeeping(f, 12)).toBeNull()
  })
})

test('times and errors in plain words', () => {
  const now = Date.UTC(2026, 11, 24, 12) / 1000
  expect(ago(now - 20, now)).toBe('now')
  expect(ago(now - 600, now)).toBe('10m')
  expect(ago(now - 7200, now)).toBe('2h')
  expect(ago(now - 3 * 86400, now)).toBe('3d')
  expect(ago(now - 40 * 86400, now)).toMatch(/14/)
  expect([20, 600, 7200, 3 * 86400].map(s => posted(now - s, now))).toEqual(['now', '10m ago', '2h ago', '3d ago'])
  expect(posted(now - 40 * 86400, now)).toBe(ago(now - 40 * 86400, now)) // a date already says it
  expect(errorText('http_403')).toMatch(/refusing requests/)
  expect(errorText('http_404')).toMatch(/isn’t at this address/)
  expect(errorText('http_410')).toMatch(/ended/)
  expect(errorText('whatever')).toMatch(/couldn’t/i)
})

describe('what the screen shows before the copy answers', () => {
  const read: OpBody = { type: 'marker', feed: 1, marker: 9, prev: 4, kept: [] }
  const undo: OpBody = { type: 'marker', feed: 1, marker: 4, prev: 2, kept: [] }
  const before = feed(1, { marker: 4, prevMarker: 2, latestId: 9, unread: 5 })

  test('undoing "mark read" brings the count back at once', () => {
    const gone = foresee(before, { op: read })
    expect(gone).toMatchObject({ marker: 9, unread: 0 })
    expect(foresee(gone, { op: undo, unread: 5 })).toMatchObject({ marker: 4, prevMarker: 2, unread: 5 })
  })
  test('an answer to an earlier change does not hide a later one', () => {
    const answer = { ...before, marker: 9, prevMarker: 4, unread: 0 }
    expect([{ op: read }, { op: undo, unread: 5 }].reduce(foresee, answer)).toMatchObject({ marker: 4, unread: 5 })
  })
  test('the real count wins once the change is in', () => {
    const answer = { ...before, unread: 6 }
    expect(foresee(answer, { op: undo, unread: 5 }).unread).toBe(6)
  })
  test('reading posts takes them off the count, once', () => {
    const f = { ...before, kept: [3] }
    const op: OpBody = { type: 'read', feed: 1, items: [2, 3, 5, 6], from: 4 }
    expect(foresee(f, { op }).unread).toBe(2)
    expect(foresee({ ...f, marker: 6, kept: [], unread: 3 }, { op }).unread).toBe(3)
  })
  test('marking one unread adds it, once', () => {
    const op: OpBody = { type: 'unread', feed: 1, item: 2 }
    const f = foresee(before, { op })
    expect(f).toMatchObject({ unread: 6, kept: [2] })
    expect(foresee(f, { op })).toBe(f)
  })
  test('other sources are left alone', () => {
    expect(foresee(before, { op: { ...read, feed: 2 } })).toBe(before)
  })
  test('a post reads as read at once, and can be put back at once', () => {
    const f = { ...before, marker: 4, kept: [2], unread: 4 }
    const gone = foresee(f, { op: { type: 'read', feed: 1, items: [2, 6], from: 4 } })
    expect([2, 5, 6, 7].filter(id => isUnread(gone, id))).toEqual([5, 7])
    expect(gone.unread).toBe(2)
    expect(foresee(gone, { op: { type: 'read', feed: 1, items: [6], from: 4 } }).unread).toBe(2) // it was already
    const back = foresee(gone, { op: { type: 'unread', feed: 1, item: 6 } })
    expect([2, 5, 6, 7].filter(id => isUnread(back, id))).toEqual([5, 6, 7])
    expect(back.unread).toBe(3)
    // Moving the marker says what's unread, whatever was read before it.
    const undone = foresee(gone, { op: { type: 'marker', feed: 1, marker: 4, prev: 2, kept: [2] }, unread: 4 })
    expect([2, 5, 6, 7].filter(id => isUnread(undone, id))).toEqual([2, 5, 6, 7])
    expect(undone.unread).toBe(4)
    const seen = foresee(f, { op: { type: 'read', feed: 1, items: [6], from: 4 } })
    expect(isUnread(foresee(seen, { op: { type: 'marker', feed: 1, marker: 4, prev: 2, kept: [2] }, unread: 4 }), 6)).toBe(true)
  })

  test('saves', () => {
    const later = [{ op: { type: 'save', item: 7 } }, { op: { type: 'unsave', item: 3 } }] as Ahead[]
    expect([...foreseeSaved([3, 4], later)]).toEqual([4, 7])
  })
})

describe('a source folded away that is unread again', () => {
  const feeds = new Map([feed(9, { unread: 1 }), feed(5, { unread: 2 }), feed(7, { unread: 1 }), feed(3)].map(f => [f.id, f]))
  test('comes back to its place among the unread', () => {
    const row = { ids: [9, 5, 7, 3], shown: 2 } // 7 was read when this was sorted
    expect(surface(row, 7, feeds)).toEqual({ ids: [9, 7, 5, 3], shown: 3 })
    expect(surface(row, 5, feeds)).toBe(row)
    expect(surface(row, 4, feeds)).toBe(row)
  })
  test('comes back by name when the list is by name', () => {
    expect(surface({ ids: [5, 9, 3, 7], shown: 2 }, 7, feeds, true)).toEqual({ ids: [5, 7, 9, 3], shown: 3 })
  })
})

describe('beside the list', () => {
  // Three posts of 100 px in a list 300 px tall, scrolled by `y`.
  const spots = (y: number, tall = 100) => [1, 2, 3, 4, 5, 6].map((id, i) => ({ id, top: i * tall - y, bottom: (i + 1) * tall - y, title: i * tall - y + 10 }))

  test('keeps the current post for as long as it shows', () => {
    expect(current(2, spots(0), 0, 300)).toBe(2)
    expect(current(2, spots(140), 0, 300)).toBe(2)
  })

  test('takes the first with its title showing once the current one is gone', () => {
    expect(current(2, spots(180), 0, 300)).toBe(3)
    expect(current(6, spots(0), 0, 300)).toBe(1)
    expect(current(0, spots(205), 0, 300)).toBe(3)
  })

  test('takes the post that fills the display when no title shows', () => {
    expect(current(1, spots(1500, 1000), 0, 300)).toBe(2)
  })

  test('has none where there are none', () => {
    expect(current(3, [], 0, 300)).toBe(0)
  })

  test('goes on to the next source with something new, round from the last to the first', () => {
    const feeds = new Map([1, 2, 3, 4, 5].map(id => [id, feed(id, { unread: id === 2 ? 0 : 1, muted: id === 4 })]))
    const layout = [{ ids: [1, 2] }, { ids: [3, 4, 5] }]
    expect(nextSource(layout, feeds, 1, 1)).toBe(3)
    expect(nextSource(layout, feeds, 3, 1)).toBe(5)
    expect(nextSource(layout, feeds, 5, 1)).toBe(1)
    expect(nextSource(layout, feeds, 1, -1)).toBe(5)
    expect(nextSource(layout, feeds, 0, 1)).toBe(1)
    expect(nextSource(layout, feeds, 0, -1)).toBe(5)
    expect(nextSource([{ ids: [1, 2] }], feeds, 1, 1)).toBe(0)
  })
})
