import { useEffect, useRef, useState } from 'preact/hooks'
import { ago } from '../core/format.ts'
import type { Item, Saved } from '../core/types.ts'
import { useSwipe } from './gestures.ts'
import { itemChoices, openMenu, undo } from './parts.tsx'
import { browsersOwn, Post } from './Post.tsx'
import { byFinger, useHold } from './Ring.tsx'
import { act, engine, useStore } from './store.ts'

const hint = <span class="hint" aria-hidden="true"><b>Remove</b><b /></span>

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
  const remove = (i: Item) => {
    void act({ type: 'unsave', item: i.id })
    undo('Removed from Read later', () => void act({ type: 'save', item: i.id }))
  }
  const choices = (i: Item) => {
    const c = itemChoices(i, 'feed')
    return { ...c, items: c.items.map(x => (x.icon === 'save' ? { ...x, run: () => remove(i) } : x)) }
  }
  const menu = (i: Item) => { const c = choices(i); openMenu(c.title, c.items) }
  const find = (el: HTMLElement) => {
    const a = el.closest<HTMLElement>('article')
    const item = a && shown.find(i => i.id === Number(a.dataset.item))
    return item ? { a, item } : null
  }
  useHold(list, start => {
    const f = !browsersOwn(start) && find(start)
    return f ? choices(f.item) : null
  })
  useSwipe(list, (side, start) => {
    const f = side === 'right' && find(start)
    return f ? { el: f.a.querySelector<HTMLElement>('.post')!, leaves: true, commit: () => remove(f.item) } : null
  })
  return (
    <>
      <header class="bar"><h1>Read later</h1></header>
      <div class="scroll" ref={list} onContextMenu={e => { const f = find(e.target as HTMLElement); if (f && !browsersOwn(e.target as Element)) { e.preventDefault(); if (!byFinger(e)) menu(f.item) } }}>
        {items && !shown.length && <p class="empty">Nothing saved. Swipe a post left to keep it here.</p>}
        {shown.map(i => <Post key={i.id} item={i} brief from={`${i.feedTitle} · saved ${ago(i.savedAt / 1000)}`} hint={hint} onMenu={menu} />)}
      </div>
    </>
  )
}
