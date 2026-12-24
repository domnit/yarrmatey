import { useEffect, useRef, useState } from 'preact/hooks'
import { ago, errorText } from '../core/format.ts'
import type { Candidate } from '../core/types.ts'
import { back } from './nav.ts'
import { Header, newSection, showBar } from './parts.tsx'
import { engine, useStore } from './store.ts'

export function AddSource({ address = '', section: initial = '' }: { address?: string; section?: string }) {
  const s = useStore()
  const [url, setUrl] = useState(address)
  const [section, setSection] = useState(initial)
  const [found, setFound] = useState<Candidate[] | null>(null)
  const [picked, setPicked] = useState(0)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const input = useRef<HTMLInputElement>(null)
  // A shared address only fills the box. Nothing is fetched until you tap.
  useEffect(() => { if (!address) input.current?.focus({ preventScroll: true }) }, [])

  const look = async (e: Event) => {
    e.preventDefault()
    if (!url.trim() || busy) return
    setBusy('Looking for feeds…'); setError(''); setFound(null); setPicked(0)
    const r = await engine.preview(url.trim()).catch(() => ({ error: 'internal' }))
    setBusy('')
    if (r.error !== undefined) setError(errorText(r.error))
    else setFound((r as { feeds: Candidate[] }).feeds)
  }
  const subscribe = async () => {
    const c = found![picked]
    setBusy('Subscribing…'); setError('')
    const r = await engine.subscribe(c.url, c.title, section).catch(() => ({ error: 'internal' }))
    setBusy('')
    if (r.error !== undefined) return setError(errorText(r.error))
    back(() => showBar({ text: `Subscribed to ${c.title || 'this source'}` }))
  }
  const c = found?.[picked]
  return (
    <div class="screen">
      <Header title="Add a source" />
      <div class="scroll form">
        <form onSubmit={look}>
          <label for="address">Feed or site address</label>
          <input id="address" ref={input} type="text" inputMode="url" autocomplete="off" autocapitalize="off" spellcheck={false} placeholder="example.com" value={url}
            onInput={e => { setUrl(e.currentTarget.value); setFound(null); setError('') }} />
          {!found && <button type="submit" class="primary" disabled={!url.trim() || !!busy}>Find feed</button>}
        </form>
        <p role="status">{busy}</p>
        {error && <p class="error" role="alert">{error}</p>}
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
            <button type="button" class="primary" onClick={() => void subscribe()} disabled={!!busy}>Subscribe</button>
          </>
        )}
      </div>
    </div>
  )
}
