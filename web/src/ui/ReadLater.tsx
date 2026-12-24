import { useEffect, useRef, useState } from 'preact/hooks'
import { ago } from '../core/format.ts'
import type { Saved } from '../core/types.ts'
import { ArticleView } from './ArticleView.tsx'
import { useSwipe } from './gestures.ts'
import { push } from './nav.ts'
import { copy, IconButton, openMenu, openOriginal, share, undo } from './parts.tsx'
import { act, engine, useStore } from './store.ts'

export function ReadLater() {
  const s = useStore()
  const list = useRef<HTMLDivElement>(null)
  const [items, setItems] = useState<Saved[] | null>(null)
  useEffect(() => {
    let live = true
    void engine.savedList().then(v => live && setItems(v))
    return () => { live = false }
  }, [s.saved, s.ready])
  const shown = items?.filter(i => s.saved.has(i.id)) ?? []
  const remove = (i: Saved) => {
    void act({ type: 'unsave', item: i.id })
    undo('Removed from Read later', () => void act({ type: 'save', item: i.id }))
  }
  const menu = (i: Saved) => openMenu(i.title || 'Post', [
    { label: 'Remove', run: () => remove(i) },
    i.link && { label: 'Share', run: () => void share(i) },
    i.link && { label: 'Copy link', run: () => void copy(i.link!) },
    i.link && { label: 'Open original', run: () => openOriginal(i.link!) },
  ])
  const find = (el: HTMLElement) => {
    const li = el.closest<HTMLElement>('li[data-item]')
    const item = li && shown.find(i => i.id === Number(li.dataset.item))
    return item ? { li, item } : null
  }
  useSwipe(list, (side, start) => {
    const f = side === 'right' && find(start)
    return f ? { el: f.li.querySelector<HTMLElement>('.row')!, leaves: true, commit: () => remove(f.item) } : null
  })
  return (
    <>
      <header class="bar"><h1>Read later</h1></header>
      <div class="scroll" ref={list} onContextMenu={e => { const f = find(e.target as HTMLElement); if (f) { e.preventDefault(); menu(f.item) } }}>
        {items && !shown.length && <p class="empty">Nothing saved. Swipe a post left to keep it here.</p>}
        <ul>{shown.map(i => (
          <li key={i.id} class="swipe" data-item={i.id}>
            <span class="hint" aria-hidden="true"><b>Remove</b><b /></span>
            <div class="row">
              <button type="button" class="main" onClick={() => push(() => <ArticleView item={i} />)}>
                <span class="text"><span class="name">{i.title || i.excerpt || 'Untitled'}</span><span class="sub">{i.feedTitle} · saved {ago(i.savedAt / 1000)}</span></span>
              </button>
              <IconButton icon="more" label={`Options for ${i.title || 'this post'}`} onClick={() => menu(i)} />
            </div>
          </li>
        ))}</ul>
      </div>
    </>
  )
}
