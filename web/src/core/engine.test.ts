import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { Engine } from './engine.ts'
import { FakeServer } from './fakeserver.ts'
import type { Delta, Item } from './types.ts'

let server: FakeServer
let clock: number
let deltas: Delta[]

const make = async (name = 'reader', sendDelay = 1e9) => {
  const e = new Engine({ fetch: server.fetch, now: () => clock, emit: d => deltas.push(d), dbName: name, sendDelay })
  await e.open()
  return e
}
const feedOf = async (e: Engine, id: number) => (await e.snapshot()).feeds.find(f => f.id === id)!

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory()
  server = new FakeServer()
  clock = 1_000_000
  deltas = []
  server.addFeed(1)
  server.addItems(1, 1, 20)
  server.addFeed(2, { marker: 25 })
  server.addItems(2, 21, 30)
})

describe('syncing', () => {
  test('builds the copy page by page and keeps one summary per source', async () => {
    const e = await make()
    await e.sync()
    const s = await e.snapshot()
    expect(s.feeds.map(f => [f.id, f.unread, f.latest?.title])).toEqual([[1, 20, 't20'], [2, 5, 't30']])
    expect(s.status).toMatchObject({ synced: true, offline: false, signedOut: false, lastRun: 9 })
    expect(s.status.app).toEqual({ commit: 'c1' })
    expect(s.status.backup).toEqual({ at: 7 })
    const n = server.requests.length
    await e.sync()
    expect(server.requests.length - n).toBe(1)
  })

  test('the copy is there on the next launch, offline', async () => {
    await (await make()).sync()
    server.mode = 'offline'
    const e = await make()
    expect((await e.snapshot()).feeds).toHaveLength(2)
    expect((await e.snapshot()).status.backup).toEqual({ at: 7 })
    await e.sync()
    expect((await e.snapshot()).status.offline).toBe(true)
    expect((await e.window(2)).items.map(i => i.id)).toEqual([21, 22, 23, 24, 25, 26, 27, 28, 29, 30])
    expect(await e.body(1, 7)).toBe('<p>b7</p>')
  })

  test('posts that start open bring their text, wherever they come from', async () => {
    const e = await make()
    await e.sync()
    const texts = (w: { items: Item[] }) => w.items.map(i => i.html)
    expect(texts(await e.window(2))).not.toContain('<p>b21</p>')
    expect(texts(await e.window(2, undefined, true))).toEqual([21, 22, 23, 24, 25, 26, 27, 28, 29, 30].map(n => `<p>b${n}</p>`))
    expect(texts(await e.newer(2, 28, true))).toEqual(['<p>b29</p>', '<p>b30</p>'])
    expect(texts(await e.older(2, 23, true))).toEqual(['<p>b21</p>', '<p>b22</p>'])
  })

  test('names a post’s text by what’s in it, as internal/speak does', async () => {
    const e = await make()
    await e.sync()
    expect(await e.tag(7, 'spoken-2')).toBe('d0467606dacaf007')
    expect(await e.tag(8, 'spoken-2')).not.toBe('d0467606dacaf007')
    expect(await e.tag(9999, 'spoken-2')).toBe('') // it isn't here
  })

  test('a redirect means signed out, and nothing is lost', async () => {
    const e = await make()
    await e.sync()
    server.mode = 'redirect'
    await e.act({ type: 'marker', feed: 1, marker: 20, prev: 0 })
    await e.sync()
    let s = await e.snapshot()
    expect(s.status).toMatchObject({ signedOut: true, queued: 1 })
    expect(s.feeds[0].unread).toBe(0)
    server.mode = 'ok'
    await e.sync()
    s = await e.snapshot()
    expect(s.status).toMatchObject({ signedOut: false, queued: 0 })
    expect(server.feeds.get(1)!.marker).toBe(20)
  })

  test('reports only what changed', async () => {
    const e = await make()
    await e.sync()
    deltas = []
    server.addItems(1, 31, 33)
    await e.sync()
    const remote = deltas.filter(d => d.remote && d.feeds?.length)
    expect(remote.flatMap(d => d.feeds!.map(f => f.id))).toEqual([1])
    expect(remote.at(-1)!.feeds![0].unread).toBe(23)
  })

  test('headlines run forward in time, from the first unread', async () => {
    const e = await make()
    await e.sync()
    const ids = async (n: number) => (await e.headlines(n)).map(i => i.id)
    const { marker } = (await e.snapshot()).feeds.find(f => f.id === 1)!
    expect(await ids(1)).toEqual([1, 2, 3, 4, 5, 6, 7, 8].map(n => marker + n))
    await e.act({ type: 'marker', feed: 1, marker: 18, prev: marker })
    expect(await ids(1)).toEqual([19, 20])
    await e.act({ type: 'marker', feed: 1, marker: 20, prev: 18 })
    expect(await ids(1)).toEqual([13, 14, 15, 16, 17, 18, 19, 20]) // nothing unread: the latest, same direction
  })

  test('removed items and erased sources go away', async () => {
    const e = await make()
    await e.sync()
    Object.assign(server.items.get(20)!, { removed: true, rev: ++server.rev })
    server.touch(1)
    Object.assign(server.feeds.get(2)!, { erased: true, rev: ++server.rev })
    await e.sync()
    const s = await e.snapshot()
    expect(s.feeds.map(f => [f.id, f.unread, f.latest?.title])).toEqual([[1, 19, 't19']])
    expect(await e.countItems(2)).toBe(0)
  })

  test('trims read items but keeps the last batch', async () => {
    server.addFeed(3)
    server.addItems(3, 101, 220)
    server.page = 1000
    const e = await make()
    await e.sync()
    await e.act({ type: 'marker', feed: 3, marker: 220, prev: 120 })
    await e.sync()
    expect(await e.countItems(3)).toBe(100)
    clock++
    await e.act({ type: 'marker', feed: 3, marker: 220, prev: 220 })
    await e.sync()
    expect(await e.countItems(3)).toBe(50)
  })

  test('an app too old to sync still sends its queue, then asks to reload', async () => {
    const e = await make()
    await e.sync()
    await e.act({ type: 'mute', feed: 1, on: true })
    server.mode = 'old'
    await e.sync()
    expect(server.applied).toHaveLength(1)
    expect((await e.snapshot()).status.reload).toBe(true)
  })
})

