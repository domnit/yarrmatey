import { expect, test } from 'vitest'
import { atEnd, into, turns } from './passed.ts'

test('scrolling through the space reads the last ones in turn, the very last at its end', () => {
  const at = (n: number) => (x: number) => turns(n, x, 256, 0, 120)
  expect([0, 80, 90, 160, 180, 250, 256].map(at(3))).toEqual([0, 0, 1, 1, 2, 2, 3])
  expect([0, 120, 130, 250].map(at(2))).toEqual([0, 0, 1, 1])
  expect([220, 230, 253].map(at(8))).toEqual([6, 7, 7])
  expect([1, 3, 8].map(n => at(n)(254.7))).toEqual([1, 3, 8]) // the space measured short by part of a pixel
  expect(at(0)(256)).toBe(0)
})

test('wherever scrolling on began, the end of the space is reached at the end of the list', () => {
  const read = (room: number, n = 2) => (left: number) => { const s = into(left, 256, room); return turns(n, s.x, s.whole, 0, 120) }
  expect([256, 130, 120, 5, 0].map(read(Infinity))).toEqual([0, 0, 1, 1, 2])
  expect([200, 110, 90, 5, 0].map(read(200))).toEqual([0, 0, 1, 1, 2]) // put back with this much left
  expect([60, 0].map(read(60, 1))).toEqual([0, 1])
  expect([20, 0].map(read(20, 1))).toEqual([0, 0]) // so little is a slip, which mustn't take back what was just put back
})

test('the pull reads those that couldn’t be scrolled to', () => {
  expect([0, 50, 60, 120, 900].map(p => turns(2, 0, 256, p, 120))).toEqual([0, 0, 1, 2, 2])
  expect([0, 119, 120].map(p => turns(2, 200, 256, p, 120))).toEqual([1, 1, 2])
  expect([0, 60, 120].map(p => turns(2, 0, 0, p, 120))).toEqual([0, 1, 2])
})

test('a list is at its end where a phone stops, which can be over a pixel short of it', () => {
  const short = (by: number) => atEnd({ scrollTop: 1262 - by, clientHeight: 763, scrollHeight: 2025 })
  expect([0, 0.889, 1.048, 1.5, 3, 40].map(short)).toEqual([true, true, true, true, false, false])
})
