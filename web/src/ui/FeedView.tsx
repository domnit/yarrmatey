import { Fragment } from 'preact'
import { memo } from 'preact/compat'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { ago, errorText } from '../core/format.ts'
import { nameOf, type Item, type Visit } from '../core/types.ts'
import { keepOffer, openVisit, see, setMarker } from '../core/visit.ts'
import { ArticleView } from './ArticleView.tsx'
import { feedMenu, settings } from './feedactions.tsx'
import { usePull, useSwipe } from './gestures.ts'
import { Html } from './Html.tsx'
import { backAfterSwipe, push } from './nav.ts'
import { Header, IconButton, itemMenu, save, showBar } from './parts.tsx'
import { act, engine, feedWindow, onFeeds, useStore } from './store.ts'

const KEEP_BAR = 10000

/** Offers to put back what a visit didn't reach. */
export async function offerKeep(v: Visit) {
  const ids = await engine.idsAfter(v.feed, v.seen)
  const offer = keepOffer(v, ids)
  if (!offer) return void engine.setVisit(null)
  let used = false
  showBar({
    text: '', action: `Keep ${offer.count} unread`,
    run: () => { used = true; void act({ type: 'marker', feed: v.feed, marker: offer.marker, prev: v.from }); void engine.setVisit(null) },
    done: () => { if (!used) void engine.setVisit(null) },
  }, KEEP_BAR)
}

const Post = memo(function Post({ item, unread, saved, onOpen, onMenu }: { item: Item; unread: boolean; saved: boolean; onOpen: (i: Item) => void; onMenu: (i: Item) => void }) {
  const full = item.html !== undefined && (item.textLen ?? 0) < 600
  const open = (e: MouseEvent) => { if (!(e.target as HTMLElement).closest('a,button.icon')) onOpen(item) }
  return (
    <article class={'swipe' + (unread ? ' unread' : '')} data-item={item.id}>
      <span class="hint" aria-hidden="true"><b /><b>{saved ? 'Remove' : 'Read later'}</b></span>
      <div class="post" onClick={open}>
        <div class="text">
          <h3><button type="button" class="plain">{item.title || item.excerpt?.slice(0, 80) || 'Untitled'}</button></h3>
          <p class="meta"><time>{ago(item.published ?? 0)}</time>{item.author && <span>{item.author}</span>}{saved && <span>Saved</span>}{item.attachUrl && <span>Attachment</span>}</p>
          {full ? <Html html={item.html!} class="short" /> : item.title && item.excerpt && <p class="excerpt">{item.excerpt}</p>}
        </div>
        {item.thumbnail && !full && <Thumb src={item.thumbnail} />}
        <IconButton icon="more" label={`Options for ${item.title || 'this post'}`} onClick={() => onMenu(item)} />
      </div>
    </article>
  )
})

function Thumb({ src }: { src: string }) {
  const [ok, set] = useState(true)
  return <span class="thumb">{ok && <img src={src} alt="" width="72" height="72" loading="lazy" decoding="async" referrerpolicy="no-referrer" onError={() => set(false)} />}</span>
}