describe('changes made on the phone', () => {
  test('show at once and queue', async () => {
    const e = await make()
    await e.sync()
    server.mode = 'offline'
    await e.act({ type: 'marker', feed: 1, marker: 15, prev: 0 })
    await e.act({ type: 'rename', feed: 1, name: 'Mine' })
    await e.act({ type: 'section', section: 's1', name: 'News', position: 1 })
    await e.act({ type: 'move', feed: 1, section: 's1' })
    await e.act({ type: 'save', item: 3 })
    const s = await e.snapshot()
    expect(s.feeds[0]).toMatchObject({ unread: 5, marker: 15, prevMarker: 0, name: 'Mine', section: 's1' })
    expect(s.sections[0].name).toBe('News')
    expect(s.saved).toEqual([3])
    expect((await e.savedList())[0]).toMatchObject({ id: 3, html: '<p>b3</p>', feedTitle: 'Mine' })
    server.mode = 'ok'
    await e.sync()
    expect(server.feeds.get(1)).toMatchObject({ marker: 15, section: 's1' })
    expect(server.saved.has(3)).toBe(true)
  })

  test('are sent again if the reply is lost, and apply once', async () => {
    const e = await make()
    await e.sync()
    await e.act({ type: 'marker', feed: 1, marker: 15, prev: 0 })
    server.mode = 'drop-reply'
    await e.sync()
    expect((await e.snapshot()).status.queued).toBe(1)
    server.mode = 'ok'
    await e.sync()
    expect(server.applied).toHaveLength(1)
    expect((await e.snapshot()).status.queued).toBe(0)
  })

  test('survive a sync that carries older server data', async () => {
    const e = await make()
    await e.sync()
    server.addItems(1, 31, 32)
    const inFlight = e.sync()
    await e.act({ type: 'marker', feed: 1, marker: 20, prev: 0 })
    await inFlight
    expect(await feedOf(e, 1)).toMatchObject({ marker: 20, unread: 2 })
  })

  test('survive a page that left the server before they reached it', async () => {
    const e = await make()
    await e.sync()
    server.addItems(1, 31, 32)
    server.afterPage = async () => { // the change is sent, and its queue emptied, while the page is on its way
      server.afterPage = undefined
      await e.act({ type: 'marker', feed: 1, marker: 32, prev: 0 })
      await e.flush()
    }
    deltas = []
    await e.sync()
    expect(await feedOf(e, 1)).toMatchObject({ marker: 32, unread: 0 })
    expect(deltas.flatMap(d => d.feeds ?? []).filter(f => f.id === 1).every(f => f.unread === 0)).toBe(true)
  })

  test('win even when this clock runs behind', async () => {
    const e = await make()
    Object.assign(server.feeds.get(1)!, { marker: 20, prevMarker: 5, markerAt: clock + 5000 })
    server.touch(1)
    await e.sync()
    await e.act({ type: 'marker', feed: 1, marker: 5, prev: 5 })
    expect(await feedOf(e, 1)).toMatchObject({ marker: 5, unread: 15 })
    await e.sync()
    expect(await feedOf(e, 1)).toMatchObject({ marker: 5, unread: 15 })
  })

  test('taking a saved post back works after its source has let go of it, in the same place', async () => {
    const e = await make()
    await e.sync()
    for (const item of [3, 4, 5]) { clock += 1000; await e.act({ type: 'save', item }) }
    await e.sync()
    server.feeds.get(1)!.erased = true
    server.feeds.get(1)!.rev = ++server.rev
    await e.sync()
    clock += 1000
    await e.act({ type: 'unsave', item: 4 })
    clock += 3000
    await e.act({ type: 'save', item: 4 })
    expect((await e.savedList()).map(i => [i.id, i.html])).toEqual([[5, '<p>b5</p>'], [4, '<p>b4</p>'], [3, '<p>b3</p>']])
    await e.act({ type: 'unsave', item: 4 })
    clock += 3600_000
    await e.act({ type: 'save', item: 4 }) // much later, it's a new decision
    expect((await e.savedList())[0].id).toBe(4)
  })

  test('what a link led to is saved with its text, even if the server starts over before it hears of it', async () => {
    const e = await make()
    await e.sync()
    const article = { link: 'https://www.example.com/a', title: 'A', html: '<p>a</p>' }
    server.mode = 'offline'
    await e.act({ type: 'save', item: -7, article })
    expect((await e.savedList())[0]).toMatchObject({ id: -7, feed: 0, title: 'A', html: '<p>a</p>', feedTitle: 'example.com' })
    expect(await e.tag(-7, 'x')).toBe(await e.tag(-8, 'x', '<p>a</p>'))
    server.mode = 'ok'
    server.epoch = 'e2'
    await e.sync()
    expect(server.saved.get(-7)).toMatchObject({ html: '<p>a</p>' })
    expect((await e.savedList()).map(i => i.id)).toEqual([-7])
  })

  test('long texts are sent a few at a time', async () => {
    const e = await make()
    await e.sync()
    for (let n = 1; n <= 5; n++) await e.act({ type: 'save', item: -n, article: { link: 'https://example.com/' + n, html: 'x'.repeat(400_000) } })
    server.requests = []
    await e.sync()
    expect(server.requests.filter(r => r.endsWith('/api/ops'))).toHaveLength(3)
    expect(server.applied.map(o => o.item)).toEqual([-1, -2, -3, -4, -5])
  })

  test('a post only the server has can be saved', async () => {
    server.addFeed(3, { marker: 400 })
    server.addItems(3, 101, 400)
    server.page = 1000
    const e = await make('older', 0)
    await e.sync()
    await e.act({ type: 'save', item: 120 })
    await vi.waitFor(async () => expect((await e.savedList()).map(i => i.id)).toEqual([120]))
  })

  test('older actions lose to newer ones from another device', async () => {
    const e = await make()
    await e.sync()
    Object.assign(server.feeds.get(1)!, { marker: 18, markerAt: clock + 1000 })
    server.touch(1)
    await e.act({ type: 'marker', feed: 1, marker: 2, prev: 0 })
    await e.sync()
    expect(await feedOf(e, 1)).toMatchObject({ marker: 18, unread: 2 })
  })

  test('where a saved post was left goes along, and the last one to read it says where', async () => {
    const e = await make()
    await e.sync()
    const left = async () => (await e.savedList())[0].place
    await e.act({ type: 'save', item: 3 })
    await e.act({ type: 'place', item: 3, place: [4, 0.5] })
    expect(await left()).toEqual([4, 0.5])
    await e.sync()
    expect(server.saved.get(3)).toMatchObject({ place: [4, 0.5] })
    // Read further elsewhere, by a clock that's ahead.
    Object.assign(server.saved.get(3)!, { place: [9, 0], placeAt: clock + 5000, rev: ++server.rev })
    await e.sync()
    expect(await left()).toEqual([9, 0])
    await e.act({ type: 'place', item: 3, place: [2, 0] }) // and then back here
    await e.sync()
    expect(await left()).toEqual([2, 0])
    // Here first, but it's only heard of once it was read elsewhere.
    Object.assign(server.saved.get(3)!, { place: [7, 0], placeAt: clock + 9000, rev: ++server.rev })
    await e.act({ type: 'place', item: 3, place: [3, 0] })
    await e.sync()
    expect(await left()).toEqual([7, 0])
  })

  test('deleting a section clears its sources', async () => {
    const e = await make()
    await e.sync()
    await e.act({ type: 'section', section: 's1', name: 'News', position: 1 })
    await e.act({ type: 'move', feed: 1, section: 's1' })
    await e.act({ type: 'section_delete', section: 's1' })
    const s = await e.snapshot()
    expect(s.sections).toHaveLength(0)
    expect(s.feeds[0].section).toBe('')
  })

  test('unsubscribing queues, and can be undone', async () => {
    const e = await make()
    await e.sync()
    await e.act({ type: 'unsubscribe', feed: 1 })
    expect((await feedOf(e, 1)).deletedAt).toBeGreaterThan(0)
    await e.sync()
    expect(server.requests).toContain('DELETE /api/feeds/1')
    await e.act({ type: 'restore', feed: 1 })
    expect((await feedOf(e, 1)).deletedAt).toBe(0)
    expect((await feedOf(e, 1)).unread).toBe(20)
  })
})

