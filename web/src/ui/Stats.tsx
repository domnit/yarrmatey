import { useEffect, useState } from 'preact/hooks'
import type { ComponentChildren } from 'preact'
import { ago, errorText } from '../core/format.ts'
import { hours } from '../core/stats.ts'
import { nameOf, type Feed, type Stats as Numbers } from '../core/types.ts'
import { openFeed } from './feedactions.tsx'
import { Header, SiteIcon } from './parts.tsx'
import { engine, useStore } from './store.ts'

const DAY = 86400, MOST = 8
const hour = (h: number) => new Date(2000, 0, 1, h).toLocaleTimeString(undefined, { hour: 'numeric' })
const count = (n: number, one: string) => `${n.toLocaleString()} ${one}${n === 1 ? '' : 's'}`

/** Sources in a row each, the longest bar for the first. */
function Rank({ title, rows }: { title: string; rows: { feed: Feed; n?: number; says?: ComponentChildren; note?: string }[] }) {
  if (!rows.length) return null
  const most = rows[0].n ?? 0
  return (
    <section>
      <h2>{title}</h2>
      <ul>{rows.slice(0, MOST).map(({ feed: f, n, says, note }) => (
        <li key={f.id}><button type="button" class="main" onClick={() => openFeed(f.id)}>
          <SiteIcon feed={f} />
          <span class="of"><span class="name">{nameOf(f)}</span>{n !== undefined && <i style={{ transform: `scaleX(${n / most})` }} />}{note && <small>{note}</small>}</span>
          <span class="n">{says ?? n!.toLocaleString()}</span>
        </button></li>
      ))}</ul>
    </section>
  )
}

function Day({ times }: { times: Numbers['times'] }) {
  const n = hours(times), most = Math.max(...n)
  if (!most) return null
  return (
    <section>
      <h2>When you read</h2>
      <div class="day" role="img" aria-label={`Most often around ${hour(n.indexOf(most))}`}>
        {n.map((x, h) => <span key={h} title={`${hour(h)}: ${x.toLocaleString()}`}><i style={{ transform: `scaleY(${x / most})` }} />{h % 6 === 0 && <small>{hour(h)}</small>}</span>)}
      </div>
    </section>
  )
}

export function Stats() {
  const s = useStore()
  const [v, set] = useState<Numbers | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true, fresh = false
    void engine.stats().then(v => { if (live && !fresh && v) set(v) })
    void engine.freshStats().catch(() => ({ error: 'internal' })).then(v => {
      if (!live) return
      if ('error' in v) return setError(v.error)
      fresh = true
      set(v)
    })
    return () => { live = false }
  }, [])
  const now = Date.now() / 1000
  const of = (n: (f: Numbers['feeds'][number]) => number, note?: (f: Numbers['feeds'][number]) => string) =>
    (v?.feeds ?? []).flatMap(x => { const feed = s.feeds.get(x.id); return feed && !feed.deletedAt && n(x) > 0 ? [{ feed, n: n(x), note: note?.(x) }] : [] }).sort((a, b) => b.n - a.n)
  const sum = (n: (f: Numbers['feeds'][number]) => number) => (v?.feeds ?? []).reduce((t, f) => t + n(f), 0).toLocaleString()
  const quiet = [...s.feeds.values()].filter(f => !f.deletedAt && f.latest?.published && now - f.latest.published > 90 * DAY)
    .sort((a, b) => a.latest!.published - b.latest!.published).map(feed => ({ feed, says: <time>{ago(feed.latest!.published)}</time> }))
  return (
    <div class="screen">
      <Header title="Stats" />
      <div class="scroll form stats">
        {!v && error && <p class="quiet" role="status">{errorText(error)}</p>}
        {v && (
          <>
            <p class="quiet">{now - v.first < v.days * DAY && v.first ? `Since ${new Date(v.first * 1000).toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}` : `The last ${v.days} days`}</p>
            <dl>
              <div><dt>New posts</dt><dd>{sum(f => f.new)}</dd></div>
              <div><dt>Opened</dt><dd>{sum(f => f.opened)}</dd></div>
              <div><dt>Saved</dt><dd>{sum(f => f.saved)}</dd></div>
            </dl>
            <Rank title="Opened most" rows={of(f => f.visits, f => (f.opened ? count(f.opened, 'post') + ' opened' : ''))} />
            <Day times={v.times} />
            <Rank title="Posted most" rows={of(f => f.new)} />
            <Rank title="Only ever skipped" rows={of(f => (f.skipped > 2 && !f.visits ? f.skipped : 0))} />
          </>
        )}
        <Rank title="Gone quiet" rows={quiet} />
      </div>
    </div>
  )
}
