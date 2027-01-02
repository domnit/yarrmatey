// Small shared pieces: icons, menus, the bar with Undo, prompts.
import type { ComponentChildren } from 'preact'
import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'preact/hooks'
import { when } from '../core/format.ts'
import { leadsAway, picture, readable } from '../core/links.ts'
import { nameOf, type Feed, type Item, type OpBody } from '../core/types.ts'
import { offerable, want } from './spoken.ts'
import { settled, useSwipe } from './gestures.ts'
import { pref } from './prefs.ts'
import { act, state, useStore } from './store.ts'
import { tip } from './keys.ts'
import { back, push } from './nav.ts'

const paths = {
  back: 'M15 5l-7 7 7 7', more: 'M12 5.5v.01M12 12v.01M12 18.5v.01', plus: 'M12 5v14M5 12h14',
  refresh: 'M19 12a7 7 0 1 1-2-4.9M19 4v4h-4', gear: 'M3 7h10.5M16.5 7H21M3 17h4.5M10.5 17H21M15 4v6M9 14v6',
  save: 'M7 4h10v16l-5-4-5 4z', share: 'M12 15V4M8 8l4-4 4 4M5 13v6h14v-6', open: 'M14 5h5v5M19 5l-9 9M10 6H5v13h13v-5',
  down: 'M6 9l6 6 6-6', up: 'M6 15l6-6 6 6', close: 'M6 6l12 12M18 6L6 18',
  unread: 'M12 5v14M7 14l5 5 5-5M5 5h14',
  check: 'M5 12.5l4.5 4.5L19 7.5', later: 'M12 8v4.5l3 1.5M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16', undo: 'M8 6L4 10l4 4M4 10h10a5 5 0 0 1 0 10h-3',
  play: 'M8 5.5v13l10.5-6.5z', pause: 'M8.5 5v14M15.5 5v14', coming: 'M12 5a7 7 0 1 1-7 7',
  queue: 'M4 6.5h16M4 12h8M4 17.5h8M15 11.5v7l5.5-3.5z', grip: 'M6 9.5h12M6 14.5h12',
  byName: 'M4.5 11l2.75-6L10 11M5.4 9.1h3.7M5 13.6h4.6L5 18.9h4.8M16 5v13.5M12.5 15l3.5 3.5 3.5-3.5',
  byTime: 'M7.25 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M7.25 9.8v2.4l1.6 1M16 5v13.5M12.5 15l3.5 3.5 3.5-3.5',
  all: 'M5 4.5v15M9.5 4.5v15M14 4.5v15M16.5 5.2l3.8 14.3',
  deck: 'M5 9h14v11H5zM7 6h10M9 3h6', toLeft: 'M19 12H5M11 6l-6 6 6 6', toRight: 'M5 12h14M13 6l6 6-6 6', toUp: 'M12 19V5M6 11l6-6 6 6', toDown: 'M12 5v14M6 13l6 6 6-6',
}

/** Lines are cut square, like the logo's. Only the dots are round.
 *  Where they're close together they're thinner, to look as heavy as the rest. */
export function Icon({ name, filled }: { name: keyof typeof paths; filled?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="24" height="24" fill={filled ? 'currentColor' : 'none'} stroke="currentColor"
      stroke-width={name === 'more' ? 2.6 : name.startsWith('by') ? 1.5 : 1.8} stroke-linecap={name === 'more' ? 'round' : 'butt'} aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  )
}

/** The app's icon, drawn as in icon.svg so that it can wink. With
 *  no way to reach the server it wears an eye mask, and doesn't smile. */
