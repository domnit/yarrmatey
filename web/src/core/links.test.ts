import { expect, test } from 'vitest'
import { linkId, readable } from './links.ts'

test('what opens here, and what goes to the browser', () => {
  for (const x of ['https://blog.example/p/a-walk', 'http://example.com/?p=12', 'https://en.wikipedia.org/wiki/Cat', 'https://notx.com/a', 'https://a.example/v1.2', 'https://x.com/a/status/1', 'https://twitter.com/a_b/status/12?s=20']) expect(readable(x), x).toBe(true)
  for (const x of ['https://example.com', 'https://example.com/#top', 'https://www.youtube.com/watch?v=1', 'https://x.com/a', 'https://x.com/a/status/1/photo/1', 'https://github.com/a/b', 'https://a.example/Paper.PDF?x=1', 'mailto:me@example.com', 'ftp://example.com/a', 'nonsense']) expect(readable(x), x).toBe(false)
  expect(readable('https://x.com/a/status/1', true)).toBe(false)
  expect(readable('https://blog.example/p/a-walk', true)).toBe(true)
})

test('what a link leads to has the same id everywhere, below 0', () => {
  const a = linkId('https://example.com/a')
  expect(a).toBe(linkId('https://example.com/a#part'))
  expect(a).toBe(-6349054602347192) // it's saved under this, so it can never change
  const all = Array.from({ length: 5000 }, (_, n) => linkId('https://example.com/' + n))
  expect(new Set(all).size).toBe(5000)
  expect(all.every(n => n < 0 && Number.isSafeInteger(n))).toBe(true)
})
