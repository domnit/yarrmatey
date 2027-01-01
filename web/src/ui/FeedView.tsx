import { Fragment } from 'preact'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { errorText } from '../core/format.ts'
import { nextSource } from '../core/order.ts'
import { into, turns, UNDER } from '../core/passed.ts'
import { answer, asking } from '../core/trial.ts'
import { nameOf, type Item } from '../core/types.ts'
import { isUnread } from '../core/unread.ts'
import { ABOVE, postKeys, spaceUnder, useCurrent } from './current.ts'
import { feedMenu, nextFeed, settings } from './feedactions.tsx'
import { atEnd, LIFT, SETTLE, useLift, useSwipe } from './gestures.ts'
import { tip, useKeys } from './keys.ts'
import { Header, Hint, Icon, IconButton, itemChoices, itemMenu, save, SiteIcon, takeBack, undo, type MenuItem } from './parts.tsx'
import { browsersOwn, ours, Post } from './Post.tsx'
import { backUp, lift } from './Layer.tsx'
import { notePlace } from './place.ts'
import { byFinger, useHold } from './hold.ts'
import { usePref } from './prefs.ts'
import { act, engine, feedWindow, full as startsFull, onFeeds, state, useStore } from './store.ts'
import { Ask, unanswer } from './Trial.tsx'
import { useWide } from './wide.ts'

const hint = <Hint left="save" />
const TURN = 12 // px it's scrolled one way before that means anything
/** Whether a post's title has gone off the top, which is where it starts being read. */
const begun = (a: HTMLElement, top: number) => a.querySelector('h3')!.getBoundingClientRect().bottom <= top
/** Whether the last post's end is in sight. */
const nearEnd = (list: HTMLElement) => atEnd(list) || list.scrollHeight - list.clientHeight - list.scrollTop < spaceUnder(list)

/** The line over the first post that's still unread, or under the last one once
 *  all are read. It lies on what parts the posts, so it moves on without moving
 *  them: it fades there and here. */
function UnreadLine({ on, end }: { on: boolean; end?: boolean }) {
  const [there, setThere] = useState(on)
  useEffect(() => {
    if (on) return setThere(true)
    const t = setTimeout(() => setThere(false), SETTLE)
    return () => clearTimeout(t)
  }, [on])
  return on || there ? <div class={'markline unreadline' + (on ? '' : ' gone')} role="separator" aria-hidden={!on}><span>{end ? 'All read' : 'Unread'}<Icon name={end ? 'check' : 'toDown'} /></span></div> : null
}

