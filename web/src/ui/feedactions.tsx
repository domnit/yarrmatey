import { nextSource } from '../core/order.ts'
import { nameOf, type Feed, type OpBody } from '../core/types.ts'
import { FeedView } from './FeedView.tsx'
import { SourceSettings } from './Settings.tsx'
import { chosen } from './chosen.ts'
import { back, open, push, spot } from './nav.ts'
import { moveFeed, openMenu, pickSection, prompt, undo } from './parts.tsx'
import { act, byName, engine, state } from './store.ts'

/** `item` opens the feed at that post, already open, instead of at the New line. */
export function openFeed(id: number, screen: 'list' | 'catchup' = 'list', onClose?: () => void, item?: number, instead = false) {
  if (screen === 'list' && spot().row !== 's' + id) void act({ type: 'event', feed: id, action: 'opened', screen })
  const close = { run: () => {} }
  const view = () => <FeedView id={id} at={item} onLeave={f => { close.run = f }} />
  const done = () => { close.run(); onClose?.() }
  if (screen === 'catchup') push(view, { onClose: done })
  else open(view, { row: 's' + id, onClose: done, instead })
}

/** The source that's open, or on the card being decided. */
export const here = () => { const { row, card } = spot(); return row[0] === 's' ? Number(row.slice(1)) : card }

/** Goes on to the next source with something new, or back to the one before. */
export function nextFeed(way: 1 | -1) {
  const id = nextSource(state.layout, state.feeds, here(), way, byName())
  if (id) openFeed(id, 'list', undefined, undefined, true)
}

const restore = (f: Feed) => () => void act({ type: 'marker', feed: f.id, marker: f.marker, prev: f.prevMarker }, f.unread)

/** Everything read. */
export const allRead = (f: Feed): OpBody => ({ type: 'marker', feed: f.id, marker: f.latestId, prev: f.marker < f.latestId ? f.marker : f.prevMarker })

export function markRead(f: Feed) {
  if (!f.unread) return
  void act(allRead(f))
  void act({ type: 'event', feed: f.id, action: 'marked read', screen: 'list' })
  undo(`Marked ${nameOf(f)} read`, restore(f))
}

export function markAllRead(feeds: Feed[], what: string) {
  const unread = feeds.filter(f => f.unread)
  if (!unread.length) return
  for (const f of unread) void act(allRead(f))
  undo(`Marked ${what} read`, () => unread.forEach(f => restore(f)()))
}

/** Puts back whatever the last visit or "mark read" cleared. */
export function markUnread(f: Feed) {
  if (f.prevMarker >= f.marker) return undo(`${nameOf(f)} has nothing to put back`, () => {})
  void act({ type: 'marker', feed: f.id, marker: f.prevMarker, prev: f.prevMarker })
  undo(`Put ${nameOf(f)} back to unread`, restore(f))
}

export function unsubscribe(f: Feed) {
  void act({ type: 'unsubscribe', feed: f.id })
  undo(`Unsubscribed from ${nameOf(f)}`, () => void act({ type: 'restore', feed: f.id }))
}

/** Ends a trial by keeping the source. */
export function keep(f: Feed) {
  void act({ type: 'trial', feed: f.id, trial: null })
  undo(`Kept ${nameOf(f)}`, () => void act({ type: 'trial', feed: f.id, trial: f.trial! }))
}

export const mute = (f: Feed) => void act({ type: 'mute', feed: f.id, on: !f.muted })
export const rename = (f: Feed) => prompt('Rename source', nameOf(f), name => void act({ type: 'rename', feed: f.id, name }))
export const settings = (id: number) => push(() => <SourceSettings id={id} />)

/** `from` is where it was asked for, which decides what the arrows do there.
 *  `read` marks it read as they do, where that's more than marking it. */
export function feedMenu(id: number, from: 'list' | 'card' | 'feed' = 'list', read?: () => void) {
  const f = state.feeds.get(id)
  if (!f) return
  openMenu(nameOf(f), [
    f.trial && { label: 'Keep', run: () => keep(f) },
    f.unread > 0 && { label: 'Mark read', key: from !== 'feed' && '→', run: read ?? (() => markRead(f)) },
    f.prevMarker < f.marker && { label: 'Put last batch back to unread', key: from === 'list' && '←', run: () => markUnread(f) },
    { label: 'Refresh', run: () => void engine.refresh('manual', id) },
    { label: 'Move to section', run: () => moveFeed(id) },
    { label: f.muted ? 'Unmute' : 'Mute', run: () => mute(f) },
    { label: 'Rename', run: () => rename(f) },
    { label: 'Settings', run: () => settings(id) },
    { label: 'Unsubscribe', run: () => unsubscribe(f), danger: true },
  ], id)
}

// --- With every source that's selected. Each lets go of them. ---

const called = (all: Feed[]) => (all.length === 1 ? nameOf(all[0]) : all.length + ' sources')

export function markChosenRead() {
  const all = chosen()
  if (!all.some(f => f.unread)) return
  markAllRead(all, called(all))
  back()
}

export function markChosenUnread() {
  const all = chosen().filter(f => f.prevMarker < f.marker)
  if (!all.length) return
  for (const f of all) void act({ type: 'marker', feed: f.id, marker: f.prevMarker, prev: f.prevMarker })
  undo(`Put ${called(all)} back to unread`, () => all.forEach(f => restore(f)()))
  back()
}

export function chosenMenu() {
  const all = chosen(), what = called(all), muted = all.every(f => f.muted), tried = all.filter(f => f.trial)
  if (!all.length) return
  const each = (f: (x: Feed) => OpBody) => { for (const x of all) void act(f(x)) }
  const done = (text: string, op: (x: Feed) => OpBody, restore: (x: Feed) => OpBody) => { each(op); undo(text, () => each(restore)); back() }
  openMenu(what, [
    tried.length > 0 && { label: 'Keep', run: () => {
      for (const f of tried) void act({ type: 'trial', feed: f.id, trial: null })
      undo(`Kept ${called(tried)}`, () => { for (const f of tried) void act({ type: 'trial', feed: f.id, trial: f.trial! }) })
      back()
    } },
    all.some(f => f.prevMarker < f.marker) && { label: 'Put last batch back to unread', key: '←', run: markChosenUnread },
    { label: 'Move to section', run: () => pickSection(all.map(f => f.id), section => done(`Moved ${what}`, f => ({ type: 'move', feed: f.id, section }), f => ({ type: 'move', feed: f.id, section: f.section ?? '' }))) },
    { label: muted ? 'Unmute' : 'Mute', run: () => done(`${muted ? 'Unmuted' : 'Muted'} ${what}`, f => ({ type: 'mute', feed: f.id, on: !muted }), f => ({ type: 'mute', feed: f.id, on: !!f.muted })) },
    { label: 'Unsubscribe', danger: true, run: () => done(`Unsubscribed from ${what}`, f => ({ type: 'unsubscribe', feed: f.id }), f => ({ type: 'restore', feed: f.id })) },
  ])
}