describe('trials', () => {
  const trial = { from: 1, until: 2, posts: 4, opened: 1, saved: 0 }

  test('keeping a source ends its trial, and Undo puts it back', async () => {
    server.feeds.get(1)!.trial = trial
    server.touch(1)
    const e = await make()
    await e.sync()
    expect(await feedOf(e, 1)).toMatchObject({ trial })
    await e.act({ type: 'trial', feed: 1, trial: null })
    expect((await feedOf(e, 1)).trial).toBeUndefined()
    await e.sync()
    expect(server.feeds.get(1)!.trial).toBeUndefined()
    await e.act({ type: 'trial', feed: 1, trial })
    expect(await feedOf(e, 1)).toMatchObject({ trial })
  })

  test('subscribing says for how long', async () => {
    const e = await make()
    await e.subscribe('https://a.example/feed', 'A', '', 30)
    expect(server.bodies.at(-1)).toMatchObject({ url: 'https://a.example/feed', days: 30 })
  })
})

describe('reading post by post', () => {
  test('everything up to what was read is read, and one put back is unread with all after it', async () => {
    const e = await make()
    await e.sync()
    await e.act({ type: 'read', feed: 1, item: 5, from: 0 })
    expect(await feedOf(e, 1)).toMatchObject({ marker: 5, prevMarker: 0, unread: 15 })
    await e.act({ type: 'read', feed: 1, item: 6, from: 0 })
    expect(await feedOf(e, 1)).toMatchObject({ marker: 6, prevMarker: 0, unread: 14 })
    await e.act({ type: 'unread', feed: 1, item: 3 })
    expect(await feedOf(e, 1)).toMatchObject({ marker: 2, prevMarker: 0, unread: 18 })
    expect((await e.headlines(1, 4)).map(i => i.id)).toEqual([3, 4, 5, 6])
    await e.sync()
    expect(server.feeds.get(1)).toMatchObject({ marker: 2, unread: 18 })
    expect(new Set(server.applied.map(o => o.type))).toEqual(new Set(['marker'])) // the server needs to know no other kind
    expect(await feedOf(e, 1)).toMatchObject({ marker: 2, unread: 18 })
  })

  test('nothing new to say is not said', async () => {
    const e = await make()
    await e.sync()
    await e.act({ type: 'read', feed: 2, item: 22, from: 25 })
    await e.act({ type: 'unread', feed: 2, item: 27 })
    expect((await e.snapshot()).status.queued).toBe(0)
  })

  test('the last batch never begins after what is unread', async () => {
    const e = await make()
    await e.sync()
    await e.act({ type: 'unread', feed: 2, item: 23 })
    await e.act({ type: 'read', feed: 2, item: 24, from: 22 })
    expect(await feedOf(e, 2)).toMatchObject({ marker: 24, prevMarker: 22 })
  })

  test('unread from before the copy begins brings back all since', async () => {
    server.addFeed(3, { marker: 400 })
    server.addItems(3, 101, 400)
    server.page = 1000
    const e = await make('early', 5)
    await e.sync()
    await e.act({ type: 'unread', feed: 3, item: 200 })
    await vi.waitFor(async () => expect(await feedOf(e, 3)).toMatchObject({ marker: 199, unread: 201 }))
    expect((await e.window(3)).items.map(i => i.id)).toContain(200)
  })

  test('a feed opens at what is new, or where it is told', async () => {
    server.addItems(2, 31, 90)
    server.page = 1000
    const e = await make()
    await e.sync()
    const middle = async (at?: number) => (await e.window(2, at)).items.map(i => i.id)
    expect(await middle()).toContain(26)
    expect(await middle(80)).toEqual(expect.arrayContaining([75, 80, 90]))
    expect(await middle(999)).toEqual(await middle()) // it isn't in the copy
  })
})

