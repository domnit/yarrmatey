// A small stand-in for the server, for engine tests only.
import type { Feed, Item, Saved, Section } from './types.ts'

type Row<T> = T & { rev: number }

export class FakeServer {
  epoch = 'e1'
  rev = 0
  feeds = new Map<number, Row<Feed>>()
  items = new Map<number, Row<Item>>()
  sections = new Map<string, Row<Section>>()
  saved = new Map<number, Row<Saved>>()
  applied: any[] = []
  seen = new Set<string>()
  mode: 'ok' | 'offline' | 'redirect' | 'drop-reply' | 'old' = 'ok'
  requests: string[] = []
  bodies: any[] = [] // of new subscriptions
  page = 7
  afterPage: (() => Promise<void>) | undefined // runs once a page has been made but not delivered

  addFeed(id: number, over: Partial<Feed> = {}) {
    this.feeds.set(id, { id, title: 'F' + id, marker: 0, markerAt: 0, prevMarker: 0, unread: 0, latestId: 0, oldestId: 0, ...over, rev: ++this.rev })
  }
  addItems(feed: number, from: number, to: number, over: Partial<Item> = {}) {
    for (let id = from; id <= to; id++) {
      this.items.set(id, { id, feed, title: 't' + id, html: `<p>b${id}</p>`, excerpt: 'x' + id, textLen: 900, published: 1000 + id, ...over, rev: ++this.rev })
    }
    this.touch(feed)
  }
  touch(id: number) {
    const f = this.feeds.get(id)!
    const own = [...this.items.values()].filter(i => i.feed === id && !i.removed).map(i => i.id)
    Object.assign(f, { unread: own.filter(i => i > f.marker).length, latestId: Math.max(0, ...own), oldestId: own.length ? Math.min(...own) : 0, rev: ++this.rev })
  }
  apply(op: any) {
    if (this.seen.has(op.id)) return
    this.seen.add(op.id)
    this.applied.push(op)
    const f = this.feeds.get(op.feed)
    if (op.type === 'marker' && f && op.at >= f.markerAt) { f.marker = op.marker; f.prevMarker = op.prev; f.markerAt = op.at; this.touch(op.feed) }
    if (op.type === 'mute' && f) { f.muted = op.on; this.touch(op.feed) }
    if (op.type === 'show' && f) { f.show = op.show; this.touch(op.feed) }
    if (op.type === 'trial' && f) { if (op.trial) f.trial = op.trial; else delete f.trial; this.touch(op.feed) }
    if (op.type === 'move' && f) { f.section = this.sections.has(op.section) ? op.section : ''; this.touch(op.feed) }
    if (op.type === 'section') this.sections.set(op.section, { id: op.section, name: op.name, position: op.position ?? 0, collapsed: !!op.collapsed, rev: ++this.rev })
    if (op.type === 'unsave' && this.saved.has(op.item)) Object.assign(this.saved.get(op.item)!, { removedAt: op.at, rev: ++this.rev })
    if (op.type === 'place' && op.at >= (this.saved.get(op.item)?.placeAt ?? 0)) Object.assign(this.saved.get(op.item)!, { place: op.place, placeAt: op.at, rev: ++this.rev })
    if (op.type === 'save') this.saved.set(op.item, { ...(op.article ? { id: op.item, feed: 0, ...op.article } : this.items.get(op.item)!), feedTitle: 'F', savedAt: op.at, rev: ++this.rev })
  }
  fetch = async (url: string, init: RequestInit = {}): Promise<Response> => {
    this.requests.push(`${init.method ?? 'GET'} ${url}`)
    if (this.mode === 'offline') throw new TypeError('Failed to fetch')
    if (this.mode === 'redirect') return { type: 'opaqueredirect', status: 0, ok: false } as Response
    const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status })
    const h = new Headers(init.headers)
    const u = new URL(url, 'https://r.example')
    if (u.pathname === '/api/ops') {
      if (h.get('X-Epoch') && h.get('X-Epoch') !== this.epoch) return json({ error: 'epoch', epoch: this.epoch }, 409)
      for (const op of JSON.parse(init.body as string).ops) this.apply(op)
      if (this.mode === 'drop-reply') throw new TypeError('Failed to fetch')
      return json({ epoch: this.epoch, rejected: [] })
    }
    if (u.pathname.startsWith('/api/feeds/') && init.method === 'DELETE') {
      const f = this.feeds.get(Number(u.pathname.split('/')[3]))!
      f.deletedAt = 5
      this.touch(f.id)
      return json({ ok: true })
    }
    if (u.pathname === '/api/feeds') { this.bodies.push(JSON.parse(init.body as string)); return json({ id: 1 }) }
    if (u.pathname === '/api/linked') return json([{ site: 'blog.example', feeds: [1], posts: 2 }])
    if (u.pathname === '/api/stats') return json({ days: 30, first: 0, feeds: [], times: [] })
    if (u.pathname === '/api/refresh') return new Response('{"feed":1,"changed":true}\n{"done":true}\n')
    if (u.pathname === '/api/sync' && u.searchParams.has('feed')) {
      const own = [...this.items.values()].filter(i => i.feed === Number(u.searchParams.get('feed')) && i.id < Number(u.searchParams.get('before')) && !i.removed)
      return json({ items: own.sort((a, b) => a.id - b.id).slice(-50) })
    }
    if (u.pathname === '/api/sync') {
      if (this.mode === 'old') return json({ error: 'reload' }, 426)
      const since = Number(u.searchParams.get('since'))
      const all = [
        ...[...this.feeds.values()].map(v => ({ k: 'feeds', v })), ...[...this.sections.values()].map(v => ({ k: 'sections', v })),
        ...[...this.saved.values()].map(v => ({ k: 'saved', v })),
        ...[...this.items.values()].filter(i => {
          const f = this.feeds.get(i.feed)!
          return i.removed ? since > 0 : i.id > f.marker || i.id > f.latestId - 50
        }).map(v => ({ k: 'items', v })),
      ].filter(x => x.v.rev > since).sort((a, b) => a.v.rev - b.v.rev)
      const page = all.slice(0, this.page)
      const more = all.length > this.page
      const out: any = { epoch: this.epoch, rev: this.rev, next: more ? page.at(-1)!.v.rev : this.rev, more, lastRun: 9, app: { commit: 'c1' }, backup: { at: 7 }, feeds: [], sections: [], items: [], saved: [] }
      for (const { k, v } of page) out[k].push(v)
      const res = json(out)
      await this.afterPage?.()
      return res
    }
    return json({ error: 'not_found' }, 404)
  }
}
