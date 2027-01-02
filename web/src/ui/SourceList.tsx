import { memo } from 'preact/compat'
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks'
import { aboutBackups } from '../core/backup.ts'
import { ago, errorText } from '../core/format.ts'
import { isBold, sectionUnread } from '../core/order.ts'
import { asking } from '../core/trial.ts'
import { nameOf, type Feed, type Section } from '../core/types.ts'
import { AddSource } from './AddSource.tsx'
import { CatchUp } from './CatchUp.tsx'
import { choosing, chosen, isChosen, toggle as toggleChosen, useChoose } from './chosen.ts'
import { chosenMenu, feedMenu, markAllRead, markChosenRead, markChosenUnread, markRead, markUnread, openFeed } from './feedactions.tsx'
import { useGlide, usePull, useSwipe } from './gestures.ts'
import { byFinger, useHold } from './hold.ts'
import { rowOf, rows as allRows, setStop, tip, toRow, useKeyed, useKeys, type Keys } from './keys.ts'
import { back, open as openBeside, openCatchUp, push, spot, useNav } from './nav.ts'
import { Hint, Icon, IconButton, Logo, mention, openMenu, prompt, SiteIcon, undo } from './parts.tsx'
import { ReadLater } from './ReadLater.tsx'
import { AppSettings, download } from './Settings.tsx'
import { act, adopt, byName, changed, engine, refreshed, reorder, state, useStore } from './store.ts'
import { update } from './update.ts'
import { useWide } from './wide.ts'

const DAY = 86400
const failing = (f: Feed) => !!f.error && (f.error === 'http_410' || Date.now() / 1000 - (f.errorSince ?? 0) > 3 * DAY)

const Warn = ({ text }: { text: string }) => <span class="warn" title={text}>!</span>

/** What's open beside the list. `card` is a source being gone through in Catch up. */
interface Beside { wide: boolean; row: string; card: number; held: number }

const Row = memo(function Row({ feed: f, wide, here, card, held, picked }: { feed: Feed; wide: boolean; here: boolean; card: boolean; held: boolean; picked?: boolean }) {
  const bold = isBold(f)
  const label = `${nameOf(f)}, ${f.unread ? f.unread + ' unread' : 'nothing unread'}${f.muted ? ', muted' : ''}${failing(f) ? ', not updating' : ''}${asking(f) ? ', keep?' : ''}`
  return (
    <li class={'swipe' + (here ? ' here' : card ? ' at' : '') + (held ? ' held' : '') + (picked ? ' picked' : '')} data-feed={f.id}>
      <Hint right="check" left="undo" />
      <div class={'row' + (bold ? ' unread' : '') + (f.muted ? ' muted' : '')}>
        <button type="button" class="main" data-row={'s' + f.id} aria-label={label} aria-current={here ? 'page' : undefined} aria-pressed={picked} onClick={() => openFeed(f.id)}>
          {picked ? <span class="site tick"><Icon name="check" /></span> : <SiteIcon feed={f} />}
          <span class="name">{nameOf(f)}</span>
          {failing(f) && <Warn text={errorText(f.error!)} />}
          {asking(f) ? <span class="keep">Keep?</span> : f.latest && <time>{ago(f.latest.published)}</time>}
          {f.unread > 0 && <span class="count">{f.unread}</span>}
        </button>
        <span class="tools">
          {wide && f.unread > 0 && <IconButton icon="check" label={`Mark ${nameOf(f)} read`} hotkey="→" onClick={() => markRead(f)} />}
          <IconButton icon="more" label={`Options for ${nameOf(f)}`} hotkey="m" onClick={() => feedMenu(f.id)} />
        </span>
      </div>
    </li>
  )
})

const Rows = ({ feeds, beside: { wide, row, card, held } }: { feeds: Feed[]; beside: Beside }) => (
  <>{feeds.map(f => <Row key={f.id} feed={f} wide={wide} here={wide && row === 's' + f.id} card={wide && card === f.id} held={wide && held === f.id} picked={choosing() ? isChosen(f.id) : undefined} />)}</>
)