export function FeedView({ id, onLeave }: { id: number; onLeave: (f: () => void) => void }) {
  const s = useStore()
  const feed = s.feeds.get(id)
  const box = useRef<HTMLDivElement>(null)
  const screen = useRef<HTMLDivElement>(null)
  const [items, setItems] = useState<Item[] | null>(null)
  const [older, setOlder] = useState(false)
  const [newer, setNewer] = useState(false)
  const [fresh, setFresh] = useState(0)
  const visit = useRef<Visit>(null as unknown as Visit)
  const limit = useRef(0) // items past this wait behind the "new" button
  const busy = useRef({ older: false, newer: false })
  const hold = useRef<{ height: number; top: number } | null>(null)
  const opened = useRef(false)
  const jump = useRef(0)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  visit.current ??= openVisit(id, feed?.marker ?? 0, feed?.latestId ?? 0, 0)
  if (!limit.current) limit.current = visit.current.to

  // What's on screen counts as reached; past the end, it moves the marker.
  const look = () => {
    const el = box.current
    if (!el || !opened.current) return
    const bottom = el.getBoundingClientRect().bottom + 1
    let v = visit.current
    for (const a of el.querySelectorAll<HTMLElement>('article')) {
      const n = Number(a.dataset.item)
      if (n <= v.seen) continue
      if (a.getBoundingClientRect().bottom > bottom) break
      v = see(v, n)
    }
    if (v === visit.current) return
    const arrived = v.seen > v.to
    visit.current = arrived ? { ...v, to: v.seen } : v
    clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => { if (nowOpen.current) void engine.setVisit(visit.current) }, 300)
    if (arrived && !v.final) void act({ type: 'marker', feed: id, marker: v.seen, prev: v.from })
  }
  const nowOpen = useRef(true)

  useEffect(() => {
    let live = true
    void feedWindow(id).then(w => {
      if (!live) return
      setItems(w.items.filter(i => i.id <= limit.current))
      setOlder(w.hasOlder)
      setNewer(w.hasNewer)
      const v = visit.current
      if (v.to > v.from) {
        void act({ type: 'marker', feed: id, marker: v.to, prev: v.from })
        void engine.setVisit(v)
      }
    })
    const off = onFeeds(ids => {
      if (ids.has(id)) void engine.idsAfter(id, limit.current).then(n => live && setFresh(n.length))
    })
    onLeave(() => {
      nowOpen.current = false
      clearTimeout(saveTimer.current)
      void offerKeep(visit.current)
    })
    return () => { live = false; off() }
  }, [])

  // Open at the "New" line, and keep still when older posts arrive above.
  useLayoutEffect(() => {
    const el = box.current!
    if (!items) return
    if (!opened.current) {
      const line = el.querySelector<HTMLElement>('.newline')
      el.scrollTop = line ? line.offsetTop - 8 : el.scrollHeight
      opened.current = true
      if (older && el.scrollTop < 400) loadOlder()
      look()
    } else if (hold.current) {
      el.scrollTop = hold.current.top + el.scrollHeight - hold.current.height
      hold.current = null
    } else if (jump.current) {
      const a = el.querySelector<HTMLElement>(`[data-item="${jump.current}"]`)
      if (a) el.scrollTop = a.offsetTop - 8
      jump.current = 0
      look()
    }
  }, [items])

  const loadOlder = () => {
    if (busy.current.older || !items?.length) return
    busy.current.older = true
    void engine.older(id, items[0].id).then(w => {
      busy.current.older = false
      setOlder(w.hasOlder)
      if (!w.items.length) return
      const el = box.current!
      hold.current = { height: el.scrollHeight, top: el.scrollTop }
      setItems(now => [...w.items, ...now!])
    })
  }
  const loadNewer = async (from: Item[]) => {
    if (busy.current.newer) return
    busy.current.newer = true
    const w = await engine.newer(id, from.at(-1)?.id ?? 0)
    busy.current.newer = false
    const add = w.items.filter(i => i.id <= limit.current)
    setNewer(w.hasNewer && add.length === w.items.length)
    if (add.length) setItems(now => [...now!, ...add.filter(i => i.id > (now!.at(-1)?.id ?? 0))])
  }
  const showFresh = async () => {
    const ids = await engine.idsAfter(id, limit.current)
    if (!ids.length || !items) return
    jump.current = ids[0]
    limit.current = ids.at(-1)!
    setFresh(0)
    if (newer) for (let all = items; ;) { // finish the older pages first
      const w = await engine.newer(id, all.at(-1)!.id)
      all = [...all, ...w.items]
      if (!w.hasNewer) { setNewer(false); setItems(all); return }
    }
    await loadNewer(items)
  }

  const frame = useRef(0)
  const onScroll = () => {
    if (frame.current) return
    frame.current = requestAnimationFrame(() => {
      frame.current = 0
      const el = box.current
      if (!el) return
      look()
      if (older && el.scrollTop < 800) loadOlder()
      if (newer && el.scrollHeight - el.scrollTop - el.clientHeight < 1200) void loadNewer(items!)
    })
  }

  const refresh = () => void engine.refresh('manual', id)
  usePull(box, 'up', refresh)
  const find = (el: HTMLElement) => items?.find(i => i.id === Number(el.dataset.item))
  useSwipe(screen, (side, start) => {
    if (side === 'right') return { el: screen.current!.closest<HTMLElement>('.layer')!, leaves: true, commit: backAfterSwipe }
    const a = start.closest<HTMLElement>('article')
    const item = a && find(a)
    return item ? { el: a.querySelector<HTMLElement>('.post')!, commit: () => save(item, 'feed') } : null
  })

  const actions = useRef({
    open: (item: Item) => {
      void act({ type: 'event', feed: id, action: 'opened', screen: 'feed' })
      push(() => <ArticleView item={item} />)
    },
    menu: (item: Item) => itemMenu(item, 'feed', {
      label: 'Mark unread from here',
      run: () => {
        visit.current = setMarker(visit.current)
        void engine.setVisit(null)
        nowOpen.current = false
        void act({ type: 'marker', feed: id, marker: item.id - 1, prev: visit.current.from })
        showBar({ text: 'Unread from this post on' })
      },
    }),
  }).current

  if (!feed) return <><Header title="" /><p class="empty">This source is gone.</p></>
  const line = visit.current.from
  const first = items?.find(i => i.id > line)?.id
  return (
    <div class="screen" ref={screen}>
      <Header title={nameOf(feed)} onTitle={() => settings(id)}><IconButton icon="more" label="Source options" onClick={() => feedMenu(id)} /></Header>
      <div class="scroll feed" ref={box} onScroll={onScroll} onContextMenu={e => {
        const t = e.target as HTMLElement
        const a = t.closest<HTMLElement>('article')
        const item = a && find(a)
        if (item) { e.preventDefault(); actions.menu(item) }
      }}>
        {items && !items.length && <p class="empty">{feed.error ? errorText(feed.error) : 'Nothing here yet.'}</p>}
        {items?.map(i => (
          <Fragment key={i.id}>
            {i.id === first && <div class="newline" role="separator"><span>New</span></div>}
            <Post item={i} unread={i.id > line} saved={s.saved.has(i.id)} onOpen={actions.open} onMenu={actions.menu} />
          </Fragment>
        ))}
        {items && !newer && (
          <button type="button" class="pull" onClick={refresh} disabled={s.status.refreshing}>
            {s.status.refreshing ? 'Checking…' : <><span class="idle">Pull up to refresh</span><span class="ready">Let go to refresh</span></>}
          </button>
        )}
      </div>
      {fresh > 0 && <button type="button" class="fresh" onClick={() => void showFresh()}>{fresh} new</button>}
    </div>
  )
}
