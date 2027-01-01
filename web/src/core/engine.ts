// The phone's copy of the data. Runs in a worker. Everything on screen comes
// from here, and nothing here makes the screen wait for the network.
import { siteOf } from './links.ts'
import { done, openDB, range, STORES, tx, type Get } from './db.ts'
import { readTo, unreadFrom } from './unread.ts'
import { call, sendQueue, type Fetch, type Outcome } from './send.ts'
import type { App, Article, Backup, Candidate, Delta, Feed, Item, Linked, Op, OpBody, Saved, Section, Snapshot, Stats, Status, Window } from './types.ts'

export interface Options { fetch: Fetch; now: () => number; emit: (d: Delta) => void; dbName?: string; sendDelay?: number }

const KEEP = 50
const BEFORE = 10
const AFTER = 40
const PAGE = 50
const SECOND_THOUGHT = 60000 // ms; internal/store has the same number
const INLINE = 600 // posts shorter than this show in full
const DATA = ['feeds', 'sections', 'items', 'bodies', 'saved', 'queue', 'kv'] as const

interface Page { epoch: string; rev: number; next: number; more: boolean; lastRun: number; diskLow?: boolean; speaks?: boolean; app?: App; backup?: Backup; feeds: Feed[]; sections: Section[]; items: Item[]; saved: Saved[] }

const reversed = (s: Get, feed: number, before: number, n: number) =>
  new Promise<Item[]>((ok, no) => {
    const out: Item[] = []
    const r = s('items').index('feed').openCursor(IDBKeyRange.bound([feed, 0], [feed, before], false, true), 'prev')
    r.onerror = () => no(r.error)
    r.onsuccess = () => {
      const c = r.result
      if (!c || out.length === n) return ok(out.reverse())
      out.push(c.value)
      c.continue()
    }
  })

export class Engine {
  private db!: IDBDatabase
  private status: Status = { syncing: false, refreshing: false, signedOut: false, offline: false, notPrivate: false, reload: false, diskLow: false, speaks: false, lastRun: 0, app: { commit: '' }, backup: null, synced: false, queued: 0 }
  private running: Promise<void> | null = null
  private again = false
  private timer: ReturnType<typeof setTimeout> | undefined
  private refreshes = 0
  private opts: Options
  private lifted = new Map<number, { was: Saved; at: number }>() // taken out of Read later, in case of Undo

  constructor(opts: Options) {
    this.opts = opts
  }

  async open() {
    this.db = await openDB(this.opts.dbName ?? 'reader')
    await tx(this.db, ['kv', 'queue'], 'readonly', async s => {
      const [run, disk, speaks, app, backup, since, queued] = await Promise.all([
        done(s('kv').get('lastRun')), done(s('kv').get('diskLow')), done(s('kv').get('speaks')), done(s('kv').get('app')), done(s('kv').get('backup')), done(s('kv').get('since')), done(s('queue').count()),
      ])
      Object.assign(this.status, { lastRun: run ?? 0, diskLow: !!disk, speaks: !!speaks, app: app ?? this.status.app, backup: backup ?? null, synced: since !== undefined, queued })
    })
  }

  private setStatus(change: Partial<Status>) {
    const next = { ...this.status, ...change }
    if (JSON.stringify(next.app) === JSON.stringify(this.status.app)) next.app = this.status.app
    if (JSON.stringify(next.backup) === JSON.stringify(this.status.backup)) next.backup = this.status.backup
    if ((Object.keys(next) as (keyof Status)[]).every(k => next[k] === this.status[k])) return
    this.status = next
    this.opts.emit({ status: next })
  }

  snapshot(): Promise<Snapshot> {
    return tx(this.db, ['feeds', 'sections', 'saved', 'kv'], 'readonly', async s => {
      const [feeds, sections, saved, lastExport] = await Promise.all([
        done(s('feeds').getAll()) as Promise<Feed[]>, done(s('sections').getAll()) as Promise<Section[]>, this.savedIds(s),
        done(s('kv').get('lastExport')) as Promise<number | undefined>,
      ])
      return { feeds, sections, saved, status: this.status, lastExport: lastExport ?? 0 }
    })
  }

