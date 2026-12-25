import { memo } from 'preact/compat'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { catchUpOrder } from '../core/catchup.ts'
import { ago } from '../core/format.ts'
import type { Side } from '../core/swipe.ts'
import { nameOf, type Feed, type Item } from '../core/types.ts'
import { allRead, feedMenu, openFeed } from './feedactions.tsx'
import { atEnd, atTop, hold, reduced, release, rest, sign, SETTLE, useGrip, useSwipe } from './gestures.ts'
import { UNDO } from './KeyList.tsx'
import { tip, useKeyed, useKeys } from './keys.ts'
import { Header, Icon, itemChoices, itemMenu, showBar, SiteIcon, Smile, takeBack } from './parts.tsx'
import { setCard } from './nav.ts'
import { ours } from './Post.tsx'
import { byFinger, useHold } from './Ring.tsx'
import { act, engine, state, useStore } from './store.ts'

interface Choice { id: number; at: number; kind: 'read' | 'skipped' | 'opened' | 'browsed'; to?: Side; marker: number; prev: number; kept: number[]; unread: number; event?: Promise<string> }
interface Deck {
  ids: number[]
  at: number
  browse: boolean
  choices: Choice[]
  gone: number[] // places in ids whose cards are still leaving the display
}

const inSection = (section: string | undefined) => (f: Feed) => {
  if (section === undefined) return true
  const own = state.sections.some(s => s.id === f.section) ? f.section! : ''
  return own === section
}

function deal(section?: string): Deck {
  const feeds = [...state.feeds.values()].filter(inSection(section))
  let deck = catchUpOrder(feeds)
  const browse = !deck.length && section !== undefined
  if (browse) deck = catchUpOrder(feeds, true)
  return { ids: deck.map(f => f.id), at: 0, browse, choices: [], gone: [] }
}

/** Deals again before anything is decided. The card being looked at stays. */
function dealAgain(d: Deck, section?: string): Deck {
  const deck = deal(section), front = d.ids[d.at], f = state.feeds.get(front)
  if (!f || f.deletedAt || deck.browse !== d.browse || !(d.browse || f.unread)) return deck
  return { ...deck, ids: [front, ...deck.ids.filter(id => id !== front)] }
}

/** The next place in the deck, past any source handled somewhere else meanwhile. */
function following(d: Deck, at: number): number {
  for (at++; at < d.ids.length; at++) {
    const f = state.feeds.get(d.ids[at])
    if (f && (d.browse || f.unread)) break
  }
  return at
}

/** What's read of a source, to go back to. */
const reach = (f: Feed) => ({ marker: f.marker, prev: f.prevMarker, kept: f.kept ?? [], unread: f.unread })

const inFlight = new WeakMap<HTMLElement, Animation>()

/** Sends a card off the display, carrying on from wherever it is. */
function fly(el: HTMLElement, to: Side, speed: number, then: () => void) {
  const from = getComputedStyle(el).transform
  const x = (to === 'right' ? 1 : -1) * innerWidth
  const y = new DOMMatrixReadOnly(from).m42
  sign(el, to, 1)
  const left = innerWidth - Math.abs(new DOMMatrixReadOnly(from).m41)
  const a = el.animate([{ transform: from }, { transform: `translate3d(${x * 1.1}px,${y * 1.4}px,0) rotate(${to === 'right' ? 8 : -8}deg)` }], {
    duration: Math.max(120, Math.min(SETTLE, left / Math.max(0.1, Math.abs(speed)))), easing: 'cubic-bezier(.3,.3,.6,1)', fill: 'forwards',
  })
  inFlight.set(el, a)
  a.onfinish = then
}

/** Brings a card back from the side it left by. */
function comeBack(el: HTMLElement, side: Side) {
  const away = inFlight.get(el)
  const from = away ? getComputedStyle(el).transform : `translate3d(${side === 'right' ? 110 : -110}%,0,0) rotate(${side === 'right' ? 8 : -8}deg)`
  away?.cancel()
  inFlight.delete(el)
  sign(el, side, 1)
  rest({ el, host: el })
  if (!reduced.matches) el.animate([{ transform: from }, { transform: 'none' }], { duration: SETTLE, easing: 'cubic-bezier(.2,.8,.3,1)' })
}

/** A deck, and the source on its front card if that was opened and not yet decided. */
interface Kept { deck: Deck; visited?: { at: number; event?: Promise<string> } }
let whole: Kept | undefined // everything's, kept for coming back to

