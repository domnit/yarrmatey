import type { RefObject } from 'preact'
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks'
import { playtime } from '../core/format.ts'
import type { Item } from '../core/types.ts'
import { clearQueue, heardOf, playNow, queued, reorder, setSpeed, sourceOf, speed, SPEEDS, unqueue, useSound } from './audio.ts'
import { hold, release, useGlide, useSwipe } from './gestures.ts'
import { useKeys } from './keys.ts'
import { back, push, top } from './nav.ts'
import { Hint, IconButton, Sheet, SiteIcon } from './parts.tsx'
import { lengthHere, upNext } from './spoken.ts'
import { state } from './store.ts'

const app = () => document.getElementById('app')!

/** How long is left to hear of a post, or 0 until that's known. */
function leftOf(i: Item) {
  const [at, length] = heardOf(i), all = length || upNext(i.id)?.length || lengthHere(i.id)
  return Math.max(0, all - at)
}

/** Lets a row be dragged to another place by its handle, by a finger or a
 *  mouse. The others make room as it goes. Nothing re-renders until it's let go. */
function useSort(list: RefObject<HTMLElement | null>, key: string) {
  const rows = (transition: string) => { for (const r of list.current!.children as Iterable<HTMLElement> & HTMLCollection) { r.style.transform = ''; r.style.transition = transition } }
  // They're where they were dropped until `useGlide` has seen that, and slide from there.
  useLayoutEffect(() => rows('none'), [key])
  useGlide(list, key)
  useLayoutEffect(() => rows(''), [key])
  useEffect(() => {
    const ol = list.current!
    let id = -1, y0 = 0, from = 0, to = 0, row: HTMLElement | null = null
    const all = () => [...ol.children] as HTMLElement[]
    const end = () => {
      row?.classList.remove('held')
      row = null
      id = -1
    }
    const down = (e: PointerEvent) => {
      const grip = (e.target as Element).closest('.grip')
      if (!grip || e.button) return
      e.stopPropagation() // it isn't the menu that's pulled down
      if (row || !e.isPrimary) return
      row = grip.closest('li')!
      id = e.pointerId; y0 = e.clientY; from = to = all().indexOf(row)
      row.classList.add('held')
      ol.setPointerCapture(id)
    }
    const move = (e: PointerEvent) => {
      if (e.pointerId !== id || !row) return
      const rows = all()
      if (rows[from] !== row) return end() // it has begun to play, or another has
      const h = row.offsetHeight, y = Math.max(-from * h, Math.min((rows.length - 1 - from) * h, e.clientY - y0))
      to = from + Math.round(y / h)
      hold(row, `translate3d(0,${y}px,0)`)
      rows.forEach((r, i) => { if (r !== row) r.style.transform = i > from && i <= to ? `translate3d(0,${-h}px,0)` : i < from && i >= to ? `translate3d(0,${h}px,0)` : '' })
    }
    const up = (e: PointerEvent) => {
      if (e.pointerId !== id) return
      const was = row, post = Number(was?.dataset.item)
      end()
      if (!was) return
      if (e.type === 'pointerup' && to !== from) reorder(post, to)
      else release(...all())
    }
    ol.addEventListener('pointerdown', down)
    ol.addEventListener('pointermove', move)
    ol.addEventListener('pointerup', up)
    ol.addEventListener('pointercancel', up)
    return () => {
      ol.removeEventListener('pointerdown', down)
      ol.removeEventListener('pointermove', move)
      ol.removeEventListener('pointerup', up)
      ol.removeEventListener('pointercancel', up)
    }
  }, [])
}

