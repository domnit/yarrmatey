import { memo } from 'preact/compat'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { catchUpOrder, shuffle } from '../core/order.ts'
import { when } from '../core/format.ts'
import type { Side } from '../core/swipe.ts'
import { asking, due, toAsk, tomorrow } from '../core/trial.ts'
import { nameOf, type Feed, type Item, type Trial } from '../core/types.ts'
import { allRead, feedMenu, openFeed } from './feedactions.tsx'
import { atEnd, atTop, hold, reduced, release, rest, sign, SETTLE, useGrip, useSwipe } from './gestures.ts'
import { UNDO } from './KeyList.tsx'
import { tip, useKeyed, useKeys } from './keys.ts'
import { Header, Icon, itemMenu, showBar, SiteIcon, Smile, takeBack } from './parts.tsx'
import { setCard } from './nav.ts'
import { byFinger, ours, useHold } from './hold.ts'
import { act, adopt, byTime, engine, state, useStore } from './store.ts'
import { TrialCard, unanswer, type Asked } from './Trial.tsx'
import { wide } from './wide.ts'

const TRIALS = 0 // stands in a deck for the card with the trials that are over

/** On that card: an answer, or the card put off or skipped. */
interface Reply { id: typeof TRIALS; at: number; kind: 'answered' | 'later' | 'skipped'; to?: Side; asked: Asked }
/** On a source's. One that was opened is `left` if it still had unread posts. */
interface Choice { id: number; at: number; kind: 'read' | 'skipped' | 'opened' | 'left' | 'browsed'; to?: Side; marker: number; prev: number; unread: number; event?: Promise<string> }
interface Deck {
  ids: number[]
  lots: Map<number, number> // what put them in this order
  at: number
  browse: boolean
  choices: (Choice | Reply)[]
  asked: Asked // what's on the card with the trials
  gone: number[] // places in ids whose cards are still leaving the display
}

/** Shuffled, unless `lots` has the order of a deck that's dealt again. */
function deal(section?: string, lots: Deck['lots'] = new Map()): Deck {
  const layout = byTime()
  let ids = catchUpOrder(layout, state.feeds, section)
  const browse = !ids.length && section !== undefined
  if (browse) ids = catchUpOrder(layout, state.feeds, section, true)
  ids = shuffle(ids, lots)
  // Last, so that it's asked once everything else is read. A section has none.
  const asked: Asked = section === undefined ? toAsk(layout, state.feeds).map(id => [id, state.feeds.get(id)!.trial!]) : []
  if (asked.length) ids.push(TRIALS)
  return { ids, lots, at: 0, browse, choices: [], gone: [], asked }
}

/** Deals again before anything is decided. The card being looked at stays, and
 *  so does the order of the rest. */
function dealAgain(d: Deck, section?: string): Deck {
  const deck = deal(section, d.lots), front = d.ids[d.at], f = state.feeds.get(front)
  if (front === TRIALS && stillAsking(d)) return { ...deck, ids: [front, ...deck.ids.filter(id => id !== front)], asked: d.asked }
  if (!f || f.deletedAt || deck.browse !== d.browse || !(d.browse || f.unread)) return deck
  return { ...deck, ids: [front, ...deck.ids.filter(id => id !== front)] }
}

const stillAsking = (d: Deck) => d.asked.some(([id]) => due(state.feeds.get(id)))

/** The next place in the deck, past any source handled somewhere else meanwhile. */
function following(d: Deck, at: number): number {
  for (at++; at < d.ids.length; at++) {
    if (d.ids[at] === TRIALS && stillAsking(d)) break
    const f = state.feeds.get(d.ids[at])
    if (f && (d.browse || f.unread)) break
  }
  return at
}

/** What's read of a source, to go back to. */
const reach = (f: Feed) => ({ marker: f.marker, prev: f.prevMarker, unread: f.unread })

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

