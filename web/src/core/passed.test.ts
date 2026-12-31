import { expect, test } from 'vitest'
import { turns } from './passed.ts'

test('the last ones take turns, over one push through the space and the pull', () => {
  const at = (x: number) => turns(3, x, 256 + 120)
  expect([0, 100, 126, 245, 256, 370, 376].map(at)).toEqual([0, 0, 1, 1, 2, 2, 3])
  expect(turns(3, 900, 376)).toBe(3)
  expect(turns(0, 100, 376)).toBe(0)
  expect(turns(2, 0, 0)).toBe(0)
})