export function Logo({ offline }: { offline: boolean }) {
  const svg = useRef<SVGSVGElement>(null)
  return (
    <button type="button" class="plain name" aria-label="YarrMatey" onClick={() => svg.current!.classList.add('wink')}>
      <svg ref={svg} class={offline ? 'logo offline' : 'logo'} viewBox="0 0 512 512" aria-hidden="true" onAnimationEnd={() => svg.current!.classList.remove('wink')}>
        <g class="face">
          <g class="eye"><circle transform="translate(144.8 260.1) rotate(-45) scale(1.04)" cx="24" cy="-24" r="24" /></g>
          <path class="lid" d="M95 231Q144.8 243 194.6 231" stroke-width="25" />
          <g class="brow"><path transform="translate(144.8 260.1) rotate(-45) scale(1.04)" d="M116 0H82A82 82 0 0 0 0-82V-116A116 116 0 0 1 116 0Z" /></g>
          <g class="grin"><path transform="translate(256 238.1) rotate(135) scale(1.04)" d="M175 0H140A140 140 0 0 0 0-140V-175A175 175 0 0 1 175 0Z" /></g>
          <g class="eyepatch">
            <g class="patch" transform="translate(360.8 138.1) rotate(13)">
              <path d="M-600 0H600" stroke-width="35" />
              <path d="M-68-7Q0-21 68-7C72 69 39 120 0 120S-72 69-68-7Z" stroke-width="48" stroke-linejoin="round" />
            </g>
          </g>
          <g class="patch mask">
            <path d="M-100 182H612" stroke-width="35" />
            <path d="M92 150Q256 106 420 150C432 226 398 272 350 272C304 272 290 220 256 220S208 272 162 272C114 272 80 226 92 150Z" stroke-width="24" stroke-linejoin="round" />
          </g>
        </g>
      </svg>
    </button>
  )
}

/** Nothing left to read: the logo's smile, and since when. */
export function CaughtUp() {
  const { lastRun } = useStore().status
  return (
    <div class="empty">
      <svg class="smile" viewBox="-124 99 248 76" aria-hidden="true"><path d="M-111.4 111.4A157.5 157.5 0 0 0 111.4 111.4" /></svg>
      <p>You’re caught up.{lastRun ? ` Last checked ${when(lastRun)}.` : ''}</p>
    </div>
  )
}

export function IconButton(p: { icon: keyof typeof paths; label: string; hotkey?: string; onClick: (e: MouseEvent) => void; filled?: boolean; class?: string; disabled?: boolean; busy?: boolean; pressed?: boolean; tabIndex?: number; children?: ComponentChildren }) {
  return (
    <button type="button" class={'icon ' + (p.icon === 'more' ? 'dots ' : '') + (p.class ?? '')} aria-label={p.label} title={tip(p.label, p.hotkey)} onClick={p.onClick} disabled={p.disabled} aria-busy={p.busy} aria-pressed={p.pressed} tabIndex={p.tabIndex}>
      <Icon name={p.icon} filled={p.filled} />{p.children}
    </button>
  )
}

export function Header({ title, onTitle, tip: says, children }: { title: string; onTitle?: () => void; tip?: string; children?: ComponentChildren }) {
  return (
    <header class="bar">
      <IconButton icon="back" label="Back" hotkey="Esc" onClick={() => back()} />
      <h1>{onTitle ? <button type="button" class="plain" title={says} onClick={onTitle}>{title}</button> : title}</h1>
      {children}
    </header>
  )
}

export function SiteIcon({ feed, name = nameOf(feed!) }: { feed?: Feed; name?: string }) {
  return feed?.icon
    ? <img class="site" src={feed.icon} alt="" width="24" height="24" />
    : <span class="site letter" aria-hidden="true">{[...name][0]?.toUpperCase()}</span>
}

/** What lies behind something that swipes. The gesture fills in the words. */
export const Hint = ({ right, left }: { right?: keyof typeof paths; left?: keyof typeof paths }) => (
  <span class="hint" aria-hidden="true">
    {right && <b data-side="right"><Icon name={right} /><span class="label" /></b>}
    {left && <b data-side="left"><span class="label" /><Icon name={left} /></b>}
  </span>
)

// --- The bar at the bottom ---

interface Bar { text: string; action?: string; run?: () => void; done?: () => void }
let bar: Bar | null = null
let going: Bar | null = null // still sliding away
let barTimer: ReturnType<typeof setTimeout> | undefined
const barListeners = new Set<() => void>()
const barChanged = () => { for (const f of barListeners) f() }

