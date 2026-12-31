import { posted } from '../core/format.ts'
import { couldFollow, credit, siteOf } from '../core/links.ts'
import type { Item, Via } from '../core/types.ts'
import { AddSource } from './AddSource.tsx'
import { openFeed } from './feedactions.tsx'
import { openLinked } from './Linked.tsx'
import { back, push } from './nav.ts'
import { aim, copy, IconButton, Sheet, SiteIcon } from './parts.tsx'
import { sourceName, state, useStore } from './store.ts'

/** Opens a post that led to another: in its source, or else as what a link leads to. */
function opening(via: Via[], n: number) {
  const { feed, item, link, title = '' } = via[n], f = feed && state.feeds.get(feed)
  if (f && !f.deletedAt && !f.erased) return () => openFeed(f.id, 'catchup', undefined, item)
  return link && (() => openLinked(link, title, undefined, via.slice(0, n)))
}

/** The way to a saved post, from the source it was found through. */
function Found({ item }: { item: Item }) {
  const s = useStore()
  const known = [...s.feeds.values()].flatMap(f => (f.deletedAt || f.erased ? [] : [f.url, f.site]))
  const via = item.via!, last = { item: item.id, source: siteOf(item.link!), title: item.title, link: item.link, published: item.published }
  const added = new Set<string>() // a site that's there twice has one button
  return (
    <Sheet title="Found through" class="found">
      <header><h2>Found through</h2><button type="button" onClick={() => { void copy(credit(item), 'Credit'); back() }}>Copy</button></header>
      <ol>{[...via, last].map((v: Via, n) => {
        const go = n < via.length && opening(via, n), name = sourceName(v), site = !v.feed && v.link ? siteOf(v.link) : ''
        const adds = site && !added.has(site) && couldFollow(site, known)
        added.add(site)
        const says = <><SiteIcon feed={s.feeds.get(v.feed ?? 0)} name={name} /><span><b>{v.title || 'Untitled'}</b><small>{[name, v.published && posted(v.published), v === last && item.author].filter(Boolean).join(' · ')}</small></span></>
        return (
          <li key={v.item} class={v === last ? 'next last' : 'next'}>
            {go ? <button type="button" class="main" onClick={() => back(go)}>{says}</button> : <div class="main">{says}</div>}
            {adds && <IconButton icon="plus" label={`Add ${site}`} onClick={() => back(() => push(() => <AddSource address={site} />))} />}
          </li>
        )
      })}</ol>
    </Sheet>
  )
}

export function showVia(item: Item) {
  aim()
  push(() => <Found item={item} />, { sheet: true })
}