  private savedIds = async (s: Get) => (await done(s('saved').getAllKeys())) as number[]

  // --- Changes made here ---

  /** Applies a change to the copy and queues it. Returns the change's id, or
   *  nothing if it changes nothing. */
  async act(body: OpBody): Promise<string> {
    const id = crypto.randomUUID()
    const made = await tx(this.db, DATA, 'readwrite', async s => {
      const change = body.type === 'read' || body.type === 'unread' ? await this.settleOn(s, body) : body
      if (!change) return null
      const op = { ...change, id, at: this.opts.now() } as Op
      // Whoever made it saw how things were, so it's newer, whatever the clocks say.
      if (op.type === 'marker') op.at = Math.max(op.at, ((await done(s('feeds').get(op.feed))) as Feed | undefined)?.markerAt ?? 0)
      if (op.type === 'place') op.at = Math.max(op.at, ((await done(s('saved').get(op.item))) as Saved | undefined)?.placeAt ?? 0)
      const d = await this.apply(s, op)
      s('queue').add(op)
      const far = body.type === 'unread' && !(await done(s('items').getKey(body.item)))
      return { op, delta: d, far }
    })
    if (!made) return ''
    const { op, delta, far } = made
    this.opts.emit(delta)
    this.setStatus({ queued: this.status.queued + 1 })
    clearTimeout(this.timer)
    // Only the server has a post saved or put back from far back, so ask for it.
    const elsewhere = far || (op.type === 'save' && !delta.saved)
    this.timer = setTimeout(() => void (elsewhere ? this.sync() : this.flush()), this.opts.sendDelay ?? 1500)
    return op.id
  }

  /** Where the marker goes once a source is read up to a post, or unread from one on. */
  private async settleOn(s: Get, body: OpBody & { type: 'read' | 'unread' }): Promise<Omit<Op & { type: 'marker' }, 'id' | 'at'> | null> {
    const f = (await done(s('feeds').get(body.feed))) as Feed | undefined
    const now = f && (body.type === 'read' ? readTo(f, body.item, body.from) : unreadFrom(f, body.item))
    return now ? { type: 'marker', feed: body.feed, marker: now.marker, prev: now.prevMarker } : null
  }

  /** How many posts of a source are unread, of those the copy has. */
  private countUnread = (s: Get, f: Feed): Promise<number> => done(s('items').index('feed').count(range(f.id, f.marker)))