export function showBar(b: Bar | null, ms = 5000, slide = true) {
  clearTimeout(barTimer)
  bar?.done?.()
  const old = going = !b && slide ? bar : null
  bar = b
  if (b) barTimer = setTimeout(() => showBar(null), ms)
  else if (old) settled(() => { if (going === old) { going = null; barChanged() } })
  barChanged()
}

/** Whether something is said or offered there. */
export const offering = () => !!bar

/** Says something that isn't worth losing an Undo for. */
export const mention = (text: string, action?: string, run?: () => void) => { if (!bar) showBar({ text, action, run }, run ? 5000 : 2500) }

const barKeys = new WeakMap<Bar, number>()
let barKey = 0

export function BottomBar() {
  const [, bump] = useReducer((n: number, _: void) => n + 1, 0)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => { barListeners.add(bump as () => void); return () => { barListeners.delete(bump as () => void) } }, [])
  useSwipe(ref, (_, start) => {
    const el = start.closest<HTMLElement>('.toast > div')
    const b = bar
    return el && { el, leaves: true, commit: () => { if (bar === b) showBar(null, 0, false) } }
  })
  const b = bar ?? going
  if (b && !barKeys.has(b)) barKeys.set(b, ++barKey)
  return (
    <div class="toast" role="status" aria-live="polite" ref={ref}>
      {b && (
        <div key={barKeys.get(b)} class={bar ? '' : 'leaving'} inert={!bar}>
          <span>{b.text}</span>
          {b.action && <button type="button" onClick={takeBack}>{b.action}</button>}
        </div>
      )}
    </div>
  )
}

export const undo = (text: string, run: () => void) => showBar({ text, action: 'Undo', run })

/** Does what Undo on the bar would. Without one there's nothing to do. */
export function takeBack(): boolean {
  const b = bar
  if (!b?.action) return false
  showBar(null)
  b.run?.()
  return true
}

// --- Menus and prompts ---

/** `key` is one that does the same without the menu. */
export interface MenuItem { label: string; run: () => void; danger?: boolean; key?: string | false }

/** Where the next menu goes, or anything else that opens over the rest in a wide
 *  window: at the pointer or a held finger, or beside the button that was pressed.
 *  What a menu leads to takes its place. */
const at = { x: 0, y: 0, over: 0 }
let finger: { x: number; y: number } | undefined
export function aim() {
  const e = window.event
  const el = e instanceof MouseEvent ? (e.target as Element).closest('button, li, .section')
    : e instanceof KeyboardEvent && [...document.querySelectorAll('.card.front .site')].at(-1)
  const b = el ? el.getBoundingClientRect() : undefined
  if (el && b && el.matches('.dots')) Object.assign(at, { x: b.left, y: b.bottom, over: b.top })
  else if (finger) Object.assign(at, { x: finger.x - 60, y: finger.y, over: 0 }) // well inside it, so sliding down stays there
  else if (e instanceof MouseEvent && (!b || (e.type === 'contextmenu' && (e.clientX || e.clientY)))) Object.assign(at, { x: e.clientX, y: e.clientY, over: 0 })
  else if (b) Object.assign(at, { x: b.left, y: b.bottom + 4, over: 0 })
}

/** Opens a menu where a finger is held, unless it's three dots that open it. */
export function openAt(spot: { x: number; y: number }, open: () => void) {
  finger = spot
  open()
  finger = undefined
}

/** Rises from the bottom, or opens where it was asked for: under that, or over it
 *  if there's no room. */
export function Sheet({ title, menu, class: more, children }: { title: string; menu?: boolean; class?: string; children: ComponentChildren }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current!
    el.style.setProperty('--x', Math.max(8, Math.min(at.x, innerWidth - el.offsetWidth - 8)) + 'px')
    const last = innerHeight - el.offsetHeight - 8
    el.style.setProperty('--y', Math.max(8, at.over && at.y > last ? at.over - el.offsetHeight : Math.min(at.y, last)) + 'px')
  }, [])
  return <div class={'sheet' + (menu ? ' menu' : '') + (more ? ' ' + more : '')} role="dialog" aria-label={title} ref={ref}>{children}</div>
}