function sectionMenu(s: Section, feeds: Feed[]) {
  const order = [...state.sections].sort((a, b) => a.position - b.position)
  const at = order.findIndex(x => x.id === s.id)
  const swap = (to: number) => {
    order.splice(to, 0, ...order.splice(at, 1))
    order.forEach((x, i) => { if (x.position !== i + 1) void act({ type: 'section', section: x.id, name: x.name, position: i + 1 }) })
  }
  openMenu(s.name, [
    sectionUnread(feeds) > 0 && { label: 'Mark all read', run: () => markAllRead(feeds, s.name) },
    { label: 'Rename', run: () => prompt('Rename section', s.name, name => { if (name) void act({ type: 'section', section: s.id, name }) }) },
    at > 0 && { label: 'Move up', run: () => swap(at - 1) },
    at < order.length - 1 && { label: 'Move down', run: () => swap(at + 1) },
    {
      label: 'Delete section', danger: true, run: () => {
        void act({ type: 'section_delete', section: s.id })
        undo(`Deleted ${s.name}. Its sources are in Other`, () => {
          // A deleted id stays deleted, so undo makes a new section.
          const section = crypto.randomUUID()
          void act({ type: 'section', section, name: s.name, position: s.position })
          for (const f of feeds) void act({ type: 'move', feed: f.id, section })
        })
      },
    },
  ])
}

function SectionHeader({ section: s, feeds, collapsed, here, toggle }: { section: Section | null; feeds: Feed[]; collapsed: boolean; here: boolean; toggle: () => void }) {
  const unread = sectionUnread(feeds)
  const name = s?.name ?? 'Other'
  const catchUp = () => openBeside(() => <CatchUp section={s?.id ?? ''} name={name} />, { row: 'g' + (s?.id ?? '') })
  return (
    <div class={'section' + (collapsed && unread ? ' unread' : '') + (here ? ' here' : '')} data-section={s?.id ?? ''}>
      <button type="button" class="icon turn" aria-expanded={!collapsed} aria-label={`${collapsed ? 'Expand' : 'Collapse'} ${name}`} onClick={toggle}>
        <Icon name="down" />
      </button>
      <button type="button" class="main" data-row={'g' + (s?.id ?? '')} onClick={catchUp} aria-current={here ? 'page' : undefined} aria-label={`Catch up on ${name}${unread ? `, ${unread} unread` : ''}`}>
        <h2>{name}</h2>
        {collapsed && unread > 0 ? <span class="count">{unread}</span> : <span class="go">Catch up</span>}
      </button>
      {s && <IconButton icon="more" label={`Options for ${name}`} hotkey="m" onClick={() => sectionMenu(s, feeds)} />}
    </div>
  )
}

let otherCollapsed = false
const unfolded = new Set<string>() // groups showing their read sources, until the app closes

/** Stands for the sources with nothing new. They open below it, so it stays
 *  under the finger. */
function Rest({ id, name, feeds, open, beside, toggle }: { id: string; name?: string; feeds: Feed[]; open: boolean; beside: Beside; toggle: () => void }) {
  const bad = !open && feeds.some(failing)
  return (
    <>
      <button type="button" class="rest turn" data-row={'f' + id} aria-label={(name ? `More in ${name}` : 'More') + (bad ? ', one isn’t updating' : '')} aria-expanded={open} onClick={toggle}>
        <Icon name="down" /><span>More</span>{bad && <Warn text="One of these isn’t updating" />}
      </button>
      {open && <ul class="unfolded"><Rows feeds={feeds} beside={beside} /></ul>}
    </>
  )
}

export function refreshAll() {
  state.touched = false
  adopt()
  void refreshed().then(news => { if (!news) mention('No new posts') })
}

/** A newer version, whatever else there is to say. */
function NewVersion() {
  const { fresh, updating, status } = useStore()
  if (!fresh || status.reload) return null // that notice has the same button
  return <p class="notice"><span>There’s a new version.</span><button type="button" onClick={() => void update()}>{updating ? 'Updating…' : 'Update'}</button></p>
}

function Notices() {
  const { status: s, lastExport, feeds, updating } = useStore()
  if (s.notPrivate) return <p class="notice" role="alert">The server has stopped because its address may be public. Set the Sprite’s URL back to private.</p>
  if (s.signedOut) return <p class="notice"><span>You’re signed out. Everything here still works.</span><a class="button" href="/signin">Sign in to sync</a></p>
  if (s.reload) return <p class="notice"><span>This version is too old to sync.</span><button type="button" onClick={() => void update()}>{updating ? 'Updating…' : 'Update'}</button></p>
  if (s.diskLow) return <p class="notice" role="alert">The server is almost out of space, so new posts aren’t being saved.</p>
  const backups = feeds.size ? aboutBackups(s.backup, lastExport / 1000) : null
  if (backups && !backups.make) return <p class="notice" role="alert">{backups.text}</p>
  if (backups) {
    const later = () => { state.lastExport = Date.now(); void engine.setLastExport(Date.now()); changed() }
    return <p class="notice"><span>{backups.text}</span><button type="button" onClick={later}>Not now</button><button type="button" onClick={() => void download(true)}>Download</button></p>
  }
  return null
}

