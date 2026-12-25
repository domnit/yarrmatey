// Whether the window is wide enough to keep the source list beside what's open.
import { useEffect, useReducer } from 'preact/hooks'

export const wide = matchMedia('(min-width: 900px)') // style.css has the same number
/** Whether it's a finger that points. style.css asks the same. */
export const touch = matchMedia('(pointer: coarse)')

export function useWide(): boolean {
  const [, bump] = useReducer((n: number, _: void) => n + 1, 0)
  useEffect(() => {
    const f = () => bump()
    wide.addEventListener('change', f)
    return () => wide.removeEventListener('change', f)
  }, [])
  return wide.matches
}