let shown: MenuItem[] = []
/** What one of the menu's choices does, by its place. */
export const chosenBy = (n: number) => shown[n]?.run

const Choices = ({ items }: { items: MenuItem[] }) => (
  <>{items.map(i => (
    <button type="button" key={i.label} class={i.danger ? 'danger' : ''} onClick={() => back(i.run)}>{i.label}{i.key && tip('') !== undefined && <kbd aria-hidden="true">{i.key}</kbd>}</button>
  ))}</>
)

/** Opens beside what it's about, so that a held finger hardly has to slide.
 *  `held` is the source it's about. */
export function openMenu(title: string, items: (MenuItem | false | undefined | null | '')[], held?: number) {
  aim()
  const all = shown = items.filter(i => !!i) as MenuItem[]
  push(() => <Sheet title={title} menu class="near"><Choices items={all} /></Sheet>, { sheet: true, held })
}

/** Asks which of a few things to do. That's no menu, so it rises from the bottom. */
export function ask(title: string, items: MenuItem[]) {
  aim()
  push(() => (
    <Sheet title={title} menu>
      <h2>{title}</h2>
      <Choices items={items} />
      <button type="button" class="quiet" onClick={() => back()}>Cancel</button>
    </Sheet>
  ), { sheet: true })
}

function Prompt({ title, value, save }: { title: string; value: string; save: (v: string) => void }) {
  const [v, set] = useState(value)
  const ref = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => { ref.current?.focus({ preventScroll: true }); ref.current?.select() }, []) // before anything can be typed
  return (
    <Sheet title={title}><form onSubmit={e => { e.preventDefault(); back(() => save(v.trim())) }}>
      <h2>{title}</h2>
      <input ref={ref} type="text" aria-label={title} value={v} maxLength={100} onInput={e => set(e.currentTarget.value)} />
      <div class="row">
        <button type="button" class="quiet" onClick={() => back()}>Cancel</button>
        <button type="submit" disabled={!v.trim() && !value}>Save</button>
      </div>
    </form></Sheet>
  )
}

export function prompt(title: string, value: string, save: (v: string) => void) {
  aim()
  push(() => <Prompt title={title} value={value} save={save} />, { sheet: true })
}

export function newSection(then: (id: string) => void) {
  prompt('New section', '', name => {
    if (!name) return
    const same = state.sections.find(s => s.name === name)
    if (same) return then(same.id)
    const section = crypto.randomUUID()
    void act({ type: 'section', section, name, position: Math.max(0, ...state.sections.map(s => s.position)) + 1 })
    then(section)
  })
}

function SectionPicker({ feeds, move }: { feeds: number[]; move: (section: string) => void }) {
  const s = useStore()
  const all = new Set(feeds.map(id => s.feeds.get(id)?.section ?? '')), now = all.size === 1 ? [...all][0] : undefined
  return (
    <Sheet title="Move to section" menu>
      <h2>Move to section</h2>
      {[...s.sections].sort((a, b) => a.position - b.position).map(x => (
        <button type="button" key={x.id} aria-current={x.id === now} onClick={() => back(() => move(x.id))}>{x.name}</button>
      ))}
      <button type="button" aria-current={now === ''} onClick={() => back(() => move(''))}>Other</button>
      <button type="button" onClick={() => back(() => newSection(move))}>New section…</button>
      <button type="button" class="quiet" onClick={() => back()}>Cancel</button>
    </Sheet>
  )
}

/** Asks which section some sources go to. */
export function pickSection(feeds: number[], move: (section: string) => void) {
  aim()
  push(() => <SectionPicker feeds={feeds} move={move} />, { sheet: true, held: feeds.length === 1 ? feeds[0] : undefined })
}

export const moveFeed = (feed: number) => pickSection([feed], section => void act({ type: 'move', feed, section }))

