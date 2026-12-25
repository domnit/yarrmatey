import { useRef } from 'preact/hooks'
import { clock, playtime } from '../core/format.ts'
import type { Item } from '../core/types.ts'
import { begun, coming, faster, heardOf, seek, speed, toggle, useSound } from './audio.ts'
import { IconButton } from './parts.tsx'
import { isComing, isHere, lengthHere, speakable } from './spoken.ts'
import { useStore } from './store.ts'

/** Plays or pauses a post. It spins until there's something to hear. */
function PlayButton({ item, label, tab }: { item: Item; label: string; tab?: number }) {
  const s = useSound(), on = s.item?.id === item.id && s.playing, busy = on && coming()
  return <IconButton icon={busy ? 'coming' : on ? 'pause' : 'play'} filled={!on} class={busy ? 'spin' : ''} busy={busy} label={on ? 'Pause' : label} hotkey="p" tabIndex={tab} onClick={() => toggle(item)} />
}

/** Plays what comes with a post, from where it was left. */
export function Listen({ item }: { item: Item }) {
  useSound()
  const [at, length] = heardOf(item)
  return (
    <div class="listen">
      <PlayButton item={item} label="Play" />
      <input type="range" aria-label="How far" aria-valuetext={clock(at)} min={0} max={length || 1} step="any" value={length ? at : 0} disabled={!length} onInput={e => seek(Number(e.currentTarget.value), item)} />
      <span class="left">{length ? '−' + clock(length - at) : ''}</span>
      <button type="button" class="speed" aria-label={`Speed, ${speed()}×`} onClick={faster}>{speed()}×</button>
    </div>
  )
}

/** Has an open post read aloud. Once it was, it's played like anything else
 *  that comes with a post, and that stays, so that nothing moves. */
export function ReadAloud({ item }: { item: Item }) {
  useSound()
  useStore()
  const shown = useRef(false)
  if (begun(item) && speakable(item)) shown.current = true
  return shown.current ? <Listen item={item} /> : null
}

/** What starts that. Beside a post it's there all along, and under a finger
 *  only until there's more to press. */
export function ReadButton({ item, desk, tab }: { item: Item; desk?: boolean; tab?: number }) {
  useSound()
  useStore()
  if (!speakable(item) || (!desk && begun(item))) return null
  return <PlayButton item={item} label="Listen" tab={tab} />
}

/** Says of a post in Read later that it can be listened to anywhere. */
export function Kept({ item }: { item: Item }) {
  useStore()
  return isHere(item.id) ? <span>{playtime(lengthHere(item.id))} audio</span> : isComing(item.id) ? <span>Getting audio</span> : null
}