interface Kept { deck: Deck }
let whole: Kept | undefined // everything's, kept for coming back to
/** Whether it's under way, so that starting over would lose the place. */
export const catching = () => !!whole?.deck.choices.length && whole.deck.at < whole.deck.ids.length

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
  useEffect(() => { if (shown && over) { if (deck.choices.length) adopt(); setDeck(() => deal(section)) } }, [shown])
  // What's read is folded away in the list: beside it at the end, and under it
  // as it goes, once this covers it.
  useEffect(() => { if (wide.matches ? over && deck.choices.length : true) setTimeout(adopt, SETTLE) }, [over, deck.choices.length])
  // As it is by now: closing what it opened may just have decided a card.
  useEffect(() => { if (shown && !kept.deck.choices.length && !reading.current) setDeck(d => dealAgain(d, section)) }, [shown, s.layout])

  const feed = s.feeds.get(deck.ids[deck.at])
  const trials = deck.ids[deck.at] === TRIALS
  const unanswered = deck.asked.filter(([id]) => { const f = s.feeds.get(id); return f && asking(f) })
  const behind = following(deck, deck.at)
  useEffect(() => setCard(section === undefined ? 'all' : 'section', feed?.id ?? 0), [feed?.id])

  const next = (c: Choice | Reply, speed = 0) => {
    showBar(null) // its Undo would be for something before this
    const el = cards.get(c.at)
    const leaves = c.to && el && !reduced.matches
    if (leaves) fly(el, c.to!, speed, () => setDeck(d => ({ ...d, gone: d.gone.filter(x => x !== c.at) })))
    release(cards.get(behind))
    setDeck(d => ({ ...d, at: following(d, c.at), choices: [...d.choices, c], gone: leaves ? [...d.gone, c.at] : d.gone }))
  }
  const choose = (kind: Choice['kind'], to: Side, speed?: number) => {
    if (trials) {
      const later = to === 'right'
      if (later) for (const [id] of unanswered) void act({ type: 'trial', feed: id, trial: { ...s.feeds.get(id)!.trial!, later: tomorrow() } })
      return next({ id: TRIALS, at: deck.at, kind: later ? 'later' : 'skipped', to, asked: later ? unanswered : [] }, speed)
    }
    if (!feed) return
    const c: Choice = { id: feed.id, at: deck.at, kind: deck.browse ? 'browsed' : kind, to, ...reach(feed) }
    if (!deck.browse) {
      if (kind === 'read') void act(allRead(feed))
      c.event = act({ type: 'event', feed: feed.id, action: kind === 'read' ? 'marked read' : 'skipped', screen: 'catchup' })
    }
    next(c, speed)
  }
  const open = (item?: Item) => {
    if (!feed) return
    const c: Choice = { id: feed.id, at: deck.at, kind: 'opened', ...reach(feed) }
    if (!deck.browse) c.event = act({ type: 'event', feed: feed.id, action: 'opened', screen: 'catchup' })
    reading.current = true
    openFeed(feed.id, 'catchup', () => {
      reading.current = false
      // Posts that are left stay unread, as if it was skipped.
      next(!deck.browse && state.feeds.get(feed.id)?.unread ? { ...c, kind: 'left' } : c)
    }, item?.id)
  }
  const undo = () => {
    const c = deck.choices.at(-1)
    if (!c) return
    if ('asked' in c) {
      // One that was put off may have been answered somewhere else since.
      for (const [id, was] of c.asked) if (c.kind === 'answered' || state.feeds.get(id)?.trial) unanswer(id, was)
    } else if (c.kind === 'read' || c.kind === 'opened' || c.kind === 'left') void act({ type: 'marker', feed: c.id, marker: c.marker, prev: c.prev }, c.unread)
    showBar(null)
    if ('event' in c) void c.event?.then(event => act({ type: 'event_undo', feed: c.id, event }))
    if (c.to) returning.current = { at: c.at, side: c.to }
    setDeck(d => ({ ...d, at: c.at, choices: d.choices.slice(0, -1), gone: d.gone.filter(x => x !== c.at) }))
  }
  const replied = (id: number, was: Trial) => setDeck(d => ({ ...d, choices: [...d.choices, { id: TRIALS, at: d.at, kind: 'answered', asked: [[id, was]] }] }))
  /** Taken back beside its name, so it's no longer there for Undo above. */
  const unreplied = (id: number) => setDeck(d => ({ ...d, choices: d.choices.filter(c => !('asked' in c && c.kind === 'answered' && c.asked[0][0] === id)) }))
  useLayoutEffect(() => {
    const r = returning.current, el = r && cards.get(r.at)
    returning.current = null
    if (el) comeBack(el, r.side)
  }, [deck.at])

  // The card may still be on its way back when a finger lands where it's going.
  useSwipe(box, side => {
    const el = cards.get(deck.at)
    if (!el || !(feed || trials)) return null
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

  /** Marking it read there decides the card, so that Undo here knows of it. */
  const menu = () => { if (feed) feedMenu(feed.id, 'card', deck.browse ? undefined : () => choose('read', 'right')) }
  const undoLast = () => { if (!takeBack()) undo() }

  /** Moves among the headlines, from the source's name above them. */
  const line = (way: 1 | -1) => {
    const all = [...box.current!.querySelectorAll<HTMLElement>(':is(.card.front, .end) button')], at = all.indexOf(document.activeElement as HTMLElement)
    ;(all[at < 0 ? (way > 0 && feed ? 1 : 0) : at + way] ?? all[at] ?? all[0])?.focus()
  }
  useKeys(box, () => ({
    ArrowRight: () => choose('read', 'right'), ArrowLeft: () => choose('skipped', 'left'),
    ArrowDown: () => line(1), ArrowUp: () => line(-1), j: () => line(1), k: () => line(-1),
    Enter: () => open(), m: !!feed && menu, undo: undoLast,
  }))

  const skipped = deck.choices.filter(c => c.kind === 'skipped' || c.kind === 'left').map(c => s.feeds.get(c.id)).filter((f): f is Feed => !!f?.unread) // some may have been read since
  return (
    <div class="screen stack">
      <Header title={name ?? 'Catch up'} />
      <div class="deckbar">
        <span>{!over && deck.ids.length > 0 && `${deck.at + 1} of ${deck.ids.length}`}</span>
        <button type="button" class="link" title={tip('Undo', UNDO)} onClick={undoLast} disabled={!deck.choices.length}>Undo</button>
      </div>
      <div class="deck" ref={box}>
        {!feed && !trials && (
          <div class="scroll end">
            <div class="empty"><Smile /><p>{s.status.lastRun ? `You’re caught up. Last checked ${when(s.status.lastRun)}.` : 'You’re caught up.'}</p></div>
            {skipped.length > 0 && (
              <>
                <h2>Skipped</h2>
                <ul>{skipped.map(f => (
                  <li key={f.id}><button type="button" class="main" onClick={() => openFeed(f.id)}><SiteIcon feed={f} /><span class="name">{nameOf(f)}</span><span class="count">{f.unread}</span></button></li>
                ))}</ul>
              </>
            )}
          </div>
        )}
        {/* In deck order, so a card keeps its element as it moves up the pile. */}
        {[...deck.gone, deck.at, behind].sort((a, b) => a - b).map(at => {
          const f = s.feeds.get(deck.ids[at])
          const role = at === deck.at ? 'front' : at === behind ? 'next' : 'gone'
          return (f || deck.ids[at] === TRIALS) && (
            <div key={deck.ids[at] + ':' + at} class={'card ' + role} inert={role !== 'front'} ref={el => { if (el) cards.set(at, el); else cards.delete(at) }}>
              {!f ? <TrialCard asked={deck.asked} done={!unanswered.length} onReply={replied} onUndo={unreplied} /> : <Card feed={f} open={open} menu={menu} browse={deck.browse} gone={role === 'gone'} />}
            </div>
          )
        })}
      </div>
      {trials && (
        <div class="choices">
          {unanswered.length > 0 && <button type="button" data-to="left" title={tip('Skip', '←')} onClick={() => choose('skipped', 'left')}><Icon name="toLeft" />Skip</button>}
          <button type="button" data-to="right" title={tip(unanswered.length ? 'Tomorrow' : 'Done', '→')} onClick={() => choose('read', 'right')}>{unanswered.length ? 'Tomorrow' : 'Done'}<Icon name="toRight" /></button>
        </div>
      )}
      {feed && (
        <div class="choices">
          <button type="button" data-to="left" title={tip(deck.browse ? 'Next' : 'Skip', '←')} onClick={() => choose('skipped', 'left')}><Icon name="toLeft" />{deck.browse ? 'Next' : 'Skip'}</button>
          {!deck.browse && <button type="button" data-to="right" title={tip('Mark read', '→')} onClick={() => choose('read', 'right')}>Mark read<Icon name="toRight" /></button>}
        </div>
      )}
    </div>
  )
})

function Card({ feed: now, open, menu, browse, gone }: { feed: Feed; open: (item?: Item) => void; menu: () => void; browse: boolean; gone: boolean }) {
  const [items, setItems] = useState<Item[]>([])
  const kept = useRef(now)
  if (!gone) kept.current = now // a card on its way out doesn't change
  const feed = kept.current
  const text = useRef<HTMLDivElement>(null)
  useGrip(() => text.current)
  useHold(text, start => {
    const li = start.closest<HTMLElement>('li[data-item]'), i = li && items.find(x => x.id === Number(li.dataset.item))
    return i ? () => itemMenu(i, 'catchup') : start.closest('.title') && menu
  })
  useEffect(() => {
    if (!browse && !feed.unread) return // read meanwhile, so what it shows is still what it was about
    let live = true
    void engine.headlines(feed.id).then(i => live && setItems(i))
    return () => { live = false }
  }, [feed.id, feed.latestId, feed.marker])
  const more = feed.unread - items.length
  return (
    <>
      <div class="scroll" ref={text} onClick={e => { if (!(e.target as Element).closest('button')) open() }}>
      <button type="button" class="title" onClick={() => open()} onContextMenu={e => { e.preventDefault(); if (!byFinger(e)) menu() }}>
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