/** What can be done with the selected sources, in place of the list's own bar. */
function Chosen() {
  const all = chosen()
  return (
    <header class="bar chosen" key="chosen">
      <IconButton icon="close" label="Cancel" hotkey="Esc" onClick={() => back()} />
      <h1><span role="status">{all.length} selected</span></h1>
      <IconButton icon="check" label="Mark read" hotkey="→" onClick={markChosenRead} disabled={!all.some(f => f.unread)} />
      <IconButton icon="more" label="Options" hotkey="m" onClick={chosenMenu} />
    </header>
  )
}

export const catchUp = () => openCatchUp(() => <CatchUp />)
export const readLater = () => openBeside(() => <ReadLater />, { row: 'later', instead: true })

/** What there is besides sources: above them in a wide window, else below,
 *  where a thumb is. */
const Places = ({ row }: { row: string }) => (
  <div class="places">
    {([['catch', 'Catch up', 'deck', catchUp], ['later', 'Read later', 'save', readLater]] as const).map(([key, name, icon, go], i) => (
      <button type="button" key={key} class={'main' + (row === key ? ' here' : '')} data-row={key} title={tip(name, String(i + 1))} aria-current={row === key ? 'page' : undefined} onClick={go}><Icon name={icon} /><span class="name">{name}</span></button>
    ))}
  </div>
)

/** Keys on a row. Right is done with it and left keeps it, or they unfold and
 *  fold what's in it. */
function walk(): Keys {
  const all = allRows(), on = document.activeElement?.closest<HTMLElement>('[data-row]'), at = on ? all.indexOf(on) : -1
  const kind = on?.dataset.row![0], f = kind === 's' && state.feeds.get(Number(on!.dataset.row!.slice(1)))
  const many = choosing()
  const fold = (open: boolean) => () => {
    const b = kind === 'f' ? on : kind === 'g' && on!.closest('.section')!.querySelector<HTMLElement>('.turn')
    if (b && (b.getAttribute('aria-expanded') === 'true') !== open) b.click()
  }
  return {
    ArrowDown: () => toRow(all[at + 1]), ArrowUp: () => toRow(all[at - 1]), Home: () => toRow(all[0]), End: () => toRow(all.at(-1)),
    ArrowRight: many ? markChosenRead : f ? () => markRead(f) : fold(true), ArrowLeft: many ? markChosenUnread : f ? () => { if (f.prevMarker < f.marker) markUnread(f) } : fold(false),
    x: !!f && (() => toggleChosen(f.id)),
    m: many ? () => document.querySelector<HTMLElement>('.side .bar .icon:last-child')!.click() : !!on && (() => on.closest('li, .section')?.querySelector<HTMLElement>('.icon:last-child:not(.turn)')?.click()),
  }
}

