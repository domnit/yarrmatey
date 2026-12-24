import { Fragment } from 'preact'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { errorText } from '../core/format.ts'
import { nameOf, type Item, type Visit } from '../core/types.ts'
import { keepOffer, openVisit, see, setMarker } from '../core/visit.ts'
import { feedMenu, settings } from './feedactions.tsx'
import { usePull, useSwipe } from './gestures.ts'
import { Header, Hint, Icon, IconButton, itemChoices, itemMenu, save, mention, showBar, barNow, type MenuItem } from './parts.tsx'
import { browsersOwn, Post } from './Post.tsx'
import { byFinger, useHold } from './Ring.tsx'
import { learned, Tip } from './Tip.tsx'
import { act, engine, feedWindow, onFeeds, refreshed, useStore } from './store.ts'

const KEEP_BAR = 10000

const hint = <Hint left="save" />

/** Offers to put back what a visit didn't reach. */
export async function offerKeep(v: Visit) {
  const before = barNow()
  const ids = await engine.idsAfter(v.feed, v.seen)
  const offer = keepOffer(v, ids)
  const now = barNow()
  // Something done since has its own Undo, which this mustn't take the place of.
  if (!offer || (now && now !== before)) return void engine.setVisit(null)
  let used = false
  showBar({
    text: '', action: `Keep ${offer.count} unread`,
    run: () => { used = true; void act({ type: 'marker', feed: v.feed, marker: offer.marker, prev: v.from }, offer.count); void engine.setVisit(null) },
    done: () => { if (!used) void engine.setVisit(null) },
  }, KEEP_BAR)
}

export function FeedView({ id, at, onLeave }: { id: number; at?: number; onLeave: (f: () => void) => void }) {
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
  const marked = useRef(false) // read, because it was opened

  useEffect(() => {
    let live = true
    void feedWindow(id).then(w => {
      if (!live || !nowOpen.current) return
      setItems(w.items.filter(i => i.id <= limit.current))
      setOlder(w.hasOlder)
      setNewer(w.hasNewer)
      const v = visit.current
      if (v.to > v.from) {
        marked.current = true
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
      if (marked.current) void offerKeep(visit.current)
    })
    return () => { live = false; off() }
  }, [])

  // Open at the "New" line, and keep still when older posts arrive above.
  useLayoutEffect(() => {
    const el = box.current!
    if (!items) return
    if (!opened.current) {
      const line = (at && el.querySelector<HTMLElement>(`[data-item="${at}"]`)) || el.querySelector<HTMLElement>('.newline')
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

  const refresh = () => void refreshed(id).then(news => { if (!news) mention('No new posts') })
  usePull(box, 'up', refresh)
  const find = (el: HTMLElement) => items?.find(i => i.id === Number(el.dataset.item))
  useSwipe(screen, (side, start) => {
    if (side === 'right') return null // the whole screen's
    const a = start.closest<HTMLElement>('article')
    const item = a && find(a)
    return item ? { el: a.querySelector<HTMLElement>('.post')!, label: s.saved.has(item.id) ? 'Remove' : 'Read later', commit: () => { learned('feed'); save(item, 'feed') } } : null
  })

  const latest = useRef(look)
  latest.current = look
  const unreadFrom = (item: Item): MenuItem => ({
    icon: 'unread', label: 'Mark unread from here', short: 'Unread from here',
    run: () => {
      visit.current = setMarker(visit.current)
      void engine.setVisit(null)
      nowOpen.current = false
      void act({ type: 'marker', feed: id, marker: item.id - 1, prev: visit.current.from })
      showBar({ text: 'Unread from this post on' })
    },
  })
  useHold(box, start => {
    const a = start.closest<HTMLElement>('article'), item = a && !browsersOwn(start) && find(a)
    return item ? itemChoices(item, 'feed', unreadFrom(item)) : null
  })
  const actions = useRef({
    // Reading a post reaches it, however far below the screen it ends.
    read: (item: Item) => {
      visit.current = see(visit.current, item.id)
      void act({ type: 'event', feed: id, action: 'opened', screen: 'feed' })
      requestAnimationFrame(() => latest.current())
    },
    menu: (item: Item) => itemMenu(item, 'feed', unreadFrom(item)),
  }).current

  if (!feed) return <><Header title="" /><p class="empty">This source is gone.</p></>
  const line = visit.current.from
  const first = items?.find(i => i.id > line)?.id
  return (
    <div class="screen" ref={screen}>
      <Header title={nameOf(feed)} onTitle={() => settings(id)}><IconButton icon="more" label="Source options" onClick={() => feedMenu(id)} /></Header>
      <div class="pullbox">
      <div class="scroll feed" ref={box} onScroll={onScroll} onContextMenu={e => {
        const t = e.target as HTMLElement
        const a = t.closest<HTMLElement>('article')
        const item = a && find(a)
        if (item && !browsersOwn(t)) { e.preventDefault(); if (!byFinger(e)) actions.menu(item) }
      }}>
        {items && !items.length && <p class="empty">{feed.error ? errorText(feed.error) : 'Nothing here yet.'}</p>}
        {items?.map(i => (
          <Fragment key={i.id}>
            {i.id === first && <div class="newline" role="separator"><span>New</span></div>}
            <Post item={i} start={i.id === at} unread={i.id > line} saved={s.saved.has(i.id)} hint={hint} onRead={actions.read} onMenu={actions.menu} />
          </Fragment>
        ))}
        {items && !newer && (
          <button type="button" class="pull" onClick={refresh} disabled={s.status.refreshing}>
            {s.status.refreshing ? 'Checking…' : <><Icon name="up" /><span class="idle">Pull up to refresh</span><span class="ready">Let go to refresh</span></>}
          </button>
        )}
      </div>
      </div>
      {!!items?.length && <Tip name="feed">Swipe a post left to save it, or hold it for more. Swipe right to go back.</Tip>}
      {fresh > 0 && <button type="button" class="fresh" onClick={() => void showFresh()}>{fresh} new</button>}
    </div>
  )
}