  /** The effect of a change on the copy, by the same rules as the server. */
  private async apply(s: Get, op: Op): Promise<Delta> {
    const edit = async (id: number, f: (x: Feed) => void): Promise<Delta> => {
      const feed = (await done(s('feeds').get(id))) as Feed | undefined
      if (!feed) return {}
      f(feed)
      s('feeds').put(feed)
      return { feeds: [feed] }
    }
    const sections = async (): Promise<Section[]> => (await done(s('sections').getAll())) as Section[]
    switch (op.type) {
      case 'marker': {
        const feed = (await done(s('feeds').get(op.feed))) as Feed | undefined
        if (!feed || op.at < feed.markerAt) return {}
        Object.assign(feed, { marker: op.marker, prevMarker: op.prev, markerAt: op.at })
        feed.unread = await this.countUnread(s, feed)
        s('feeds').put(feed)
        return { feeds: [feed] }
      }
      case 'save': {
        if (await done(s('saved').getKey(op.item))) return { saved: await this.savedIds(s) }
        const lifted = this.lifted.get(op.item)
        if (lifted && op.at - lifted.at <= SECOND_THOUGHT) {
          s('saved').put(lifted.was)
          return { saved: await this.savedIds(s) }
        }
        if (op.article) {
          s('saved').put({ id: op.item, feed: 0, ...op.article, feedTitle: siteOf(op.article.link), savedAt: op.at })
          return { saved: await this.savedIds(s) }
        }
        const item = ((await done(s('items').get(op.item))) as Item | undefined) ?? lifted?.was
        if (!item) return {}
        const [body, feed] = await Promise.all([done(s('bodies').get(op.item)), done(s('feeds').get(item.feed)) as Promise<Feed | undefined>])
        s('saved').put({ ...item, html: body?.html ?? item.html, feedTitle: feed?.name || feed?.title || lifted?.was.feedTitle || '', savedAt: op.at })
        return { saved: await this.savedIds(s) }
      }
      case 'unsave': {
        const was = (await done(s('saved').get(op.item))) as Saved | undefined
        if (was) this.lifted.set(op.item, { was, at: op.at })
        s('saved').delete(op.item)
        return { saved: await this.savedIds(s) }
      }
      case 'place': {
        const was = (await done(s('saved').get(op.item))) as Saved | undefined
        if (!was || op.at < (was.placeAt ?? 0)) return {}
        s('saved').put({ ...was, place: op.place, placeAt: op.at })
        return { saved: await this.savedIds(s) }
      }
      case 'mute': return edit(op.feed, f => { f.muted = op.on })
      case 'private': return edit(op.feed, f => { f.private = op.on })
      case 'show': return edit(op.feed, f => { f.show = op.show })
      case 'rename': return edit(op.feed, f => { f.name = op.name.trim() })
      case 'move': {
        const known = await done(s('sections').getKey(op.section))
        return edit(op.feed, f => { f.section = known ? op.section : '' })
      }
      case 'unsubscribe': return edit(op.feed, f => { f.deletedAt = Math.floor(op.at / 1000) })
      case 'trial': return edit(op.feed, f => { if (op.trial) f.trial = op.trial; else delete f.trial })
      case 'restore': return edit(op.feed, f => { f.deletedAt = 0 })
      case 'section': {
        const old = (await done(s('sections').get(op.section))) as Section | undefined
        const name = op.name?.trim().slice(0, 100) || old?.name
        if (!name) return {}
        s('sections').put({ id: op.section, name, position: op.position ?? old?.position ?? 0, collapsed: op.collapsed ?? old?.collapsed ?? false })
        return { sections: await sections() }
      }
      case 'section_delete': {
        s('sections').delete(op.section)
        const feeds = ((await done(s('feeds').getAll())) as Feed[]).filter(f => f.section === op.section)
        for (const f of feeds) { f.section = ''; s('feeds').put(f) }
        return { sections: await sections(), feeds }
      }
      case 'event':
      case 'event_undo':
        return {} // only the server keeps these
    }
  }

  // --- Syncing ---

  /** Sends queued changes only, such as when the app goes to the background. */
  async flush(keepalive = false): Promise<Outcome> {
    clearTimeout(this.timer)
    const r = await sendQueue(this.db, this.opts.fetch, keepalive)
    await this.settle(r)
    if (r === 'epoch') void this.sync()
    return r
  }

  private async settle(r: Outcome) {
    const queued = await tx(this.db, ['queue'], 'readonly', s => done(s('queue').count()))
    this.setStatus({
      queued,
      ...(r === 'error' ? {} : { offline: r === 'offline', signedOut: r === 'signed_out', notPrivate: r === 'not_private' }),
    })
  }

  /** Brings the copy up to date. Calls made while one runs share one more. */
  sync(): Promise<void> {
    if (this.running) {
      this.again = true
      return this.running
    }
    this.running = (async () => {
      this.setStatus({ syncing: true })
      try {
        do {
          this.again = false
          await this.syncOnce()
        } while (this.again)
      } finally {
        this.running = null
        this.setStatus({ syncing: false })
      }
    })()
    return this.running
  }

