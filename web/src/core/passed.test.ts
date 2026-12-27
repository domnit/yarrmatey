import { expect, test } from 'vitest'
import { passed, turns } from './passed.ts'

test('a short post is read once its title has left the top', () => {
  expect(passed(10, 160, 700)).toBe(false)
  expect(passed(-20, 130, 700)).toBe(false)
  expect(passed(-30, 120, 700)).toBe(true)
  expect(passed(-150, 0, 700)).toBe(true)
})

test('a long one is read at its end, not before that has come up a little', () => {
  expect(passed(-2000, 900, 700)).toBe(false)
  expect(passed(-2200, 700, 700)).toBe(false)
  expect(passed(-2248, 652, 700)).toBe(true)
})

test('one that fills most of the display waits for enough of it to leave', () => {
  expect(passed(0, 640, 700)).toBe(false)
  expect(passed(-130, 510, 700)).toBe(true)
})

test('the last ones take turns, over one push through the space and the pull', () => {
  const at = (x: number) => turns(3, x, 256 + 120)
  expect([0, 100, 126, 245, 256, 370, 376].map(at)).toEqual([0, 0, 1, 1, 2, 2, 3])
  expect(turns(3, 900, 376)).toBe(3)
  expect(turns(0, 100, 376)).toBe(0)
  expect(turns(2, 0, 0)).toBe(0)
})
