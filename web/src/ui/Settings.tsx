import { useEffect, useState } from 'preact/hooks'
import { ago, errorText, fullDate } from '../core/format.ts'
import { asking, tomorrow } from '../core/trial.ts'
import { nameOf, type Feed } from '../core/types.ts'
import { aboutUpdate } from '../core/update.ts'
import { AddSource } from './AddSource.tsx'
import { keep, mute, rename, unsubscribe } from './feedactions.tsx'
import { showKeys } from './KeyList.tsx'
import { saysKeys, useKeyed } from './keys.ts'
import { back, push } from './nav.ts'
import { canShare, Header, Icon, moveFeed, newSection, shareInstead, showBar } from './parts.tsx'
import { usePref } from './prefs.ts'
import { Stats } from './Stats.tsx'
import { act, changed, engine, state, useStore } from './store.ts'
import { follow, update } from './update.ts'

const WEEK = 7 * 86400

const date = (seconds: number) => { const d = new Date(seconds * 1000); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-') }

export function SourceSettings({ id }: { id: number }) {
  const s = useStore()
  const f = s.feeds.get(id)
  if (!f) return <Header title="Settings" />
  const old = f.errorSince && Date.now() / 1000 - f.errorSince > 3 * 86400
  const section = s.sections.find(x => x.id === f.section)?.name ?? 'Other'
  return (
    <div class="screen">
      <Header title={nameOf(f)} />
      <div class="scroll form">
        {f.error && (
          <div class="error" role="alert">
            <p>{errorText(f.error)}{f.errorSince ? ` Failing since ${fullDate(f.errorSince)}.` : ''}</p>
            {old && f.error === 'http_404' && f.site && <button type="button" onClick={() => push(() => <AddSource address={f.site} section={f.section} />)}>Find the feed again</button>}
          </div>
        )}
        {f.missedAt ? <p class="note">Some posts may have been missed on {fullDate(f.missedAt)}, because this feed only lists its newest. Fetching hourly instead of daily would help; that’s a setting in the deploy script.</p> : null}
        <div class="list">
          <button type="button" onClick={() => rename(f)}><span>Name</span><span class="quiet">{nameOf(f)}</span></button>
          <button type="button" onClick={() => moveFeed(id)}><span>Section</span><span class="quiet">{section}</span></button>
          {f.trial && <label><span>{asking(f) ? 'Trial ended' : 'Trial ends'}</span><input type="date" value={date(f.trial.until)} min={date(tomorrow())} onChange={e => {
            const until = new Date(e.currentTarget.value + 'T00:00').getTime() / 1000
            if (until > Date.now() / 1000) void act({ type: 'trial', feed: id, trial: { ...f.trial!, until, later: 0 } }) // while a year is typed, it's long ago
          }} /></label>}
          {f.trial && <button type="button" onClick={() => keep(f)}><span>Keep</span></button>}
          <label><span>Mute<small>Never goes bold or moves up</small></span><input type="checkbox" checked={!!f.muted} onChange={() => mute(f)} /></label>
          <label><span>Private<small>Never sent to a model, if one is ever added</small></span><input type="checkbox" checked={!!f.private} onChange={() => void act({ type: 'private', feed: id, on: !f.private })} /></label>
          <button type="button" onClick={() => void engine.refresh('manual', id)} disabled={s.status.refreshing}><span>{s.status.refreshing ? 'Checking…' : 'Refresh now'}</span></button>
          {f.site && <a href={f.site} target="_blank" rel="noopener noreferrer" onClick={e => shareInstead(e, nameOf(f), f.site!)}>Visit site</a>}
        </div>
        <h2>Feed address</h2>
        <p class="address">{f.url}</p>
        {f.oldUrl && <p class="note">This feed moved. It was at <span class="address">{f.oldUrl}</span></p>}
        <button type="button" class="danger" onClick={() => back(() => unsubscribe(f))}>Unsubscribe</button>
      </div>
    </div>
  )
}

export async function download(backup: boolean) {
  const r = await engine.exportFile(backup).catch(() => ({ error: 'internal' }))
  if (!(r instanceof Blob)) return showBar({ text: errorText(r.error) })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(r)
  a.download = backup ? 'yarrmatey-backup.zip' : 'yarrmatey.opml'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 60000)
  if (backup) {
    state.lastExport = Date.now()
    void engine.setLastExport(Date.now())
    changed()
  }
}

const FEW = 5

