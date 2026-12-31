import { expect, test } from 'vitest'
import { turns } from './passed.ts'

test('scrolling through the space reads the last ones in turn, the very last at its end', () => {
  const at = (n: number) => (x: number) => turns(n, x, 256, 0, 120)
  expect([0, 80, 90, 160, 180, 250, 256].map(at(3))).toEqual([0, 0, 1, 1, 2, 2, 3])
  expect([0, 120, 130, 250].map(at(2))).toEqual([0, 0, 1, 1])
  expect([220, 230, 254].map(at(8))).toEqual([6, 7, 7])
  expect(at(8)(255.2)).toBe(8) // a display can stop short of the end by part of a pixel
  expect(at(0)(256)).toBe(0)
})

test('the pull reads those that couldn’t be scrolled to', () => {
  expect([0, 50, 60, 120, 900].map(p => turns(2, 0, 256, p, 120))).toEqual([0, 0, 1, 2, 2])
  expect([0, 119, 120].map(p => turns(2, 200, 256, p, 120))).toEqual([1, 1, 2])
  expect([0, 60, 120].map(p => turns(2, 0, 0, p, 120))).toEqual([0, 1, 2])
})