  private async syncOnce() {
    let sent = await sendQueue(this.db, this.opts.fetch)
    if (sent === 'epoch') {
      await this.reset()
      sent = await sendQueue(this.db, this.opts.fetch)
    }
    if (sent !== 'ok' && sent !== 'error') return this.settle(sent)
    const touched = new Set<number>()
    for (let guard = 0; guard < 10000; guard++) {
      const { since, epoch, sent } = await tx(this.db, ['kv'], 'readonly', async s => {
        const [since, epoch, sent] = await Promise.all([done(s('kv').get('since')), done(s('kv').get('epoch')), done(s('kv').get('sent'))])
        return { since: (since ?? 0) as number, epoch: epoch as string | undefined, sent: sent as number | undefined }
      })
      const res = await call(this.opts.fetch, `/api/sync?since=${since}`, {}, epoch)
      if (typeof res === 'string') return this.settle(res)
      if (res.status === 426) return this.setStatus({ reload: true })
      if (res.status === 503) return this.settle('not_private')
      if (!res.ok) return this.settle('error')
      const page = (await res.json()) as Page
      if ((epoch && page.epoch !== epoch) || page.rev < since) {
        await this.reset()
        continue
      }
      if (await this.store(page, touched, sent) && !page.more) break
    }
    await this.backfill(touched)
    this.setStatus({ synced: true })
    await this.settle('ok')
  }

  /** Says false, and stores nothing, if changes reached the server while the
   *  page was on its way: they left the queue, and the page may not have them. */
  private async store(page: Page, touched: Set<number>, sent: number | undefined): Promise<boolean> {
    const delta: Delta = { remote: true }
    const fits = await tx(this.db, DATA, 'readwrite', async s => {
      if ((await done(s('kv').get('sent'))) !== sent) return false
      const changed = new Set<number>()
      for (const sec of page.sections) sec.deleted ? s('sections').delete(sec.id) : s('sections').put(sec)
      for (const x of page.saved) x.removedAt ? s('saved').delete(x.id) : s('saved').put(x)
      for (const f of page.feeds) {
        if (f.erased) {
          s('feeds').delete(f.id)
          await this.drop(s, f.id, Infinity)
          delta.reset = true
          continue
        }
        const old = (await done(s('feeds').get(f.id))) as Feed | undefined
        s('feeds').put({ ...f, latest: old?.latest })
        changed.add(f.id)
      }
      for (const { html, ...it } of page.items) {
        changed.add(it.feed)
        if (it.removed) {
          s('items').delete(it.id)
          s('bodies').delete(it.id)
          continue
        }
        s('items').put(html !== undefined && (it.textLen ?? 0) < INLINE ? { ...it, html } : it)
        if (html !== undefined) s('bodies').put({ id: it.id, feed: it.feed, html })
      }
      // Anything still queued was done after what the server just described.
      const queued = (await done(s('queue').getAll())) as Op[]
      for (const op of queued) {
        if (op.type === 'event' || op.type === 'event_undo') continue
        const d = await this.apply(s, op)
        for (const f of d.feeds ?? []) changed.add(f.id)
      }
      delta.feeds = []
      for (const id of changed) {
        touched.add(id)
        const f = await this.summarize(s, id)
        if (f) delta.feeds.push(f)
      }
      if (page.sections.length || queued.some(o => o.type.startsWith('section'))) delta.sections = (await done(s('sections').getAll())) as Section[]
      if (page.saved.length) delta.saved = await this.savedIds(s)
      s('kv').put(page.epoch, 'epoch')
      s('kv').put(page.next, 'since')
      s('kv').put(page.lastRun, 'lastRun')
      s('kv').put(!!page.diskLow, 'diskLow')
      s('kv').put(!!page.speaks, 'speaks')
      if (page.app) s('kv').put(page.app, 'app')
      s('kv').put(page.backup ?? null, 'backup')
      return true
    })
    if (!fits) return false
    this.setStatus({ lastRun: page.lastRun, diskLow: !!page.diskLow, speaks: !!page.speaks, backup: page.backup ?? null, ...(page.app && { app: page.app }) })
    if (delta.feeds?.length || delta.sections || delta.saved || delta.reset) this.opts.emit(delta)
    return true
  }