/** Everything, or one section; the same screen either way. */
export const CatchUp = memo(function CatchUp({ section, name, shown = true }: { section?: string; name?: string; shown?: boolean }) {
  const s = useStore()
  useKeyed()
  const [kept] = useState<Kept>(() => {
    if (section !== undefined) return { deck: deal(section) }
    whole ??= { deck: deal() }
    whole.deck = { ...whole.deck, gone: [] }
    return whole
  })
  const [deck, show] = useState(kept.deck)
  const setDeck = (to: (d: Deck) => Deck) => show(kept.deck = to(kept.deck))
  const box = useRef<HTMLDivElement>(null)
  const cards = useRef(new Map<number, HTMLElement>()).current
  const returning = useRef<{ at: number; side: Side } | null>(null)
  const reading = useRef(false) // a feed opened from here lies over it
  const over = deck.at >= deck.ids.length

  // A fresh deck on coming back to a finished one, or while none is under way.
  useEffect(() => { if (shown && over) setDeck(() => deal(section)) }, [shown])
  useEffect(() => { if (shown && !deck.choices.length && !reading.current) setDeck(d => dealAgain(d, section)) }, [shown, s.layout])

  const feed = s.feeds.get(deck.ids[deck.at])
  const behind = following(deck, deck.at)
  useEffect(() => setCard(section === undefined ? 'all' : 'section', feed?.id ?? 0), [feed?.id])

  const next = (c: Choice, speed = 0) => {
    showBar(null) // its Undo would be for something before this
    const el = cards.get(c.at)
    const leaves = c.to && el && !reduced.matches
    if (leaves) fly(el, c.to!, speed, () => setDeck(d => ({ ...d, gone: d.gone.filter(x => x !== c.at) })))
    release(cards.get(behind))
    setDeck(d => ({ ...d, at: following(d, c.at), choices: [...d.choices, c], gone: leaves ? [...d.gone, c.at] : d.gone }))
  }
  const opened = () => (kept.visited?.at === deck.at ? kept.visited.event : undefined)
  const choose = (kind: Choice['kind'], to: Side, speed?: number) => {
    if (!feed) return
    const c: Choice = { id: feed.id, at: deck.at, kind: deck.browse ? 'browsed' : kind, to, ...reach(feed) }
    if (!deck.browse) {
      if (kind === 'read') void act(allRead(feed))
      // Opened first, it counts as opened.
      c.event = opened() ?? act({ type: 'event', feed: feed.id, action: kind === 'read' ? 'marked read' : 'skipped', screen: 'catchup' })
    }
    next(c, speed)
  }
  const open = (item?: Item) => {
    if (!feed) return
    const c: Choice = { id: feed.id, at: deck.at, kind: 'opened', ...reach(feed) }
    if (!deck.browse) c.event = opened() ?? act({ type: 'event', feed: feed.id, action: 'opened', screen: 'catchup' })
    reading.current = true
    openFeed(feed.id, 'catchup', () => {
      reading.current = false
      // With posts left, the card stays, to mark them read or skip them.
      if (!deck.browse && state.feeds.get(feed.id)?.unread) kept.visited = { at: deck.at, event: c.event }
      else next(c)
    }, item?.id)
  }
  const undo = () => {
    const c = deck.choices.at(-1)
    if (!c) return
    if (c.kind === 'read' || c.kind === 'opened') void act({ type: 'marker', feed: c.id, marker: c.marker, prev: c.prev, kept: c.kept }, c.unread)
    showBar(null)
    kept.visited = undefined
    void c.event?.then(event => act({ type: 'event_undo', feed: c.id, event }))
    if (c.to) returning.current = { at: c.at, side: c.to }
    setDeck(d => ({ ...d, at: c.at, choices: d.choices.slice(0, -1), gone: d.gone.filter(x => x !== c.at) }))
  }
  useLayoutEffect(() => {
    const r = returning.current, el = r && cards.get(r.at)
    returning.current = null
    if (el) comeBack(el, r.side)
  }, [deck.at])

  // The card may still be on its way back when a finger lands where it's going.
  useSwipe(box, side => {
    const el = cards.get(deck.at)
    if (!el || !feed) return null
    return {
      el, host: el, free: true,
      // The next card comes forward as this one goes.
      paint: (_, p) => (p ? hold(cards.get(behind), `translate3d(0,${10 - 10 * p}px,0) scale(${0.95 + 0.05 * p})`) : release(cards.get(behind))),
      commit: speed => { choose(side === 'right' ? 'read' : 'skipped', side, speed); return true },
    }
  }, (start, way) => {
    const text = start.closest<HTMLElement>('.card')?.querySelector<HTMLElement>('.scroll')
    return !!text && (way === 'down' ? atTop(text) : atEnd(text))
  }, true)

  /** Moves among the headlines, from the source's name above them. */
  const line = (way: 1 | -1) => {
    const all = [...box.current!.querySelectorAll<HTMLElement>(':is(.card.front, .end) button')], at = all.indexOf(document.activeElement as HTMLElement)
    ;(all[at < 0 ? (way > 0 && feed ? 1 : 0) : at + way] ?? all[at] ?? all[0])?.focus()
  }
  useKeys(box, () => ({
    ArrowRight: () => choose('read', 'right'), ArrowLeft: () => choose('skipped', 'left'),
    ArrowDown: () => line(1), ArrowUp: () => line(-1), j: () => line(1), k: () => line(-1),
    Enter: () => open(), m: !!feed && (() => feedMenu(feed.id, 'card')), undo: () => { if (!takeBack()) undo() },
  }))

  const skipped = deck.choices.filter(c => c.kind === 'skipped').map(c => s.feeds.get(c.id)).filter((f): f is Feed => !!f)
  return (
    <div class="screen stack">
      <Header title={name ?? 'Catch up'} />
      <div class="deckbar">
        <span>{!over && deck.ids.length > 0 && `${deck.at + 1} of ${deck.ids.length}`}</span>
        <button type="button" class="link" title={tip('Undo', UNDO)} onClick={undo} disabled={!deck.choices.length}>Undo</button>
      </div>
      <div class="deck" ref={box}>
        {!feed && (
          <div class="scroll end">
            <div class="empty"><Smile /><p>{s.status.lastRun ? `You’re caught up. Last checked ${ago(s.status.lastRun) === 'now' ? 'just now' : ago(s.status.lastRun) + ' ago'}.` : 'You’re caught up.'}</p></div>
            {skipped.length > 0 && (
              <>
                <h2>Skipped</h2>
                <ul>{skipped.map(f => (
                  <li key={f.id}><button type="button" class="main" onClick={() => openFeed(f.id)}><SiteIcon feed={f} /><span class="name">{nameOf(f)}</span>{f.unread > 0 && <span class="count">{f.unread}</span>}</button></li>
                ))}</ul>
              </>
            )}
          </div>
        )}
        {/* In deck order, so a card keeps its element as it moves up the pile. */}
        {[...deck.gone, deck.at, behind].sort((a, b) => a - b).map(at => {
          const f = s.feeds.get(deck.ids[at])
          const role = at === deck.at ? 'front' : at === behind ? 'next' : 'gone'
          return f && (
            <div key={f.id + ':' + at} class={'card ' + role} inert={role !== 'front'} ref={el => { if (el) cards.set(at, el); else cards.delete(at) }}>
              <Card feed={f} open={open} browse={deck.browse} gone={role === 'gone'} />
            </div>
          )
        })}
      </div>
      {feed && (
        <div class="choices">
          <button type="button" data-to="left" title={tip(deck.browse ? 'Next' : 'Skip', '←')} onClick={() => choose('skipped', 'left')}><Icon name="toLeft" />{deck.browse ? 'Next' : 'Skip'}</button>
          {!deck.browse && <button type="button" data-to="right" title={tip('Mark read', '→')} onClick={() => choose('read', 'right')}>Mark read<Icon name="toRight" /></button>}
        </div>
      )}
    </div>
  )
})

