import { expect, test } from 'vitest'
import { linkId, picture, readable } from './links.ts'

test('what opens here, and what goes to the browser', () => {
  for (const x of ['https://blog.example/p/a-walk', 'http://example.com/?p=12', 'https://en.wikipedia.org/wiki/Cat', 'https://notx.com/a', 'https://a.example/v1.2', 'https://x.com/a/status/1', 'https://twitter.com/a_b/status/12?s=20']) expect(readable(x), x).toBe(true)
  for (const x of ['https://example.com', 'https://example.com/#top', 'https://www.youtube.com/watch?v=1', 'https://x.com/a', 'https://x.com/a/status/1/photo/1', 'https://github.com/a/b', 'https://a.example/Paper.PDF?x=1', 'mailto:me@example.com', 'ftp://example.com/a', 'nonsense']) expect(readable(x), x).toBe(false)
  expect(readable('https://x.com/a/status/1', true)).toBe(false)
  expect(readable('https://blog.example/p/a-walk', true)).toBe(true)
})

test('what is shown as a picture, and what only ends like one', () => {
  for (const x of ['https://a.example/full.JPG', 'https://a.example/a.png?w=2000#x', 'https://substackcdn.com/image/fetch/f_auto/https%3A%2F%2Fs3.example%2Fa.png', 'https://miro.medium.com/v2/resize:fit:1400/a.webp', 'https://pbs.twimg.com/media/Ab?format=jpg&name=large', 'https://i.redd.it/a.png', 'https://raw.githubusercontent.com/a/b/main/x.svg']) expect(picture(x), x).toBe(true)
  for (const x of ['https://en.wikipedia.org/wiki/File:Cat.jpg', 'https://de.wikipedia.org/wiki/Datei:Cat.jpg', 'https://github.com/a/b/blob/main/x.png', 'https://gitlab.com/a/b/-/blob/main/x.png', 'https://a.example/post?img=x.png', 'https://a.example/png', 'data:image/png;base64,x.png', 'nonsense.png']) expect(picture(x), x).toBe(false)
})

test('what a link leads to has the same id everywhere, below 0', () => {
  const a = linkId('https://example.com/a')
  expect(a).toBe(linkId('https://example.com/a#part'))
  expect(a).toBe(-6349054602347192) // it's saved under this, so it can never change
  const all = Array.from({ length: 5000 }, (_, n) => linkId('https://example.com/' + n))
  expect(new Set(all).size).toBe(5000)
  expect(all.every(n => n < 0 && Number.isSafeInteger(n))).toBe(true)
})