function Queue() {
  useSound()
  const queue = queued()
  const list = useRef<HTMLOListElement>(null)
  const key = queue.map(i => i.id).join(), left = queue.map(leftOf)
  useSort(list, key)
  useEffect(() => { if (!queue.length && top()?.above) back() }, [!queue.length])
  useLayoutEffect(() => {
    const sheet = list.current!.closest<HTMLElement>('.sheet')!
    app().style.setProperty('--raised', sheet.offsetHeight + 'px') // the message with Undo goes over it
  }, [key])
  useEffect(() => () => { app().style.removeProperty('--raised') }, [])
  useSwipe(list, (side, start) => {
    const li = side === 'left' && start.closest<HTMLElement>('li'), i = li && queued().find(q => q.id === Number(li.dataset.item))
    return i ? { el: li.querySelector<HTMLElement>('.next')!, leaves: true, label: 'Remove', commit: () => unqueue(i) } : null
  })
  const at = () => queue.findIndex(i => i.id === Number(document.activeElement?.closest<HTMLElement>('li')?.dataset.item))
  const go = (n: number) => list.current!.querySelectorAll<HTMLElement>('.main')[Math.max(0, Math.min(queue.length - 1, n))]?.focus()
  const step = (e: KeyboardEvent, way: -1 | 1) => {
    const n = at()
    if (!e.shiftKey) return go(n + way)
    if (queue[n]) reorder(queue[n].id, Math.min(queue.length - 1, n + way))
  }
  useKeys(list, () => ({
    ArrowDown: e => step(e, 1), ArrowUp: e => step(e, -1), q: () => back(),
    x: () => {
      const n = at()
      if (!queue[n]) return
      go(n + 1 < queue.length ? n + 1 : n - 1)
      unqueue(queue[n])
    },
  }))
  const total = left.every(Boolean) ? left.reduce((a, b) => a + b, 0) : 0
  return (
    <Sheet title="Queue" class="queue">
      <header><h2>Up next{total ? `, ${playtime(total)}` : ''}</h2><button type="button" onClick={clearQueue}>Clear</button></header>
      <ol ref={list}>
        {queue.map((i, n) => {
          const f = state.feeds.get(i.feed), name = i.title || i.excerpt || 'Untitled'
          return (
            <li key={i.id} class="swipe" data-item={i.id}>
              <Hint left="close" />
              <div class="next">
                <button type="button" class="main" onClick={() => playNow(i)}>
                  {f ? <SiteIcon feed={f} /> : <span class="site letter" aria-hidden="true">{[...sourceOf(i)][0]?.toUpperCase()}</span>}
                  <span><b>{name}</b><small>{sourceOf(i)}{left[n] ? `, ${playtime(left[n])}` : ''}</small></span>
                </button>
                <IconButton icon="close" class="out" label={`Remove ${name}`} hotkey="x" tabIndex={-1} onClick={() => unqueue(i)} />
                <IconButton icon="grip" class="grip" label={`Move ${name}`} tabIndex={-1} onClick={() => {}} />
              </div>
            </li>
          )
        })}
      </ol>
    </Sheet>
  )
}

function Speed() {
  useSound()
  const now = speed()
  return (
    <Sheet title="Speed" class="pace">
      <p>{now.toFixed(1)}×</p>
      <label>0.5<input type="range" aria-label="Speed" aria-valuetext={`${now}×`} min={0.5} max={3} step={0.1} value={now} onInput={e => setSpeed(Number(e.currentTarget.value))} />3</label>
      <div>{SPEEDS.map(v => <button type="button" key={v} aria-current={v === now} onClick={() => back(() => setSpeed(v))}>{v}×</button>)}</div>
    </Sheet>
  )
}

/** Does something from the player, once what lies on it is closed. */
export const onPlayer = (f: () => void) => (top()?.above ? back(f) : f())

function show(view: typeof Queue) {
  const now = top()
  if (now?.above && now.view === views.get(view)) return back()
  onPlayer(() => push(views.get(view)!, { sheet: true, above: true }))
}
const views = new Map([[Queue, () => <Queue />], [Speed, () => <Speed />]])

/** Opens what plays next, or closes it if that's what's open. */
export const showQueue = () => { if (queued().length) show(Queue) }
export const showSpeed = () => show(Speed)
