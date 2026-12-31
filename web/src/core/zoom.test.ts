import { expect, test } from 'vitest'
import { bound, closest, near, toward, WHOLE } from './zoom.ts'

const room = { w: 400, h: 600, below: 60 } // the caption's room, which it leaves once it's closer

test('what’s under the finger stays under it', () => {
  const on = (v: { s: number; x: number; y: number }, x: number, y: number) => [(x - v.x) / v.s, (y - v.y) / v.s]
  const a = { s: 2, x: 30, y: -50 }, b = toward(a, 5, 120, -80)
  expect(b.s).toBe(5)
  expect(on(b, 120, -80)).toEqual(on(a, 120, -80))
  const c = toward(a, 3, 120, -80, 150, -20) // two fingers that also moved
  expect(on(c, 150, -20)[0]).toBeCloseTo(on(a, 120, -80)[0])
  expect(on(c, 150, -20)[1]).toBeCloseTo(on(a, 120, -80)[1])
})

test('it can’t be lost off the side, or left smaller than it began', () => {
  const size = { w: 400, h: 300 }
  expect(bound({ s: 0.4, x: 90, y: 9 }, size, room, 4)).toEqual(WHOLE)
  // Sideways up to its edges. It isn't as tall as the room yet, so there it's in the middle.
  expect(bound({ s: 2, x: 900, y: 500 }, size, room, 4)).toEqual({ s: 2, x: 200, y: 30 })
  expect(bound({ s: 2, x: -900, y: 0 }, size, room, 4)).toEqual({ s: 2, x: -200, y: 30 })
  // Its top gets to the top, and its end to where the caption was.
  expect(bound({ s: 4, x: 0, y: 9999 }, size, room, 4).y).toBe(300)
  expect(bound({ s: 4, x: 0, y: -9999 }, size, room, 4).y).toBe(-240)
  expect(bound({ s: 4, x: 10, y: 20 }, size, room, 4)).toEqual({ s: 4, x: 10, y: 20 })
})

test('a double tap is close enough to read by, whatever the shape', () => {
  expect(near({ w: 400, h: 300 }, room, 4)).toBe(2.5)
  expect(near({ w: 60, h: 600 }, room, 30)).toBeCloseTo(400 / 60) // a long one is as wide as the room
  expect(closest({ w: 60, h: 600 }, 1000)).toBeGreaterThan(1000 / 60) // and every pixel can be seen
  expect(closest({ w: 100, h: 100 }, 100)).toBe(4)
})
