import { Fragment } from 'preact'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { errorText } from '../core/format.ts'
import { nextSource } from '../core/order.ts'
import { answer, asking } from '../core/trial.ts'
import { nameOf, type Item } from '../core/types.ts'
import { isUnread } from '../core/unread.ts'
import { postKeys, useCurrent } from './current.ts'
import { feedMenu, nextFeed, settings } from './feedactions.tsx'
import { atEnd, useLift, useSwipe } from './gestures.ts'
import { useKeys } from './keys.ts'
import { Header, Hint, IconButton, itemChoices, itemMenu, save, SiteIcon, takeBack, type MenuItem } from './parts.tsx'
import { browsersOwn, ours, Post } from './Post.tsx'
import { backUp, lift } from './Layer.tsx'
import { byFinger, useHold } from './Ring.tsx'
import { act, engine, feedWindow, onFeeds, state, useStore } from './store.ts'
import { Ask, unanswer } from './Trial.tsx'
import { useWide } from './wide.ts'

const REST = 1000 // ms at the end before what shows there is read

const hint = <Hint left="save" />

export function FeedView({ id, at, onLeave }: { id: number; at?: number; onLeave: (f: () => void) => void }) {
  const s = useStore()
  const feed = s.feeds.get(id)
  const desk = useWide()
  const box = useRef<HTMLDivElement>(null)
  const { cur, on, set: setCur, look: lookCur, go, find: article } = useCurrent(box)
  const onward = useRef(false) // j was pressed at the end of what's loaded
  const screen = useRef<HTMLDivElement>(null)
  const [items, setItems] = useState<Item[] | null>(null)
  const [older, setOlder] = useState(false)
  const [newer, setNewer] = useState(false)
  const [fresh, setFresh] = useState(0)
  const from = useRef(feed?.marker ?? 0).current // everything after this is new
  const asked = useRef(feed && asking(feed) ? feed.trial : undefined).current // it stays once answered, for Undo
  const limit = useRef(feed?.latestId ?? 0) // items past this wait behind the "new" button
  const busy = useRef({ older: false, newer: false })
  const hold = useRef<{ height: number; top: number } | null>(null)
  const opened = useRef(false)
  const jump = useRef(0)
  const reach = useRef({
    first: Infinity, // the earliest post that has been on the screen; those before it weren't passed
    still: -1, // where the list was put; until it's anywhere else, nothing was scrolled
    done: new Set<number>(), // read during this visit
    asked: new Set<number>(), // put back by hand, so scrolling leaves them alone
    unsent: [] as number[],
    timer: undefined as ReturnType<typeof setTimeout> | undefined,
    rest: undefined as ReturnType<typeof setTimeout> | undefined,
  }).current

  const send = () => {
    if (reach.unsent.length) void act({ type: 'read', feed: id, items: reach.unsent.splice(0), from })
  }
  const read = (ids: number[]) => {
    const f = state.feeds.get(id)
    const add = f ? ids.filter(i => isUnread(f, i) && !reach.done.has(i) && !reach.asked.has(i)) : []
    if (!add.length) return
    for (const i of add) reach.done.add(i)
    reach.unsent.push(...add)
    if (reach.timer) return // a few at a time while it's moving
    send()
    reach.timer = setTimeout(() => { reach.timer = undefined; send() }, 250)
  }

  /** Reads what has been scrolled past: its title is gone off the top, and at
   *  most half a screen of it is left. What's on the screen at the very end
   *  can't go any further, so it's read after a moment there, or on leaving
   *  from there. */
  const look = (leaving = false, rested = false) => {
    const el = box.current
    if (!el || !opened.current) return
    if (reach.still !== -1 && Math.abs(el.scrollTop - reach.still) > 1) reach.still = -1
    const { top, bottom } = el.getBoundingClientRect()
    const here = ended(), end = here && (leaving ? reach.still === -1 : rested)
    if (!here || leaving) { clearTimeout(reach.rest); reach.rest = undefined }
    else reach.rest ??= setTimeout(() => { reach.rest = undefined; if (nowOpen.current) latest.current(false, true) }, REST)
    const past: number[] = []
    for (const a of el.querySelectorAll<HTMLElement>('article')) {
      const n = Number(a.dataset.item), b = a.getBoundingClientRect()
      if (b.top >= bottom) break
      if (b.bottom > top) {
        reach.first = Math.min(reach.first, n)
        if (end) past.push(n)
      }
      if (n >= reach.first && reach.still === -1 && b.bottom <= (top + bottom) / 2 && a.querySelector('h3')!.getBoundingClientRect().bottom <= top) past.push(n)
    }
    read(past)
  }
  const ended = () => !!items && !newer && atEnd(box.current!)
  /** Puts the list somewhere, which isn't scrolling. */
  const put = (y: number) => {
    const el = box.current!, was = reach.still
    el.scrollTop = y
    if (was !== -1 || !opened.current) reach.still = el.scrollTop
  }
  const nowOpen = useRef(true)

  useEffect(() => {
    let live = true
    void (at ? engine.window(id, at) : feedWindow(id)).then(w => {
      if (!live || !nowOpen.current) return
      setItems(w.items.filter(i => i.id <= limit.current))
      setOlder(w.hasOlder)
      setNewer(w.hasNewer)
      if (at) read([at])
    })
    const off = onFeeds(ids => {
      const past = limit.current // they may be shown before the answer comes
      if (ids.has(id)) void engine.idsAfter(id, past).then(n => live && past === limit.current && setFresh(n.length))
    })
    onLeave(() => {
      latest.current(true)
      nowOpen.current = false
      clearTimeout(reach.timer)
      send()
    })
    return () => { live = false; off() }
  }, [])

  // Open at the "New" line, or the first post kept unread, and keep still when older posts arrive above.
  useLayoutEffect(() => {
    const el = box.current!
    if (!items) return
    if (!opened.current) {
      const line = (at && el.querySelector<HTMLElement>(`[data-item="${at}"]`)) || el.querySelector<HTMLElement>('.newline') || el.querySelector<HTMLElement>('article.unread')
      put(line ? line.offsetTop - 8 : el.scrollHeight)
      opened.current = true
      setCur(at ?? items.find(i => i.id > from || isUnread(feed!, i.id))?.id ?? items.at(-1)?.id ?? 0)
      if (older && el.scrollTop < 400) loadOlder()
      look()
    } else if (hold.current) {
      put(hold.current.top + el.scrollHeight - hold.current.height)
      hold.current = null
    } else if (jump.current) {
      const a = el.querySelector<HTMLElement>(`[data-item="${jump.current}"]`)
      if (a) {
        reach.first = jump.current // what it jumps over wasn't read
        opened.current = false
        put(a.offsetTop - 8)
        opened.current = true
        setCur(jump.current)
      }
      jump.current = 0
      look()
    }
    if (onward.current) { onward.current = false; step(1) }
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
      lookCur()
      if (older && el.scrollTop < 800) loadOlder()
      if (newer && el.scrollHeight - el.scrollTop - el.clientHeight < 1200) void loadNewer(items!)
    })
  }

  useLift(box, d => lift(box.current!, d), () => {
    reach.still = -1 // past the end counts as scrolling
    backUp(box.current!)
  }, ended)
  const find = (el: HTMLElement) => items?.find(i => i.id === Number(el.dataset.item))
  useSwipe(screen, (side, start) => {
    if (side === 'right') return null // the whole screen's
    const a = start.closest<HTMLElement>('article')
    const item = a && find(a)
    return item ? { el: a.querySelector<HTMLElement>('.post')!, label: s.saved.has(item.id) ? 'Remove' : 'Read later', commit: () => save(item, 'feed') } : null
  })

  const latest = useRef(look)
  latest.current = look
  const turn = (item: Item): MenuItem => {
    const f = state.feeds.get(id)
    if (f && isUnread(f, item.id)) return { icon: 'check', key: 'u', label: 'Mark read', run: () => { reach.asked.delete(item.id); reach.done.delete(item.id); read([item.id]) } }
    return {
      icon: 'unread', key: 'u', label: 'Mark unread',
      run: () => {
        reach.asked.add(item.id)
        send() // what was read before this goes first
        void act({ type: 'unread', feed: id, item: item.id })
      },
    }
  }
  useHold(box, start => {
    const a = start.closest<HTMLElement>('article'), item = a && !browsersOwn(start) && find(a)
    return item ? itemChoices(item, 'feed', turn(item)) : null
  })
  /** On to the next post, which reads this one, or back to the one before. */
  const step = (way: 1 | -1) => {
    if (!items?.length) return
    const at = items.findIndex(i => i.id === cur), to = items[at + way]
    if (way > 0 && at >= 0) read([cur])
    if (to) return go(to.id)
    if (way < 0) return
    if (newer) { onward.current = true; void loadNewer(items) }
    else if (fresh) void showFresh()
    else nextFeed(1)
  }
  const item = items?.find(i => i.id === cur)
  useKeys(screen, () => ({
    ...postKeys(article(cur), item),
    j: () => step(1), k: () => step(-1), m: () => screen.current!.querySelector<HTMLElement>('.bar h1 + .icon')!.click(),
    Enter: () => article(cur)?.querySelector<HTMLElement>('.more')?.click(),
    s: !!item && (() => save(item, 'feed')), u: !!item && (() => turn(item).run()),
    undo: !!asked && (() => { if (!takeBack() && feed && answer(feed)) unanswer(id, asked) }),
  }))
  const actions = useRef({
    read: (item: Item) => {
      read([item.id])
      void act({ type: 'event', feed: id, action: 'opened', screen: 'feed' })
    },
    menu: (item: Item) => itemMenu(item, 'feed', turn(item)),
    save: (item: Item) => save(item, 'feed'),
    turn: (item: Item) => turn(item).run(),
  }).current

  if (!feed) return <><Header title="" /><p class="empty">This source is gone.</p></>
  // Opened at one post, the first new one may still be among those above to load.
  const fresher = items?.findIndex(i => i.id > from) ?? -1
  const first = fresher > 0 || !older || !at ? items?.[fresher]?.id : undefined
  const next = desk && items && !newer ? s.feeds.get(nextSource(s.layout, s.feeds, id, 1)) : undefined
  return (
    <div class="screen" ref={screen}>
      <Header title={nameOf(feed)} onTitle={() => settings(id)}><IconButton icon="more" label="Source options" hotkey="m" onClick={() => feedMenu(id, 'feed')} /></Header>
      <div class="scroll feed" ref={box} onScroll={onScroll} onContextMenu={e => {
        const t = e.target as HTMLElement
        const a = t.closest<HTMLElement>('article')
        const item = a && find(a)
        if (item && ours(e)) { e.preventDefault(); if (!byFinger(e)) actions.menu(item) }
      }}>
        {items && !items.length && <p class="empty">{feed.error ? errorText(feed.error) : 'Nothing here yet.'}</p>}
        {items?.map(i => (
          <Fragment key={i.id}>
            {i.id === first && <div class="newline" role="separator"><span>New</span></div>}
            <Post item={i} start={i.id === at} unread={isUnread(feed, i.id)} saved={s.saved.has(i.id)} hint={hint} onRead={actions.read} onMenu={actions.menu}
              desk={desk} cur={on ? i.id === cur : undefined} onSave={actions.save} onTurn={actions.turn} />
          </Fragment>
        ))}
        {asked && items && !newer && <Ask feed={feed} was={asked} inside />}
        {next && <button type="button" class="nextup" onClick={() => nextFeed(1)}><SiteIcon feed={next} /><strong class="name">{nameOf(next)}</strong><span class="count">{next.unread}</span></button>}
      </div>
      {fresh > 0 && <button type="button" class="fresh" onClick={() => void showFresh()}>{fresh} new</button>}
    </div>
  )
}