describe('a restored server', () => {
  test('a new epoch rebuilds everything and drops changes that name items', async () => {
    const e = await make()
    await e.sync()
    await e.act({ type: 'marker', feed: 1, marker: 20, prev: 0 })
    await e.act({ type: 'save', item: 3 })
    await e.act({ type: 'mute', feed: 1, on: true })
    server.epoch = 'e2'
    server.items.clear()
    server.addItems(1, 1, 4)
    server.touch(2)
    await e.sync()
    expect(server.applied.map(o => o.type)).toEqual(['mute'])
    const s = await e.snapshot()
    expect(s.saved).toEqual([])
    expect(s.feeds.map(f => [f.id, f.marker, f.unread])).toEqual([[1, 0, 4], [2, 25, 0]])
  })

  test('a phone ahead of the server rebuilds too', async () => {
    const e = await make()
    await e.sync()
    server.rev = 5
    server.page = 1000
    for (const m of [server.feeds, server.items]) for (const r of m.values()) r.rev = 3
    server.items.delete(20)
    server.touch(1)
    await e.sync()
    expect(await feedOf(e, 1)).toMatchObject({ unread: 19 })
  })
})

describe('reading', () => {
  test('a feed opens around the first unread item and pages both ways', async () => {
    server.addFeed(3, { marker: 200 })
    server.addItems(3, 101, 400)
    server.page = 1000
    const e = await make()
    await e.sync()
    const w = await e.window(3)
    expect(w.items[0].id).toBeLessThanOrEqual(201) // read context may still be on the server
    expect(w.hasOlder).toBe(true)
    expect(w.items.some(i => i.id === 201)).toBe(true)
    expect(w.items.length).toBeLessThanOrEqual(60)
    expect(w.hasNewer).toBe(true)
    const next = await e.newer(3, w.items.at(-1)!.id)
    expect(next.items[0].id).toBe(w.items.at(-1)!.id + 1)
    const old = await e.older(3, w.items[0].id)
    expect(old.items.at(-1)!.id).toBe(w.items[0].id - 1)
    expect(await e.idsAfter(3, 398)).toEqual([399, 400])
  })

  test('older items come from the server when the phone runs out', async () => {
    server.addFeed(3, { marker: 400 })
    server.addItems(3, 101, 400)
    server.page = 1000
    const e = await make()
    await e.sync()
    expect(await e.countItems(3)).toBe(50)
    const old = await e.older(3, 351)
    expect(old.items.map(i => i.id)).toEqual(Array.from({ length: 50 }, (_, i) => 301 + i))
    expect(old.hasOlder).toBe(true)
    server.mode = 'offline'
    expect((await e.older(3, 351)).items).toEqual([])
  })

  test('another device marking unread further back fills the gap', async () => {
    server.addFeed(3, { marker: 400 })
    server.addItems(3, 101, 400)
    server.page = 1000
    const e = await make()
    await e.sync()
    Object.assign(server.feeds.get(3)!, { marker: 300, markerAt: clock + 5 })
    server.touch(3)
    await e.sync()
    expect(await feedOf(e, 3)).toMatchObject({ unread: 100, marker: 300 })
    expect((await e.window(3)).items.some(i => i.id === 301)).toBe(true)
  })

  test('short posts arrive with their text', async () => {
    server.addItems(1, 31, 31, { textLen: 40 })
    const e = await make()
    await e.sync()
    const items = (await e.window(1)).items
    expect(items.find(i => i.id === 31)!.html).toBe('<p>b31</p>')
    expect(items.find(i => i.id === 20)!.html).toBeUndefined()
  })

  test('refresh streams results and ends with a sync', async () => {
    const e = await make()
    await e.refresh('manual')
    expect((await e.snapshot()).feeds).toHaveLength(2)
    expect((await e.snapshot()).status.refreshing).toBe(false)
  })
})

test('stats are asked for, and the last ones are kept for when there is no connection', async () => {
  const e = await make()
  expect(await e.stats()).toBeNull()
  server.mode = 'offline'
  expect(await e.freshStats()).toEqual({ error: 'offline' })
  server.mode = 'ok'
  expect(await e.freshStats()).toMatchObject({ days: 30 })
  server.mode = 'offline'
  await e.freshStats()
  expect(await e.stats()).toMatchObject({ days: 30 })
})

test('what sources link to is kept too', async () => {
  const e = await make()
  expect(await e.linked()).toBeNull()
  await e.freshLinked()
  server.mode = 'offline'
  expect(await e.freshLinked()).toEqual({ error: 'offline' })
  expect(await e.linked()).toEqual([{ site: 'blog.example', feeds: [1], posts: 2 }])
})
