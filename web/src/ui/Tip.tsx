import type { ComponentChildren } from 'preact'
import { pref, setPref, usePref } from './prefs.ts'

type Name = 'list' | 'feed'

/** Says what a gesture does, once, at the bottom where nothing has to move.
 *  Doing it puts the tip away for good, and so does "Got it". */
export function Tip({ name, children }: { name: Name; children: ComponentChildren }) {
  const [known, know] = usePref(`tip-${name}`)
  if (known) return null
  return <p class="tip"><span>{children}</span><button type="button" onClick={() => know('1')}>Got it</button></p>
}

export const learned = (name: Name) => { if (!pref(`tip-${name}`)) setPref(`tip-${name}`, '1') }
