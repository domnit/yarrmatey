import { useEffect, useRef, useState } from 'preact/hooks'
import { catchUpOrder } from '../core/catchup.ts'
import { ago } from '../core/format.ts'
import { nameOf, type Feed, type Item } from '../core/types.ts'
import { ArticleView } from './ArticleView.tsx'
import { feedMenu, openFeed } from './feedactions.tsx'
import { useSwipe } from './gestures.ts'
import { Header, itemMenu, SiteIcon } from './parts.tsx'
import { push } from './nav.ts'
import { act, engine, state, useStore } from './store.ts'

interface Choice { id: number; at: number; kind: 'read' | 'skipped' | 'opened' | 'browsed'; marker: number; prev: number; event?: Promise<string> }
interface Deck { ids: number[]; at: number; browse: boolean; choices: Choice[] }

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
  return { ids: deck.map(f => f.id), at: 0, browse, choices: [] }
}

/** Everything, or one section; the same screen either way. */
export function CatchUp({ section, name, shown = true }: { section?: string; name?: string; shown?: boolean }) {
  const s = useStore()
  const [deck, setDeck] = useState<Deck>(() => deal(section))
  const card = useRef<HTMLDivElement>(null)
  const root = useRef<HTMLDivElement>(null)
  const over = deck.at >= deck.ids.length

  useEffect(() => { // a fresh deck, unless one is under way
    if (shown && (over || !deck.choices.length)) setDeck(deal(section))
  }, [shown, shown && !deck.choices.length && s.layout])

  const feed = s.feeds.get(deck.ids[deck.at])

  const next = (c: Choice) => {
    let at = deck.at + 1
    // Skip any that were handled somewhere else meanwhile.
    while (at < deck.ids.length && !deck.browse && !(state.feeds.get(deck.ids[at])?.unread)) at++
    setDeck({ ...deck, at, choices: [...deck.choices, c] })
  }
  const choose = (kind: Choice['kind']) => {
    if (!feed) return
    const c: Choice = { id: feed.id, at: deck.at, kind: deck.browse ? 'browsed' : kind, marker: feed.marker, prev: feed.prevMarker }
    if (!deck.browse) {
      if (kind === 'read') void act({ type: 'marker', feed: feed.id, marker: feed.latestId, prev: feed.marker })
      c.event = act({ type: 'event', feed: feed.id, action: kind === 'read' ? 'marked read' : 'skipped', screen: 'catchup' })
    }
    next(c)
  }
  const open = () => {
    if (!feed) return
    const c: Choice = { id: feed.id, at: deck.at, kind: 'opened', marker: feed.marker, prev: feed.prevMarker }
    if (!deck.browse) c.event = act({ type: 'event', feed: feed.id, action: 'opened', screen: 'catchup' })
    openFeed(feed.id, 'catchup', () => next(c))
  }
  const undo = () => {
    const c = deck.choices.at(-1)
    if (!c) return
    if (c.kind === 'read' || c.kind === 'opened') void act({ type: 'marker', feed: c.id, marker: c.marker, prev: c.prev })
    void c.event?.then(event => act({ type: 'event_undo', feed: c.id, event }))
    setDeck({ ...deck, at: c.at, choices: deck.choices.slice(0, -1) })
  }

  useSwipe(root, side => (feed && card.current ? { el: card.current, leaves: true, commit: () => choose(side === 'right' ? 'read' : 'skipped') } : null))

  const skipped = deck.choices.filter(c => c.kind === 'skipped').map(c => s.feeds.get(c.id)).filter((f): f is Feed => !!f)
  return (
    <div class="screen" ref={root}>
      {name !== undefined ? <Header title={name} /> : <header class="bar"><h1>Catch up</h1></header>}
      <div class="deckbar">
        <span>{!over && deck.ids.length > 0 && `${deck.at + 1} of ${deck.ids.length}`}</span>
        <button type="button" class="link" onClick={undo} disabled={!deck.choices.length}>Undo</button>
      </div>
      {feed ? (
        <>
          <div class="card scroll" ref={card} key={feed.id + ':' + deck.at}>
            <Card feed={feed} open={open} browse={deck.browse} />
          </div>
          <div class="choices">
            <button type="button" onClick={() => choose('skipped')}>{deck.browse ? 'Next' : 'Skip'}</button>
            {!deck.browse && <button type="button" onClick={() => choose('read')}>Mark read</button>}
          </div>
        </>
      ) : (
        <div class="scroll end">
          <p class="empty">{s.status.lastRun ? `You’re caught up. Last checked ${ago(s.status.lastRun) === 'now' ? 'just now' : ago(s.status.lastRun) + ' ago'}.` : 'You’re caught up.'}</p>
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
    </div>
  )
}

function Card({ feed, open, browse }: { feed: Feed; open: () => void; browse: boolean }) {
  const [items, setItems] = useState<Item[]>([])
  useEffect(() => {
    let live = true
    void engine.headlines(feed.id).then(i => live && setItems(i))
    return () => { live = false }
  }, [feed.id, feed.latestId])
  const more = feed.unread - items.length
  return (
    <>
      <button type="button" class="title" onClick={open} onContextMenu={e => { e.preventDefault(); feedMenu(feed.id) }}>
        <SiteIcon feed={feed} /><span><h2>{nameOf(feed)}</h2><span class="quiet">{feed.unread ? `${feed.unread} unread` : 'Latest posts'}</span></span>
      </button>
      <ul class="headlines">
        {items.map(i => (
          <li key={i.id}>
            <button type="button" onClick={browse ? () => push(() => <ArticleView item={i} />) : open} onContextMenu={e => { e.preventDefault(); itemMenu(i, 'catchup') }}>
              <span class="headline">{i.title || i.excerpt?.slice(0, 80) || 'Untitled'}</span>
              {i.title && i.excerpt && <span class="excerpt">{i.excerpt}</span>}
            </button>
          </li>
        ))}
      </ul>
      {more > 0 && <button type="button" class="pull" onClick={open}>{more} more</button>}
    </>
  )
}
