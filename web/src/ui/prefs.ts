// Small choices that belong to this device alone.
import { useReducer } from 'preact/hooks'

const get = (key: string) => { try { return localStorage.getItem(key) ?? '' } catch { return '' } }
const set = (key: string, value: string) => { try { localStorage.setItem(key, value) } catch { /* private mode: it lasts until closed */ } }

const cache = new Map<string, string>()

export function pref(key: 'openIn'): string {
  if (!cache.has(key)) cache.set(key, get(key))
  return cache.get(key)!
}

export function usePref(key: 'openIn'): [string, (v: string) => void] {
  const [, bump] = useReducer((n: number, _: void) => n + 1, 0)
  return [pref(key), v => { cache.set(key, v); set(key, v); bump() }]
}
