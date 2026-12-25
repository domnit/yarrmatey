import { useEffect, useRef, useState } from 'preact/hooks'
import { ago, errorText } from '../core/format.ts'
import { day } from '../core/trial.ts'
import { nameOf, type Candidate, type Linked } from '../core/types.ts'
import { back } from './nav.ts'
import { Header, Icon, newSection, showBar } from './parts.tsx'
import { engine, useStore } from './store.ts'

/** Sites the sources link to. It's the last list there was, so that nothing
 *  moves under a finger, and the next time there's a newer one. */
function LinkedTo({ pick }: { pick: (site: string) => void }) {
  const s = useStore()
  const [sites, set] = useState<Linked[]>([])
  useEffect(() => {
    let live = true
    void engine.linked().then(async was => {
      if (live && was) set(was)
      const now = await engine.freshLinked()
      if (live && !was?.length && !('error' in now)) set(now)
    }).catch(() => {})
    return () => { live = false }
  }, [])
  if (!sites.length) return null
  return (
    <section class="linked">
      <h2>Your sources link to</h2>
      <ul>{sites.slice(0, 8).map(x => (
        <li key={x.site}><button type="button" onClick={() => pick(x.site)}>
          <span><span class="name">{x.site}</span><small>{x.feeds.flatMap(id => { const f = s.feeds.get(id); return f && !f.deletedAt ? [nameOf(f)] : [] }).join(', ')}</small></span>
          <span class="n">{x.posts}</span><Icon name="plus" />
        </button></li>
      ))}</ul>
    </section>
  )
}

export function AddSource({ address = '', section: initial = '' }: { address?: string; section?: string }) {
  const s = useStore()
  const [url, setUrl] = useState(address)
  const [section, setSection] = useState(initial)
  const [found, setFound] = useState<Candidate[] | null>(null)
  const [picked, setPicked] = useState(0)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [trial, setTrial] = useState(false)
  const [days, setDays] = useState('30')
  const input = useRef<HTMLInputElement>(null)
  // A shared address only fills the box. Nothing is fetched until you tap.
  useEffect(() => { if (!address) input.current?.focus({ preventScroll: true }) }, [])

  const find = async (address: string) => {
    if (!address || busy) return
    setBusy('Looking for feeds…'); setError(''); setFound(null); setPicked(0)
    const r = await engine.preview(address).catch(() => ({ error: 'internal' }))
    setBusy('')
    if (r.error !== undefined) setError(errorText(r.error))
    else setFound((r as { feeds: Candidate[] }).feeds)
  }
  const n = Number(days), fits = Number.isInteger(n) && n >= 1 && n <= 365 // the server has the same limit
  const subscribe = async () => {
    const c = found![picked]
    setBusy('Subscribing…'); setError('')
    const r = await engine.subscribe(c.url, c.title, section, trial ? n : 0).catch(() => ({ error: 'internal' }))
    setBusy('')
    if (r.error !== undefined) return setError(errorText(r.error))
    back(() => showBar({ text: trial ? `Trying ${c.title || 'this source'} until ${day(Date.now() / 1000 + n * 86400)}` : `Subscribed to ${c.title || 'this source'}` }))
  }
  const c = found?.[picked]
  return (
    <div class="screen">
      <Header title="Add a source" />
      <div class="scroll form">
        <form onSubmit={e => { e.preventDefault(); void find(url.trim()) }}>
          <label for="address">Feed or site address</label>
          <input id="address" ref={input} type="text" inputMode="url" autocomplete="off" autocapitalize="off" spellcheck={false} placeholder="example.com" value={url}
            onInput={e => { setUrl(e.currentTarget.value); setFound(null); setError('') }} />
          {!found && <button type="submit" class="primary" disabled={!url.trim() || !!busy}>Find feed</button>}
        </form>
        <p role="status">{busy}</p>
        {error && <p class="error" role="alert">{error}</p>}
        {!found && !busy && !url.trim() && <LinkedTo pick={site => { setUrl(site); void find(site) }} />}
        {found && found.length > 1 && (
          <fieldset>
            <legend>This site has {found.length} feeds</legend>
            {found.map((f, i) => (
              <label key={f.url} class="choice"><input type="radio" name="feed" checked={i === picked} onChange={() => setPicked(i)} />{f.title || f.url}</label>
            ))}
          </fieldset>
        )}
        {c && (
          <>
            <h2>{c.title || 'Untitled feed'}</h2>
            <ul class="headlines preview">
              {c.items.map((i, n) => <li key={n}><span class="headline">{i.title || i.excerpt || 'Untitled'}</span><time>{ago(i.published)}</time></li>)}
              {!c.items.length && <li class="quiet">This feed has no posts yet.</li>}
            </ul>
            <label for="section">Section</label>
            <select id="section" value={section} onChange={e => {
              const v = e.currentTarget.value
              if (v === '+') { e.currentTarget.value = section; newSection(setSection) } else setSection(v)
            }}>
              <option value="">Other</option>
              {s.sections.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
              <option value="+">New section…</option>
            </select>
            <div class="try">
              <label><input type="checkbox" checked={trial} onChange={e => setTrial(e.currentTarget.checked)} />Try it for</label>
              <input type="number" inputMode="numeric" min={1} max={365} aria-label="Days" value={days} onInput={e => { setDays(e.currentTarget.value); setTrial(true) }} />
              <span>{n === 1 ? 'day' : 'days'}</span>
            </div>
            <button type="button" class="primary" onClick={() => void subscribe()} disabled={!!busy || (trial && !fits)}>{trial && fits ? `Try for ${n} ${n === 1 ? 'day' : 'days'}` : 'Subscribe'}</button>
          </>
        )}
      </div>
    </div>
  )
}
