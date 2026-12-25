import { useEffect, useRef, useState } from 'preact/hooks'
import { clock } from '../core/format.ts'
import type { Item, Saved } from '../core/types.ts'
import { sourceOf, stop, toggle, useSound } from './audio.ts'
import { openFeed } from './feedactions.tsx'
import { scrollTo, settled, useSwipe } from './gestures.ts'
import { top, useNav } from './nav.ts'
import { IconButton } from './parts.tsx'
import { read } from './ReadLater.tsx'
import { state } from './store.ts'

/** Goes to the post it's in: on the screen that's open, or over it. */
function show(i: Item | Saved) {
  const open = [...document.querySelectorAll<HTMLElement>('.home > .pane, .layer:not(.over, .leaving)')].at(-1)
  const a = open?.dataset.row !== 'later' && open?.querySelector<HTMLElement>(`article[data-item="${i.id}"]`), list = a && a.closest<HTMLElement>('.scroll')
  if (list) scrollTo(list, a, () => {})
  else if ('feedTitle' in i && state.saved.has(i.id)) read(i)
  else openFeed(i.feed, 'catchup', undefined, i.id)
}

/** What's playing, under everything, until it ends or is put away. */
export function Playing() {
  useNav()
  const { item, playing, at, length } = useSound()
  const [last, setLast] = useState<Item | Saved | null>(null) // still sliding away
  const pushed = useRef(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (item) return setLast(item)
    if (pushed.current) { pushed.current = false; setLast(null) }
    else settled(() => setLast(now => (now === last ? null : now)))
  }, [item])
  useSwipe(box, () => ({ el: box.current!.firstElementChild as HTMLElement, host: box.current!, leaves: true, commit: () => { pushed.current = true; stop() } }))
  const i = item ?? last
  return (
    <div ref={box}>
      {i && (
        <aside key={i.id} class={item ? 'playing' : 'playing leaving'} aria-label="Playing" inert={!item || !!top()?.sheet}>
          <span class="far" style={{ transform: `scaleX(${length ? Math.min(1, at / length) : 0})` }} />
          <IconButton icon={playing ? 'pause' : 'play'} filled={!playing} label={playing ? 'Pause' : 'Play'} hotkey="p" onClick={() => toggle()} />
          <button type="button" class="what" onClick={() => show(i)}><span class="name">{i.title || i.excerpt || 'Untitled'}</span><small>{sourceOf(i)}</small></button>
          <span class="left">{length ? '−' + clock(length - at) : ''}</span>
          <IconButton icon="close" label="Stop" onClick={stop} />
        </aside>
      )}
    </div>
  )
}
