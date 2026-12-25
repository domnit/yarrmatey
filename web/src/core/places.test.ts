import { beforeEach, expect, test } from 'vitest'
import { hours } from './stats.ts'
import { clock, minutes, textLength } from './format.ts'
import { remembered } from './places.ts'

const disk = new Map<string, string>()
beforeEach(() => {
  disk.clear()
  globalThis.localStorage = { getItem: (k: string) => disk.get(k) ?? null, setItem: (k: string, v: string) => void disk.set(k, v) } as Storage
})

test('what is remembered of a post is there next time, and the oldest goes first', () => {
  const p = remembered<number>('p', 2)
  p.set(1, 10); p.set(2, 20); p.set(1, 11); p.set(3, 30)
  expect([1, 2, 3].map(i => remembered<number>('p', 2).get(i))).toEqual([11, undefined, 30])
  p.delete(1)
  expect(remembered<number>('p', 2).get(1)).toBeUndefined()
})

test('nothing breaks if what was stored makes no sense, or nothing can be', () => {
  disk.set('p', '{"no')
  expect(remembered('p').get(1)).toBeUndefined()
  globalThis.localStorage = { getItem() { throw new Error() }, setItem() { throw new Error() } } as unknown as Storage
  const p = remembered<number>('p')
  p.set(1, 5)
  expect(p.get(1)).toBe(5)
})

test('a length of time reads like a clock', () => {
  expect([0, 9.9, 75, 3600, 3675].map(clock)).toEqual(['0:00', '0:09', '1:15', '1:00:00', '1:01:15'])
})

test('times are added up by the hour of the day here', () => {
  const at = (d: number, h: number, m: number) => new Date(2026, 5, d, h, m).getTime() / 1000
  const n = hours([[at(1, 8, 0), 2], [at(2, 8, 30), 1], [at(2, 23, 0), 4]])
  expect(n).toHaveLength(24)
  expect([n[8], n[23], n[0]]).toEqual([3, 4, 0])
})

test('how long a post takes', () => {
  expect([0, 599, 600, 2000, 2200, 14000].map(minutes)).toEqual(['', '', '1 min', '1 min', '2 min', '10 min'])
  expect(textLength('<p>One <a href="https://x.example/">two</a><sup data-note="1">1</sup> &amp;</p><aside data-note="1"><p>Not this</p></aside>')).toBe(9)
})
