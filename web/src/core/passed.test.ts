import { expect, test } from 'vitest'
import { turns } from './passed.ts'

test('scrolling reads all of the last ones but the very last, which takes the whole pull', () => {
  const at = (n: number) => (x: number, pull = 0) => turns(n, x, 256, pull, 120)
  expect([0, 80, 90, 160, 180, 256].map(x => at(3)(x))).toEqual([0, 0, 1, 1, 2, 2])
  expect([0, 120, 130, 256].map(x => at(2)(x))).toEqual([0, 0, 1, 1])
  expect([220, 230, 256].map(x => at(8)(x))).toEqual([6, 7, 7])
  expect([60, 110, 120, 900].map(p => at(8)(256, p))).toEqual([7, 7, 8, 8])
  expect(at(1)(256)).toBe(0)
  expect(at(0)(100, 120)).toBe(0)
})

test('with no space left to scroll, the pull reads them all', () => {
  expect([0, 50, 60, 120].map(p => turns(2, 0, 0, p, 120))).toEqual([0, 0, 1, 2])
})

test('without a finger there is no pull, so the end of the space reads the last', () => {
  expect([120, 130, 250, 256].map(x => turns(2, x, 256, 0, 0))).toEqual([0, 1, 1, 2])
  expect(turns(2, 0, 0, 0, 0)).toBe(0)
})
