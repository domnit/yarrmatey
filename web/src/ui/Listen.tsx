import { clock } from '../core/format.ts'
import type { Item } from '../core/types.ts'
import { faster, heardOf, seek, speed, toggle, useSound } from './audio.ts'
import { IconButton } from './parts.tsx'

/** Plays what comes with a post, from where it was left. */
export function Listen({ item }: { item: Item }) {
  const s = useSound(), on = s.item?.id === item.id && s.playing
  const [at, length] = heardOf(item)
  return (
    <div class="listen">
      <IconButton icon={on ? 'pause' : 'play'} filled={!on} label={on ? 'Pause' : 'Play'} hotkey="p" onClick={() => toggle(item)} />
      <input type="range" aria-label="How far" aria-valuetext={clock(at)} min={0} max={length || 1} step="any" value={length ? at : 0} disabled={!length} onInput={e => seek(Number(e.currentTarget.value), item)} />
      <span class="left">{length ? '−' + clock(length - at) : ''}</span>
      <button type="button" class="speed" aria-label={`Speed, ${speed()}×`} onClick={faster}>{speed()}×</button>
    </div>
  )
}