export function FeedView({ id, at, onLeave }: { id: number; at?: number; onLeave: (f: () => void) => void }) {
  const s = useStore()
  const feed = s.feeds.get(id)
  const desk = useWide()
  const box = useRef<HTMLDivElement>(null)
  const { cur, on, set: setCur, look: lookCur, go, find: article } = useCurrent(box)
  const onward = useRef(false) // j was pressed at the end of what's loaded
  const screen = useRef<HTMLDivElement>(null)
  const [items, setItems] = useState<Item[] | null>(null)
  usePref('posts')
  const wants = startsFull(id)
  const [full, setFull] = useState(wants) // whether its posts start open
  const loaded = useRef(items)
  loaded.current = items
  const [older, setOlder] = useState(false)
  const [newer, setNewer] = useState(false)
  const [fresh, setFresh] = useState(0)
  const [pulled, setPulled] = useState(0) // up to here it's grey while it's pulled this far, and read once it's let go
  const [line, setLine] = useState(feed?.marker ?? 0) // everything after this is new
  const from = useRef(line) // where what's read during this visit begins
  const [skipped, setSkipped] = useState<number[]>([]) // new posts it was opened past, or taken past
  const [aside, setAside] = useState(false) // the way back to them is out of the way
  const asked = useRef(feed && asking(feed) ? feed.trial : undefined).current // it stays once answered, for Undo
  const room = useRef(!!at || !!feed?.unread) // there's space to scroll on past the last post
  const limit = useRef(feed?.latestId ?? 0) // items past this wait behind the "new" button
  const busy = useRef({ older: null as Promise<void> | null, newer: false })
  const hold = useRef<{ height: number; top: number } | null>(null)
  const opened = useRef(false)
  const jump = useRef(0)
  const reach = useRef({
    first: Infinity, // the earliest post that has been on the screen; those before it weren't passed
    still: -1, // where the list was put; until it's anywhere else, nothing was scrolled
    unsent: 0, // it's read up to here
    later: null as { past: number; to: number } | null, // what was read after the skipped ones, for when they're read too
    again: new Set<number>(), // their titles were off the top before anything was scrolled there, so they have to show first
    way: 0, // where the list was when it last turned
    timer: undefined as ReturnType<typeof setTimeout> | undefined,
    over: false, // it was left for the next source, from its end
    room: Infinity, // how far it could be scrolled when it was put where it is
    run: null as number[] | null, // the last posts, which take turns from here to the end
    pull: 0, // how far it's pulled on past the end
  }).current

  const send = () => {
    const item = reach.unsent, f = state.feeds.get(id)
    reach.unsent = 0
    if (item && f) void act({ type: 'read', feed: id, item, from: from.current }, f.unread - between(f.marker, item))
  }
  /** How many posts there are after one, up to another. */
  const between = (after: number, to: number) => new Set([...skipped, ...(items ?? []).map(i => i.id)].filter(i => i > after && i <= to)).size
  /** Reads everything up to a post. */
  const read = (item: number) => {
    if (reach.later && item >= reach.later.past) {
      item = Math.max(item, reach.later.to)
      reach.later = null
    }
    if (!waits(item)) return
    reach.unsent = item
    if (reach.timer) return // a few at a time while it's moving
    send()
    reach.timer = setTimeout(() => { reach.timer = undefined; send() }, 250)
  }
  const waits = (i: number) => { const f = state.feeds.get(id); return !!f && isUnread(f, i) && i > reach.unsent }

  /** Unread from a post on. Nothing moves, but the line. */
  const putBack = (item: number) => {
    send() // what was read before this goes first
    const f = state.feeds.get(id), el = box.current!
    if (f) void act({ type: 'unread', feed: id, item }, f.unread + between(item - 1, f.marker))
    from.current = Math.min(from.current, item - 1)
    reach.later = null
    reach.run = null
    reach.room = el.scrollHeight - el.clientHeight - el.scrollTop
    reach.again = new Set(gone())
    setLine(item - 1)
  }
  /** Goes back to the first of the skipped ones. What was read after them is
   *  new again until they're read too. */
  const unskip = () => {
    const f = state.feeds.get(id), first = skipped[0], to = Math.max(f?.marker ?? 0, reach.unsent), past = skipped.at(-1)!
    if (to >= first) {
      putBack(first)
      if (to > past) reach.later = { past, to }
    } else setLine(first - 1)
    setSkipped([])
  }
  const toSkipped = async () => {
    const first = skipped[0], more: Item[] = []
    await busy.current.older
    let oldest = loaded.current![0].id
    busy.current.older = (async () => {
      while (oldest >= first) {
        const w = await engine.older(id, oldest, full)
        setOlder(w.hasOlder)
        if (!w.items.length) break
        more.unshift(...w.items)
        oldest = w.items[0].id
      }
    })()
    await busy.current.older
    busy.current.older = null
    if (!nowOpen.current) return
    unskip()
    jump.current = first
    setItems(now => [...more, ...now!])
  }
  /** The posts whose titles are off the top. */
  const gone = () => {
    const el = box.current!, { top } = el.getBoundingClientRect()
    return [...el.querySelectorAll<HTMLElement>('article')].filter(a => begun(a, top)).map(a => Number(a.dataset.item))
  }

  /** Reads a post once its title was scrolled off the top, however much of it is
   *  still to come. One that came in from above, end first, wasn't. Those whose
   *  titles still show at the end are read in order as it's scrolled on
   *  through the space there, or all at once by going to the next source from there (`over`). */
  const look = (over = false) => {
    const el = box.current
    if (!el || !opened.current) return
    makeRoom()
    const most = el.scrollHeight - el.clientHeight
    if (reach.still !== -1) reach.room = Math.max(reach.room, most - reach.still) // it may have grown since
    if (reach.still !== -1 && Math.abs(el.scrollTop - reach.still) > 1) reach.still = -1
    const { top, bottom } = el.getBoundingClientRect()
    const showing: number[] = []
    let past = 0
    for (const a of el.querySelectorAll<HTMLElement>('article')) {
      const n = Number(a.dataset.item), b = a.getBoundingClientRect()
      if (b.top >= bottom) break
      const went = begun(a, top)
      if (b.bottom > top + UNDER) {
        if (n < reach.first) {
          reach.first = n
          if (went) reach.again.add(n)
        }
        showing.push(n)
      }
      if (!went) reach.again.delete(n)
      if (over ? b.bottom > top + UNDER : n >= reach.first && reach.still === -1 && went && !reach.again.has(n)) past = n
    }
    read(past)
    if (skipped.length && showing[0] <= skipped[0]) unskip()
    if (over || !items || newer || (reach.still !== -1 && !reach.pull)) return
    reach.room = Math.max(reach.room, most - el.scrollTop)
    const { x, whole } = into(atEnd(el) ? 0 : most - el.scrollTop, Math.min(spaceUnder(el), most), reach.room)
    if (!x && !reach.pull) reach.run = null
    else reach.run ??= showing.filter(waits)
    const run = reach.run ?? [], due = run.slice(0, turns(run.length, x, whole, reach.pull, LIFT)).at(-1) ?? 0
    if (!reach.pull) read(due)
    setPulled(reach.pull ? due : 0)
  }
  const ended = () => !!items && !newer && atEnd(box.current!)
  /** Puts the list somewhere, which isn't scrolling. */
  const put = (y: number) => {
    const el = box.current!, was = reach.still
    el.scrollTop = y
    if (was !== -1 || !opened.current) reach.still = el.scrollTop
    reach.way = el.scrollTop
  }
  /** Puts a post at the top, but none of the space at the end in sight. */
  const putAt = (a: HTMLElement) => {
    const el = box.current!, most = el.scrollHeight - el.clientHeight
    put(Math.min(a.offsetTop - ABOVE, most - spaceUnder(el)))
    reach.room = newer ? Infinity : most - el.scrollTop
    reach.run = null
  }
  /** One that scrolls at all has the whole space to scroll, not a few pixels
   *  of it, which would read the last posts at a slip. */
  const makeRoom = () => { const el = box.current!; if (el.scrollHeight > el.clientHeight) el.classList.add('scrolls') }
  const nowOpen = useRef(true)

  useEffect(() => {
    let live = true
    void Promise.all([at ? engine.window(id, at, full) : feedWindow(id), at && at > line ? engine.idsAfter(id, line) : []]).then(([w, after]) => {
      if (!live || !nowOpen.current) return
      setSkipped(after.filter(i => i < at!))
      setItems(w.items.filter(i => i.id <= limit.current))
      setOlder(w.hasOlder)
      setNewer(w.hasNewer)
    })
    const off = onFeeds(ids => {
      const past = limit.current // they may be shown before the answer comes
      if (ids.has(id)) void engine.idsAfter(id, past).then(n => live && past === limit.current && setFresh(n.length))
    })
    onLeave(() => {
      latest.current.look(reach.over)
      nowOpen.current = false
      clearTimeout(reach.timer)
      send()
    })
    return () => { live = false; off() }
  }, [])

  // Open at the "New" line, and keep still when older posts arrive above.
  useLayoutEffect(() => {
    const el = box.current!
    if (!items) return
    makeRoom()
    if (!opened.current) {
      const start = (at && el.querySelector<HTMLElement>(`[data-item="${at}"]`)) || el.querySelector<HTMLElement>('.newline')
      if (start) putAt(start)
      else put(el.scrollHeight)
      opened.current = true
      setCur(items.find(i => i.id === at)?.id ?? items.find(i => i.id > line)?.id ?? items.at(-1)?.id ?? 0)
      if (older && el.scrollTop < 400) loadOlder()
      look()
    } else if (hold.current) {
      put(hold.current.top + el.scrollHeight - hold.current.height)
      hold.current = null
    } else if (jump.current) {
      const a = el.querySelector<HTMLElement>(`[data-item="${jump.current}"]`)
      if (a) {
        opened.current = false
        putAt(a)
        opened.current = true
        setCur(jump.current)
      }
      jump.current = 0
      reach.first = Infinity // what it went over wasn't scrolled past
      look()
    }
    if (onward.current) { onward.current = false; step(1) }
    still.note()
    for (const a of el.querySelectorAll('article')) still.sizes.observe(a)
  }, [items])

  // Pictures that arrive above what's being read leave it where it is. Going
  // through `put`, that isn't taken for scrolling.
  const [still] = useState(() => ({
    el: null as Element | null, at: 0,
    /** How far down the list something is, whatever shows of it. */
    down(el: Element) {
      const a = el.closest<HTMLElement>('article')!
      return a.offsetTop + el.getBoundingClientRect().top - a.getBoundingClientRect().top
    },
    /** Remembers the piece at the top, and where it is. */
    note() {
      const top = box.current!.getBoundingClientRect().top + UNDER
      const shows = (e: Element) => e.getBoundingClientRect().bottom > top
      let at: Element | undefined = [...box.current!.querySelectorAll('article')].find(shows)
      // What else is in a post is beside its text, or sticks to the top. Before
      // its text is there, it's the post itself that stays.
      for (let next = at && [...at.querySelectorAll('.html, .body + .ends:not(.waiting *)')].find(shows); next; next = [...next.children].find(shows)) at = next
      this.el = at ?? null
      if (at) this.at = this.down(at)
    },
    sizes: new ResizeObserver(() => {
      if (!box.current) return
      if (still.el?.isConnected && opened.current) {
        const by = still.down(still.el) - still.at
        if (Math.abs(by) >= 1) put(box.current.scrollTop + by)
      }
      still.note()
    }),
  }))
  useEffect(() => () => still.sizes.disconnect(), [])

  // Asked for otherwise meanwhile, in the settings over it. Nothing changes under
  // whoever is reading, such as when it was asked for on another device.
  useEffect(() => {
    if (wants === full || !items || !screen.current!.closest('[inert]')) return
    let live = true
    void (wants ? engine.fill(items) : Promise.resolve(items)).then(all => {
      const el = box.current
      if (!live || !el || !nowOpen.current) return
      const html = new Map(all.map(i => [i.id, i])), { top } = el.getBoundingClientRect()
      const at = [...el.querySelectorAll<HTMLElement>('article')].find(a => a.getBoundingClientRect().bottom > top + UNDER)
      jump.current = Number(at?.dataset.item ?? 0)
      setFull(wants)
      setItems(now => now!.map(i => html.get(i.id) ?? i))
    })
    return () => { live = false }
  }, [wants, full, items])

  const loadOlder = () => {
    if (busy.current.older || !items?.length) return
    busy.current.older = engine.older(id, items[0].id, full).then(w => {
      busy.current.older = null
      setOlder(w.hasOlder)
      if (!w.items.length) return
      const el = box.current!
      hold.current = { height: el.scrollHeight, top: el.scrollTop }
      setItems(now => [...w.items, ...now!])
    })
  }
  const loadNewer = async (from: Item[], also?: () => void) => {
    if (busy.current.newer) return
    busy.current.newer = true
    const w = await engine.newer(id, from.at(-1)?.id ?? 0, full)
    busy.current.newer = false
    const add = w.items.filter(i => i.id <= limit.current)
    setNewer(w.hasNewer && add.length === w.items.length)
    if (!add.length) return
    also?.()
    setItems(now => [...now!, ...add.filter(i => i.id > (now!.at(-1)?.id ?? 0))])
  }
  const showFresh = async () => {
    const ids = await engine.idsAfter(id, limit.current)
    if (!ids.length || !items) return
    // Whatever is still unread before them is passed over, if none of it shows once it's there.
    const now = Math.max(state.feeds.get(id)?.marker ?? 0, reach.unsent), all = await engine.idsAfter(id, now)
    const pass = () => { setSkipped(was => [...new Set([...was, ...all.filter(i => i < ids[0])])]); setAside(false) }
    jump.current = ids[0]
    room.current = true
    limit.current = ids.at(-1)!
    setFresh(0)
    if (newer) for (let all = items; ;) { // finish the older pages first
      const w = await engine.newer(id, all.at(-1)!.id, full)
      all = [...all, ...w.items]
      if (!w.hasNewer) { setNewer(false); pass(); setItems(all); return }
    }
    await loadNewer(items, pass)
  }

  const frame = useRef(0)
  const onScroll = () => {
    if (frame.current) return
    frame.current = requestAnimationFrame(() => {
      frame.current = 0
      const el = box.current
      if (!el) return
      const by = el.scrollTop - reach.way
      if (nearEnd(el) || by < -TURN) setAside(false)
      else if (by > TURN) setAside(true)
      if (Math.abs(by) > TURN) reach.way = el.scrollTop
      look()
      lookCur()
      still.note()
      if (older && el.scrollTop < 800) loadOlder()
      if (newer && el.scrollHeight - el.scrollTop - el.clientHeight < 1200) void loadNewer(items!)
    })
  }

  useLift(box, d => {
    lift(box.current!, d)
    reach.pull = d
    look()
  }, () => {
    read(reach.run?.at(-1) ?? 0)
    backUp(box.current!)
  }, ended)
  const find = (el: HTMLElement) => items?.find(i => i.id === Number(el.dataset.item))
  useSwipe(screen, (side, start) => {
    if (side === 'right') { setAside(false); return null } // the whole screen's
    const a = start.closest<HTMLElement>('article')
    const item = a && find(a)
    return item ? { el: a.querySelector<HTMLElement>('.post')!, label: s.saved.has(item.id) ? 'Remove' : 'Read later', commit: () => save(item, 'feed', pass) } : null
  })

  const turn = (item: Item): MenuItem | undefined => {
    if (waits(item.id)) return
    return {
      key: 'u', label: 'Mark unread from here',
      run: () => {
        send()
        const was = state.feeds.get(id)!, there = line, began = from.current
        putBack(item.id)
        undo('Marked unread from here', () => {
          const now = state.feeds.get(id)!
          if (now.marker < was.marker) void act({ type: 'marker', feed: id, marker: was.marker, prev: was.prevMarker }, was.unread)
          from.current = began
          if (nowOpen.current) setLine(there)
        })
      },
    }
  }
  const pass = (item: Item) => { notePlace(box.current!, item.id); read(item.id) }
  const latest = useRef({ look, turn, pass })
  latest.current = { look, turn, pass }
  useHold(box, start => {
    const a = start.closest<HTMLElement>('article'), item = a && !browsersOwn(start) && find(a)
    return item ? itemChoices(item, 'feed', turn(item), pass) : null
  })
  /** On to the next post, which reads this one, or back to the one before. */
  const step = (way: 1 | -1) => {
    if (!items?.length) return
    const at = items.findIndex(i => i.id === cur), to = items[at + way]
    if (way > 0 && at >= 0) read(cur)
    if (to) return go(to.id)
    if (way < 0) return
    if (newer) { onward.current = true; void loadNewer(items) }
    else if (fresh) void showFresh()
    else nextFeed(1)
  }
  const item = items?.find(i => i.id === cur)
  useKeys(screen, () => ({
    ...postKeys(article(cur), item, pass),
    j: () => step(1), k: () => step(-1), m: () => screen.current!.querySelector<HTMLElement>('.bar h1 + .icon')!.click(),
    Enter: () => article(cur)?.querySelector<HTMLElement>('.more')?.click(),
    s: !!item && (() => save(item, 'feed', pass)), u: item && turn(item)?.run, b: skipped.length > 0 && (() => void toSkipped()),
    undo: !!asked && (() => { if (!takeBack() && feed && answer(feed)) unanswer(id, asked) }),
  }))
  const actions = useRef({
    opened: () => void act({ type: 'event', feed: id, action: 'opened', screen: 'feed' }),
    menu: (item: Item) => itemMenu(item, 'feed', latest.current.turn(item), latest.current.pass),
    save: (item: Item) => save(item, 'feed', latest.current.pass),
    turn: (item: Item) => latest.current.turn(item)?.run(),
  }).current

  if (!feed) return <><Header title="" /><p class="empty">This source is gone.</p></>
  // Opened at one post, the first new one may still be among those above to load.
  const fresher = items?.findIndex(i => i.id > line) ?? -1
  const first = fresher > 0 || !older || !at ? items?.[fresher]?.id : undefined
  // Where it would be on the New line, that says it already.
  const ahead = items?.find(i => isUnread(feed, i.id) && i.id > pulled)?.id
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
          <Fragment key={i.id + (full ? ' full' : '')}>
            <UnreadLine on={i.id === ahead && i.id !== first && i !== items[0]} />
            {i.id === first && <div class="markline newline" role="separator"><span>New<Icon name="toDown" /></span></div>}
            <Post item={i} start={i.id === at} full={full} unread={isUnread(feed, i.id) && i.id > pulled} saved={s.saved.has(i.id)} hint={hint} onOpened={actions.opened} onMenu={actions.menu}
              desk={desk} cur={on ? i.id === cur : undefined} onSave={actions.save} onTurn={actions.turn} />
          </Fragment>
        ))}
        {!!items?.length && <UnreadLine end on={!ahead && !newer && !fresh} />}
        {room.current && !!items?.length && !newer && <div class="room" />}
        {asked && items && !newer && <Ask feed={feed} was={asked} inside />}
        {next && <button type="button" class="nextup" onClick={() => { reach.over = true; nextFeed(1) }}><SiteIcon feed={next} /><strong class="name">{nameOf(next)}</strong><span class="count">{next.unread}</span></button>}
      </div>
      <div class="floats">
        {skipped.length > 0 && <button type="button" class={'skipped' + (aside && !desk ? ' aside' : '')} title={tip('Back to what was skipped', 'b')} onClick={() => void toSkipped()}><Icon name="toUp" />{skipped.length} skipped</button>}
        {fresh > 0 && <button type="button" class="fresh" onClick={() => void showFresh()}>{fresh} new<Icon name="toDown" /></button>}
      </div>
    </div>
  )
}