/** What a newer version changes, as its commits say. */
function Changes({ titles }: { titles: string[] }) {
  const [all, setAll] = useState(false)
  return (
    <div class="changes">
      <ul aria-label="What’s new">{(all ? titles : titles.slice(0, FEW)).map((t, i) => <li key={i}>{t}</li>)}</ul>
      {titles.length > FEW && <button type="button" class="more" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show less' : 'Show more'}<Icon name="down" /></button>}
    </div>
  )
}

export function AppSettings() {
  const s = useStore()
  useKeyed()
  const [report, setReport] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [openIn, setOpenIn] = usePref('openIn')
  const [links, setLinks] = usePref('links')
  useEffect(() => void follow(), [])
  const about = aboutUpdate(s.status.app, s.update, s.fresh)
  const removed = [...s.feeds.values()].filter((f: Feed) => f.deletedAt && Date.now() / 1000 - f.deletedAt < WEEK)
  const load = async (file: File | undefined) => {
    if (!file) return
    if (file.size > 5 << 20) return setReport(['That file is larger than 5 MB.'])
    setBusy(true)
    setReport([])
    const before = new Set(s.feeds.keys())
    const r = await engine.importList(await file.text()).catch(() => ({ error: 'internal' }) as const)
    if (r.error !== undefined) { setBusy(false); return setReport([errorText(r.error)]) }
    const lines = [`${r.added} added.`]
    if (r.existing) lines.push(`${r.existing} you already follow.`)
    if (r.invalid) lines.push(`${r.invalid} with an address that isn’t allowed: ${r.invalidNames.join(', ')}`)
    if (r.skipped.sources) lines.push(`${r.skipped.sources} beyond the limit of 2,000 sources weren’t added.`)
    if (r.skipped.levels) lines.push(`${r.skipped.levels} nested too deeply weren’t added.`)
    if (r.skipped.sections) lines.push(`${r.skipped.sections} sections beyond the limit of 200 went to Other.`)
    setReport([...lines, 'Checking the new feeds…'])
    await engine.refresh('manual')
    const failed = [...state.feeds.values()].filter(f => !before.has(f.id) && f.error)
    setReport([...lines, ...(failed.length ? failed.map(f => `${nameOf(f)}: ${errorText(f.error!)}`) : r.added ? ['All the new feeds loaded.'] : [])])
    setBusy(false)
  }
  return (
    <div class="screen">
      <Header title="Settings" />
      <div class="scroll form">
        <p class="quiet">{s.status.lastRun ? `Last checked ${fullDate(s.status.lastRun)}.` : 'Not checked yet.'} {!!s.status.backup?.at && `Backed up ${fullDate(s.status.backup.at)}.`} {s.status.queued > 0 && `${s.status.queued} changes waiting to be sent.`}</p>
        <div class="list"><button type="button" onClick={() => newSection(() => {})}><span>New section</span></button>
          <button type="button" onClick={() => push(() => <Stats />)}><span>Stats</span></button>
          {saysKeys() && <button type="button" onClick={showKeys}><span>Keys</span><kbd aria-hidden="true">?</kbd></button>}
          <button type="button" onClick={() => void update()}><span>{s.updating ? 'Updating…' : 'Update the app'}{about && <small>{about}</small>}</span></button>
        </div>
        {!s.fresh && !!s.status.app.titles?.length && <Changes titles={s.status.app.titles} />}
        <h2>Reading</h2>
        <div class="list">
          <label><span>Read links here</span><input type="checkbox" checked={links !== 'away'} onChange={e => setLinks(e.currentTarget.checked ? '' : 'away')} /></label>
          {canShare && (
            <label><span>Open links in</span>
              <select aria-label="Open links in" value={openIn === 'share' ? openIn : ''} onChange={e => setOpenIn(e.currentTarget.value)}>
                <option value="">Browser</option>
                <option value="share">Share menu</option>
              </select></label>
          )}
        </div>
        <h2>Subscriptions</h2>
        <div class="list">
          <label class={busy ? 'disabled' : ''}><span>Import a list<small>An OPML file from another reader</small></span>
            <input type="file" accept=".opml,.xml,text/xml,text/x-opml" disabled={busy} onChange={e => { const el = e.currentTarget; void load(el.files?.[0]); el.value = '' }} /></label>
          <button type="button" onClick={() => void download(false)}><span>Export the list<small>OPML</small></span></button>
          <button type="button" onClick={() => void download(true)}><span>Download a backup<small>Subscriptions and everything in Read later</small></span></button>
        </div>
        <div role="status">{report.map(l => <p key={l} class="note">{l}</p>)}</div>
        <p class="note">Exported files contain your feeds’ full addresses. Some paid feeds have a private key in theirs, so don’t share the file.</p>
        {removed.length > 0 && (
          <>
            <h2>Recently unsubscribed</h2>
            <div class="list">{removed.map(f => (
              <button type="button" key={f.id} onClick={() => void act({ type: 'restore', feed: f.id })}><span>{nameOf(f)}<small>{ago(f.deletedAt!)}</small></span><span>Restore</span></button>
            ))}</div>
          </>
        )}
      </div>
    </div>
  )
}