  /** Recounts one source and lets go of items read long ago. */
  private async summarize(s: Get, id: number): Promise<Feed | null> {
    const f = (await done(s('feeds').get(id))) as Feed | undefined
    if (!f) return null
    const recent = await reversed(s, id, Infinity, KEEP)
    const last = recent.at(-1)
    if (last) f.latest = { title: last.title || last.excerpt || '', published: last.published ?? 0 }
    else delete f.latest
    f.unread = await this.countUnread(s, f)
    s('feeds').put(f)
    if (recent.length === KEEP) await this.drop(s, id, Math.min(recent[0].id - 1, f.marker, f.prevMarker))
    return f
  }

  private async drop(s: Get, feed: number, upTo: number) {
    if (upTo < 1) return
    for (const store of ['items', 'bodies'] as const) {
      const keys = await done(s(store).index('feed').getAllKeys(range(feed, 0, upTo)))
      for (const k of keys) s(store).delete(k)
    }
  }

  /** Another device may have marked unread further back than this copy goes. */
  private async backfill(ids: Set<number>) {
    for (const id of ids) {
      for (let n = 0; n < 100; n++) {
        const need = await tx(this.db, ['feeds', 'items'], 'readonly', async s => {
          const f = (await done(s('feeds').get(id))) as Feed | undefined
          const first = (await done(s('items').index('feed').getKey(range(id, 0)))) as number | undefined
          return f && !f.deletedAt && first && f.oldestId < first && f.marker < first - 1 ? { before: first, upTo: f.marker } : null
        })
        if (!need) break
        const got = await this.history(id, need.before)
        if (!got?.length) break
        const f = await tx(this.db, ['feeds', 'items', 'bodies'], 'readwrite', async s => {
          for (const { html, ...it } of got) {
            if (it.id <= need.upTo) continue
            s('items').put(it)
            s('bodies').put({ id: it.id, feed: id, html })
          }
          return this.summarize(s, id)
        })
        if (f) this.opts.emit({ feeds: [f], remote: true })
        if (got[0].id <= need.upTo) break
      }
    }
  }

  private async history(feed: number, before: number): Promise<Item[] | null> {
    const res = await call(this.opts.fetch, `/api/sync?feed=${feed}&before=${before}`)
    if (typeof res === 'string' || !res.ok) return null
    return ((await res.json()) as { items: Item[] }).items
  }

  /** Forgets everything the server will send again. */
  private async reset() {
    await tx(this.db, STORES, 'readwrite', async s => {
      for (const n of ['feeds', 'sections', 'items', 'bodies', 'saved'] as const) s(n).clear()
      for (const k of ['since', 'epoch', 'stats', 'linked']) s('kv').delete(k)
      const [keys, ops] = await Promise.all([done(s('queue').getAllKeys()), done(s('queue').getAll()) as Promise<Op[]>])
      ops.forEach((op, i) => {
        if (op.type === 'marker' || (op.type === 'save' && !op.article) || op.type === 'unsave' || (op.type === 'place' && op.item > 0)) s('queue').delete(keys[i])
      })
    })
    this.opts.emit({ reset: true, remote: true })
  }