// --- Things you can do with an item ---

export type Pass = (item: Item) => void

/** The change that saves a post. */
const saving = ({ id, feed, link, title, author, published, excerpt, html, via }: Item): OpBody =>
  ({ type: 'save', item: id, ...(!feed && link && html && { article: { link, title, author, published, excerpt, html, via } }) })

/** `pass` is what else its screen does once it's saved, such as reading it. Removing
 *  it doesn't take that back. */
export function save(item: Item, screen: 'feed' | 'catchup', pass?: Pass, has = state.saved.has(item.id)) {
  if (has) {
    void act({ type: 'unsave', item: item.id })
    return undo('Removed from Read later', () => void act(saving(item)))
  }
  void act(saving(item))
  if (item.feed) void act({ type: 'event', feed: item.feed, action: 'saved', screen })
  pass?.(item)
  showBar({ text: 'Saved to Read later' })
}

/** Saves a post, if it isn't yet, and has it read aloud to listen to anywhere. */
export function later(item: Item, screen: 'feed' | 'catchup', pass?: Pass) {
  if (state.saved.has(item.id)) mention('Getting audio')
  else save(item, screen, pass, false)
  want(item)
}

export async function copy(text: string, what = 'Link') {
  try {
    await navigator.clipboard.writeText(text)
    showBar({ text: what + ' copied' })
  } catch {
    showBar({ text: `Couldn’t copy the ${what.toLowerCase()}` })
  }
}

export async function share(item: Pick<Item, 'title' | 'link'>) {
  if (!item.link) return
  if (!canShare) return copy(item.link)
  try { await navigator.share({ title: item.title, url: item.link }) } catch { /* cancelled */ }
}

export const openOriginal = (link: string) => void window.open(link, '_blank', 'noopener,noreferrer')

export const canShare = !!navigator.share

/** What clicking a link does, if links are to be shared. Otherwise, or if a new
 *  tab was asked for, it's left to the browser. */
export function shareInstead(e: MouseEvent, title: string | undefined, link: string) {
  if (!/^https?:/.test(link) || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
  if (pref('openIn') !== 'share' || !canShare) return
  e.preventDefault()
  void share({ title, link })
}

/** Whether a post's title opens what it leads to here, as a link in its text would. */
export const titleStays = ({ link, feed }: Item) =>
  !!link && pref('links') !== 'away' && leadsAway(link, state.feeds.get(feed)?.site) && (picture(link) || readable(link))

/** What can be done with a post, for its menu. Saving is always first. What a tap on
 *  its title does isn't there again, but in Catch up, where that opens its source. */
export const itemChoices = (item: Item, screen: 'feed' | 'catchup', extra?: MenuItem, pass?: Pass, has = state.saved.has(item.id)) => {
  const headline = screen === 'catchup', away = !headline && !titleStays(item), shares = pref('openIn') === 'share' && canShare
  return {
    title: item.title || item.excerpt || 'Post',
    items: [
      { key: !headline && 's', ...(has ? { label: 'Remove from Read later' } : { label: 'Save to Read later' }), run: () => save(item, screen, pass, has) },
      offerable(item) && { key: !headline && 'l', label: 'Listen later', run: () => later(item, screen, pass) },
      item.link && (!away || shares) && { label: 'Open original', run: () => openOriginal(item.link!) },
      item.link && (!away || !shares) && { label: 'Share', run: () => void share(item) },
      extra,
    ].filter(i => !!i) as MenuItem[],
  }
}

/** Behind the three dots of an open post is all that it has no button for. */
export function moreMenu(item: Item, extra?: MenuItem, pass?: Pass) {
  const { title, items: [save, ...rest] } = itemChoices(item, 'feed', extra, pass)
  openMenu(title, rest.length ? rest : [save])
}

export function itemMenu(item: Item, screen: 'feed' | 'catchup', extra?: MenuItem, pass?: Pass) {
  const { title, items } = itemChoices(item, screen, extra, pass)
  openMenu(title, items)
}
