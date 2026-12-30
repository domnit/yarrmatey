import { expect, test } from 'vitest'
import { readable } from './links.ts'

test('what opens here, and what goes to the browser', () => {
  for (const x of ['https://blog.example/p/a-walk', 'http://example.com/?p=12', 'https://en.wikipedia.org/wiki/Cat', 'https://notx.com/a', 'https://a.example/v1.2']) expect(readable(x), x).toBe(true)
  for (const x of ['https://example.com', 'https://example.com/#top', 'https://www.youtube.com/watch?v=1', 'https://x.com/a/status/1', 'https://github.com/a/b', 'https://a.example/Paper.PDF?x=1', 'mailto:me@example.com', 'ftp://example.com/a', 'nonsense']) expect(readable(x), x).toBe(false)
})