  /** Asks the server to fetch, syncing as each source finishes. */
  async refresh(mode: 'open' | 'manual', feed?: number): Promise<void> {
    this.refreshes++
    this.setStatus({ refreshing: true })
    try {
      const res = await call(this.opts.fetch, '/api/refresh', { method: 'POST', body: JSON.stringify(feed ? { feed } : { mode }) })
      if (typeof res === 'string') return await this.settle(res)
      if (res.status === 503) return await this.settle('not_private')
      if (!res.ok || !res.body) return
      const reader = res.body.pipeThrough(new TextDecoderStream() as unknown as ReadableWritablePair<string, Uint8Array>).getReader()
      let rest = ''
      try {
        for (;;) {
          const { done: end, value } = await reader.read()
          if (end) break
          const lines = (rest + value).split('\n')
          rest = lines.pop()!
          if (lines.some(l => l.includes('"changed":true'))) void this.sync()
        }
      } catch { /* the connection dropped; the server carries on */ }
    } finally {
      await this.sync().catch(() => {})
      this.setStatus({ refreshing: --this.refreshes > 0 })
    }
  }

  // --- Reading ---

  /** Gives posts the text that's here. One that isn't stays without. */
  private async filled(s: Get, items: Item[], full: boolean): Promise<Item[]> {
    if (!full) return items
    return Promise.all(items.map(async i => (i.html !== undefined ? i : { ...i, html: (await done(s('bodies').get(i.id)))?.html as string | undefined })))
  }

  /** The same posts with their text. */
  fill = (items: Item[]): Promise<Item[]> => tx(this.db, ['bodies'], 'readonly', s => this.filled(s, items, true))

  /** About 50 items around one post, or else the first new one. `full` has their text too. */
  window(feed: number, at?: number, full = false): Promise<Window> {
    return tx(this.db, ['feeds', 'items', 'bodies'], 'readonly', async s => {
      const f = (await done(s('feeds').get(feed))) as Feed | undefined
      if (!f) return { items: [], hasOlder: false, hasNewer: false }
      if (at && !(await done(s('items').getKey(at)))) at = undefined // it's from before the copy begins
      const from = at ? at - 1 : f.marker
      const after = (await done(s('items').index('feed').getAll(range(feed, from), AFTER + 1))) as Item[]
      const earlier = await reversed(s, feed, from + 1, after.length ? BEFORE : BEFORE + AFTER)
      const items = [...earlier, ...after.slice(0, AFTER)]
      return { items: await this.filled(s, items, full), hasOlder: items.length > 0 && f.oldestId < items[0].id, hasNewer: after.length > AFTER }
    })
  }

  newer(feed: number, after: number, full = false): Promise<Window> {
    return tx(this.db, ['items', 'bodies'], 'readonly', async s => {
      const items = (await done(s('items').index('feed').getAll(range(feed, after), PAGE + 1))) as Item[]
      return { items: await this.filled(s, items.slice(0, PAGE), full), hasOlder: true, hasNewer: items.length > PAGE }
    })
  }

  /** Older items: from the copy, then from the server. */
  async older(feed: number, before: number, full = false): Promise<Window> {
    const local = await tx(this.db, ['items', 'feeds', 'bodies'], 'readonly', async s => {
      const [items, f] = await Promise.all([reversed(s, feed, before, PAGE), done(s('feeds').get(feed)) as Promise<Feed | undefined>])
      return { items: await this.filled(s, items, full), oldest: f?.oldestId ?? 0 }
    })
    const items = local.items.length ? local.items : ((await this.history(feed, before)) ?? [])
    return { items, hasOlder: items.length > 0 && items[0].id > local.oldest, hasNewer: true }
  }

  text = (id: number) =>
    tx(this.db, ['bodies', 'saved'], 'readonly', async s => {
      const [b, v] = await Promise.all([done(s('bodies').get(id)), done(s('saved').get(id)) as Promise<Saved | undefined>])
      return (b?.html ?? v?.html) as string | undefined
    })

  async body(feed: number, id: number): Promise<string | null> {
    const local = await this.text(id)
    if (local !== undefined) return local
    return (await this.history(feed, id + 1))?.find(i => i.id === id)?.html ?? null
  }