function Card({ feed: now, open, browse, gone }: { feed: Feed; open: (item?: Item) => void; browse: boolean; gone: boolean }) {
  const [items, setItems] = useState<Item[]>([])
  const kept = useRef(now)
  if (!gone) kept.current = now // a card on its way out doesn't change
  const feed = kept.current
  const text = useRef<HTMLDivElement>(null)
  useGrip(() => text.current)
  useHold(text, start => {
    const li = start.closest<HTMLElement>('li[data-item]'), i = li && items.find(x => x.id === Number(li.dataset.item))
    return i ? itemChoices(i, 'catchup') : null
  })
  useEffect(() => {
    if (!browse && !feed.unread) return // read meanwhile, so what it shows is still what it was about
    let live = true
    void engine.headlines(feed.id).then(i => live && setItems(i))
    return () => { live = false }
  }, [feed.id, feed.latestId, feed.marker, feed.kept?.join()])
  const more = feed.unread - items.length
  return (
    <>
      <div class="scroll" ref={text} onClick={e => { if (!(e.target as Element).closest('button')) open() }}>
      <button type="button" class="title" onClick={() => open()} onContextMenu={e => { e.preventDefault(); feedMenu(feed.id, 'card') }}>
        <SiteIcon feed={feed} /><span><h2>{nameOf(feed)}</h2><span class="quiet">{feed.unread ? `${feed.unread} unread` : 'Latest posts'}</span></span>
      </button>
      <ul class="headlines">
        {items.map(i => (
          <li key={i.id} data-item={i.id}>
            <button type="button" onClick={() => open(i)} onContextMenu={e => { if (ours(e)) { e.preventDefault(); if (!byFinger(e)) itemMenu(i, 'catchup') } }}>
              <span class="headline">{i.title || i.excerpt?.slice(0, 80) || 'Untitled'}{i.paid && <> <small>Paid</small></>}</span>
              {i.title && i.excerpt && <span class="excerpt">{i.excerpt}</span>}
            </button>
          </li>
        ))}
      </ul>
      {more > 0 && <button type="button" class="pull" onClick={() => open()}>{more} more</button>}
      </div>
      {browse ? <Stamps right="Next" left="Next" /> : <Stamps right="Mark read" left="Skip" note="Stays unread" />}
    </>
  )
}

/** Says on the card itself what letting go will do. */
const Stamps = ({ right, left, note }: { right: string; left: string; note?: string }) => (
  <>
    <span class="stamp" data-side="right" aria-hidden="true"><Icon name={note ? 'check' : 'toRight'} />{right}</span>
    <span class="stamp" data-side="left" aria-hidden="true"><Icon name={note ? 'later' : 'toLeft'} /><span>{left}{note && <small>{note}</small>}</span></span>
  </>
)
