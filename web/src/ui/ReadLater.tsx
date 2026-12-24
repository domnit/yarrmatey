import { memo } from 'preact/compat'
import { useEffect, useRef, useState } from 'preact/hooks'
import { ago } from '../core/format.ts'
import { type Item, type Saved } from '../core/types.ts'
import { atEnd, useGlide, useLift, useSwipe } from './gestures.ts'
import { backUp, lift } from './Layer.tsx'
import { back, push } from './nav.ts'
import { Header, Hint, Icon, itemChoices, openMenu, undo } from './parts.tsx'
import { browsersOwn, Post } from './Post.tsx'
import { byFinger, useHold } from './Ring.tsx'
import { act, engine, useStore } from './store.ts'

const hint = <Hint right="close" />

const remove = (i: Item) => {
  void act({ type: 'unsave', item: i.id })
  undo('Removed from Read later', () => void act({ type: 'save', item: i.id }))
}

/** What can be done with a saved post. `gone` runs if it's taken away. */
const choices = (i: Item, gone = () => remove(i)) => {
  const c = itemChoices(i, 'feed')
  return { ...c, items: c.items.map(x => (x.icon === 'save' ? { ...x, run: gone } : x)) }
}

/** One saved post. Going back keeps it; lifting it away at its end is being
 *  done with it. */
function SavedPost({ item }: { item: Saved }) {
  const box = useRef<HTMLDivElement>(null)
  const mine = () => choices(item, () => back(() => remove(item)))
  const menu = useRef(() => { const c = mine(); openMenu(c.title, c.items) }).current
  useHold(box, start => (start.closest('article') && !browsersOwn(start) ? mine() : null))
  useLift(box, d => lift(box.current!, d), () => { backUp(box.current!); remove(item) }, () => atEnd(box.current!))
  return (
    <div class="screen">
      <Header title={item.feedTitle} />
      <div class="scroll" ref={box} onContextMenu={e => { const t = e.target as Element; if (t.closest('article') && !browsersOwn(t)) { e.preventDefault(); if (!byFinger(e)) menu() } }}>
        <Post item={item} alone hint={null} onMenu={menu} />
      </div>
      <p class="liftsign" aria-hidden="true"><Icon name="close" />Remove</p>
    </div>
  )
}

const read = (item: Item) => push(() => <SavedPost item={item as Saved} />)

export const ReadLater = memo(function ReadLater() {
  const s = useStore()
  const list = useRef<HTMLDivElement>(null)
  const [items, setItems] = useState<Saved[] | null>(null)
  useEffect(() => {
    let live = true
    void engine.savedList().then(v => live && setItems(v))
    return () => { live = false }
  }, [s.saved, s.ready])
  const shown = items?.filter(i => s.saved.has(i.id)) ?? []
  useGlide(list, shown.map(i => i.id).join())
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
    return f ? { el: f.a.querySelector<HTMLElement>('.post')!, leaves: true, label: 'Remove', commit: () => remove(f.item) } : null
  })
  return (
    <>
      <header class="bar"><h1>Read later</h1></header>
      <div class="scroll" ref={list} onContextMenu={e => { const f = find(e.target as HTMLElement); if (f && !browsersOwn(e.target as Element)) { e.preventDefault(); if (!byFinger(e)) menu(f.item) } }}>
        {items && !shown.length && <p class="empty">Nothing saved.</p>}
        {shown.map(i => <Post key={i.id} item={i} onOpen={read} from={`${i.feedTitle} · saved ${ago(i.savedAt / 1000)}`} hint={hint} onMenu={menu} />)}
      </div>
    </>
  )
})