  /** Names what a post sounds like by its text, as internal/speak does, or '' if
   *  it isn't here. */
  async tag(id: number, made: string, otherwise?: string): Promise<string> {
    const html = (await this.text(id)) ?? otherwise
    if (html === undefined) return ''
    const sum = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(made + '\n' + html))
    return [...new Uint8Array(sum, 0, 8)].map(n => n.toString(16).padStart(2, '0')).join('')
  }

  idsAfter = (feed: number, after: number): Promise<number[]> =>
    tx(this.db, ['items'], 'readonly', async s => (await done(s('items').index('feed').getAllKeys(range(feed, after)))) as number[])

  /** Headlines for one Catch up card, oldest first like the feed itself: the
   *  first unread ones, or just the latest. */
  headlines = (feed: number, limit = 8): Promise<Item[]> =>
    tx(this.db, ['items', 'feeds'], 'readonly', async s => {
      const f = (await done(s('feeds').get(feed))) as Feed | undefined
      const unread = (await done(s('items').index('feed').getAll(range(feed, f?.marker ?? 0), limit))) as Item[]
      return unread.length ? unread : reversed(s, feed, Infinity, limit)
    })

  countItems = (feed: number) => tx(this.db, ['items'], 'readonly', s => done(s('items').index('feed').count(range(feed, 0))))

  savedList = (): Promise<Saved[]> =>
    tx(this.db, ['saved'], 'readonly', async s => ((await done(s('saved').getAll())) as Saved[]).sort((a, b) => b.savedAt - a.savedAt))

  setLastExport = (at: number) => tx(this.db, ['kv'], 'readwrite', async s => { s('kv').put(at, 'lastExport') })

  // --- Things only the server can do ---

  private async ask<T>(url: string, init: RequestInit): Promise<T | { error: string }> {
    const res = await call(this.opts.fetch, url, init)
    if (typeof res === 'string') return { error: res }
    const v = await res.json().catch(() => ({ error: 'internal' }))
    return res.ok || v.error ? v : { error: 'internal' }
  }

  // What only the server can add up. The last answer is kept, to show at once.
  private kept = <T>(key: string) => tx(this.db, ['kv'], 'readonly', async s => ((await done(s('kv').get(key))) ?? null) as T | null)
  private async fresh<T extends object>(key: string): Promise<T | { error: string }> {
    await this.flush() // what was just done counts too
    const v = await this.ask<T>('/api/' + key, {})
    if (!('error' in v)) await tx(this.db, ['kv'], 'readwrite', async s => { s('kv').put(v, key) })
    return v
  }

  stats = () => this.kept<Stats>('stats')
  freshStats = () => this.fresh<Stats>('stats')
  linked = () => this.kept<Linked[]>('linked')
  freshLinked = () => this.fresh<Linked[]>('linked')

  preview = (url: string) => this.ask<{ feeds: Candidate[]; error?: undefined }>('/api/feeds/preview', { method: 'POST', body: JSON.stringify({ url }) })

  article = (url: string) => this.ask<Article & { error?: undefined }>('/api/article', { method: 'POST', body: JSON.stringify({ url }) })

  async subscribe(url: string, title: string, section: string, days = 0): Promise<{ id: number; error?: undefined } | { error: string }> {
    await this.flush() // the section may be new too
    const r = await this.ask<{ id: number; error?: undefined }>('/api/feeds', { method: 'POST', body: JSON.stringify({ url, title, section, days }) })
    if (r.error === undefined) {
      await this.sync()
      void this.refresh('manual', r.id)
    }
    return r
  }

  async importList(text: string) {
    const r = await this.ask<{ added: number; existing: number; invalid: number; invalidNames: string[]; skipped: { sources: number; sections: number; levels: number }; error?: undefined }>('/api/opml', { method: 'POST', body: text })
    if (r.error === undefined) await this.sync()
    return r
  }

  async exportFile(backup: boolean): Promise<Blob | { error: string }> {
    const res = await call(this.opts.fetch, '/api/opml' + (backup ? '?backup=1' : ''))
    if (typeof res === 'string') return { error: res }
    return res.ok ? res.blob() : { error: 'internal' }
  }
}
