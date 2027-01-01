// Small choices that belong to this device alone.
import { useEffect, useReducer } from 'preact/hooks'

type Key =
  | 'order' // the source list's: 'name', or anything else for the newest first
  | 'openIn' // 'share', or anything else to open
  | 'links' // 'away', or anything else to read what they lead to here
  | 'posts' // 'collapsed', or anything else to start open, where their source doesn't say
  | 'speed' // how fast things play

const now = new Map<Key, string>()
const listeners = new Set<() => void>()

export function pref(key: Key): string {
  if (!now.has(key)) {
    let v = ''
    try { v = localStorage.getItem(key) ?? '' } catch { /* storage is off */ }
    now.set(key, v)
  }
  return now.get(key)!
}

export function setPref(key: Key, v: string) {
  now.set(key, v)
  try { localStorage.setItem(key, v) } catch { /* it lasts until the app closes */ }
  for (const f of [...listeners]) f()
}

export function usePref(key: Key): [string, (v: string) => void] {
  const [, bump] = useReducer((n: number, _: void) => n + 1, 0)
  useEffect(() => {
    const f = () => bump()
    listeners.add(f)
    return () => { listeners.delete(f) }
  }, [])
  return [pref(key), v => setPref(key, v)]
}