export const SourceList = memo(function SourceList() {
  const s = useStore()
  const wide = useWide()
  useNav()
  const beside: Beside = { wide, ...spot() }
  const list = useRef<HTMLDivElement>(null)
  const keyed = useKeyed()
  useKeys(list, walk, 'list')
  useLayoutEffect(() => { if (keyed) setStop() })
  useEffect(() => {
    if (!keyed) return
    const side = list.current!.closest('.side')!
    side.addEventListener('focusin', setStop)
    side.addEventListener('focusout', setStop)
    return () => { side.removeEventListener('focusin', setStop); side.removeEventListener('focusout', setStop) }
  }, [keyed])
  // What's open always shows here.
  useEffect(() => { if (wide) rowOf(beside.row)?.scrollIntoView({ block: 'nearest' }) }, [beside.row])
  usePull(list, refreshAll)
  useChoose(list)
  /** The menu of the section something is the header of. */
  const sectionOf = (el: HTMLElement) => {
    const id = el.closest<HTMLElement>('.section')?.dataset.section, g = id && rows.find(r => r.section?.id === id)
    return g ? () => sectionMenu(g.section!, g.feeds) : null
  }
  useHold(list, start => !start.closest('.dots') && sectionOf(start))
  useSwipe(list, (side, start) => {
    const li = start.closest<HTMLElement>('li[data-feed]')
    const f = li && state.feeds.get(Number(li.dataset.feed))
    if (!f) return null
    const el = li.querySelector<HTMLElement>('.row')!
    if (side === 'right' ? !f.unread : f.prevMarker >= f.marker) return { el, label: side === 'right' ? 'Already read' : 'Nothing to put back' }
    return { el, label: side === 'right' ? 'Mark read' : 'Back to unread', commit: () => (side === 'right' ? markRead : markUnread)(f) }
  })
  const updated = [...s.pending].filter(id => { const f = s.feeds.get(id); return f && !f.muted && !f.deletedAt }).length
  const touch = () => { s.touched = true }
  const rows = s.layout.map(g => ({ section: g.section, feeds: g.ids.map(id => s.feeds.get(id)!).filter(Boolean), rest: g.ids.slice(g.shown).map(id => s.feeds.get(id)!).filter(Boolean) }))
  const headers = s.layout.some(g => g.section)
  const empty = !rows.some(g => g.feeds.length)
  useGlide(list, rows.map(g => Number(g.section ? s.sections.find(x => x.id === g.section!.id)?.collapsed : otherCollapsed) + (unfolded.has(g.section?.id ?? '') ? 2 : 0)).join())
  useGlide(list, `${byName()} ${s.folds}`, 'li[data-feed], .section, .rest')
  const unfold = (id: string) => { if (!unfolded.delete(id)) unfolded.add(id); changed() }
  const toggle = (x: Section | null, c: boolean) => {
    if (x) void act({ type: 'section', section: x.id, name: x.name, collapsed: !c })
    else { otherCollapsed = !otherCollapsed; changed() }
  }
  return (
    <>
      {choosing() ? <Chosen /> : <header class="bar" key="all">
        <h1><Logo offline={s.status.offline} /></h1>
        <span class="unseen" role="status">{s.status.refreshing ? 'Checking…' : s.status.offline ? 'Offline' : ''}</span>
        <IconButton icon={byName() ? 'byName' : 'byTime'} label={byName() ? 'Sort by newest' : 'Sort by name'} hotkey="a" onClick={reorder} />
        <IconButton icon="refresh" label="Refresh all" hotkey="r" class={s.status.refreshing ? 'spin' : ''} onClick={refreshAll} disabled={s.status.refreshing} />
        <IconButton icon="plus" label="Add a source" onClick={() => openBeside(() => <AddSource />, { aside: true })} />
        <IconButton icon="gear" label="Settings" onClick={() => openBeside(() => <AppSettings />, { aside: true })} />
      </header>}
      {wide && <Places row={beside.row} />}
      <Notices />
      <NewVersion />
      {updated > 0 && (
        <button type="button" class="updated" onClick={() => { s.touched = false; adopt(); list.current!.scrollTop = 0 }}>
          {updated} {updated === 1 ? 'source' : 'sources'} updated
        </button>
      )}
      <div class="pullbox">
      <p class="pullsign" aria-hidden="true"><Icon name="refresh" /></p>
      <div ref={list} class={choosing() ? 'scroll choosing' : 'scroll'} id="sources" onScroll={touch} onPointerDown={touch}
        onClickCapture={e => {
          const li = (e.target as HTMLElement).closest<HTMLElement>('li[data-feed]')
          if (li && (choosing() || e.ctrlKey || e.metaKey)) { e.stopPropagation(); toggleChosen(Number(li.dataset.feed)) }
        }}
        onContextMenu={e => {
          const el = e.target as HTMLElement
          const li = el.closest<HTMLElement>('li[data-feed]')
          const sec = sectionOf(el)
          if (li) {
            const id = Number(li.dataset.feed)
            e.preventDefault()
            if (!byFinger(e)) isChosen(id) ? chosenMenu() : feedMenu(id)
          }
          else if (sec) {
            e.preventDefault()
            if (!byFinger(e)) sec()
          }
        }}>
        {empty && s.ready && (s.status.synced || s.status.offline || s.status.signedOut) && (
          <div class="empty">
            <p>You don’t follow anything yet.</p>
            <button type="button" class="primary" onClick={() => push(() => <AddSource />)}>Add a source</button>
          </div>
        )}
        {rows.map(g => {
          const live = g.section ? s.sections.find(x => x.id === g.section!.id) ?? g.section : null
          const collapsed = headers && (live ? live.collapsed : otherCollapsed)
          return (
            <section key={g.section?.id ?? 'other'}>
              {headers && <SectionHeader section={live} feeds={g.feeds} collapsed={collapsed} here={wide && beside.row === 'g' + (g.section?.id ?? '')} toggle={() => toggle(live, collapsed)} />}
              {!collapsed && <ul><Rows feeds={g.feeds.slice(0, g.feeds.length - g.rest.length)} beside={beside} /></ul>}
              {!collapsed && g.rest.length > 0 && <Rest id={g.section?.id ?? ''} name={headers ? live?.name ?? 'Other' : undefined} feeds={g.rest} beside={beside} open={unfolded.has(g.section?.id ?? '')} toggle={() => unfold(g.section?.id ?? '')} />}
            </section>
          )
        })}
      </div>
      </div>
      {!wide && <Places row="" />}
    </>
  )
})
