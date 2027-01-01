import { expect, test } from 'vitest'
import { couldFollow, credit, leadsAway, linkId, picture, readable, through } from './links.ts'

test('what opens here, and what goes to the browser', () => {
  for (const x of ['https://blog.example/p/a-walk', 'http://example.com/?p=12', 'https://en.wikipedia.org/wiki/Cat', 'https://notx.com/a', 'https://a.example/v1.2', 'https://x.com/a/status/1', 'https://twitter.com/a_b/status/12?s=20', 'https://bsky.app/profile/a-b.example/post/3l6oveex3ii2l', 'https://bsky.app/profile/did:plc:z72i/post/3l6?ref_src=embed', 'https://m.example/@a/1']) expect(readable(x), x).toBe(true)
  for (const x of ['https://example.com', 'https://example.com/#top', 'https://www.youtube.com/watch?v=1', 'https://x.com/a', 'https://x.com/a/status/1/photo/1', 'https://bsky.app/profile/a.example', 'https://bsky.app/profile/a.example/feed/x', 'https://github.com/a/b', 'https://m.example/@a', 'https://a.example/Paper.PDF?x=1', 'mailto:me@example.com', 'ftp://example.com/a', 'nonsense']) expect(readable(x), x).toBe(false)
  expect(readable('https://x.com/a/status/1', true)).toBe(false)
  const sky = 'https://bsky.app/profile/a.example/post/3l6'
  expect(readable(sky, true)).toBe(false)
  expect(readable(sky, false, sky)).toBe(false) // its video
  expect(readable('https://m.example/@a/1', true)).toBe(true) // Mastodon's embeds don't have the text
  expect(readable('https://blog.example/p/a-walk', true)).toBe(true)
})

test('a title leads away only if it’s surely to another site than its source’s', () => {
  for (const [link, site, away] of [
    ['https://other.example/a', 'https://links.test/', true],
    ['https://news.co.uk/a', 'https://links.co.uk', true],
    ['https://www.links.test/a', 'http://links.test', false],
    ['https://blog.links.test/a', 'https://www.links.test/', false],
    ['https://blog.xyz.io/a', 'https://xyz.io/', false],
    ['https://a.blogs.test/1', 'https://b.blogs.test/', false], // whether those are one, nothing says
    ['https://other.example/a', undefined, false],
    ['nonsense', 'https://links.test/', false],
  ] as const) expect(leadsAway(link, site), link).toBe(away)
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

test('what led to a post is known from the source on, and only goes back over itself once', () => {
  const [b, c] = ['https://b.example/1', 'https://c.example/1'].map(link => ({ id: linkId(link), feed: 0, link, title: link }))
  const one = through({ id: 5, feed: 1, title: 'Links', link: 'https://a.example/5', published: 9 }, 'A', b.link)
  expect(one).toEqual([{ item: 5, feed: 1, source: 'A', title: 'Links', link: 'https://a.example/5', published: 9 }])
  const two = through({ ...b, via: one }, 'b.example', c.link)
  expect(two.map(v => v.source)).toEqual(['A', 'b.example'])
  expect(through({ ...c, via: two }, 'c.example', b.link)).toEqual(one) // back to where it had been
  let long = one
  for (let n = 0; n < 20; n++) long = through({ id: -100 - n, feed: 0, via: long }, 's' + n, 'https://z.example/' + n)
  expect(long.map(v => v.source)).toEqual(['A', 's11', 's12', 's13', 's14', 's15', 's16', 's17', 's18', 's19'])
})

test('credit goes to the nearest first, as far as each has an address', () => {
  const via = [{ item: 5, feed: 1, source: 'A' }, { item: -7, source: 'b.example', link: 'https://b.example/1' }]
  expect(credit({ id: -8, feed: 0, title: 'C', link: 'https://c.example/1', via })).toBe('C\nhttps://c.example/1\nvia b.example https://b.example/1\nvia A')
  // A post that only leads there has the same address.
  expect(credit({ id: -8, feed: 0, title: 'C', link: 'https://c.example/1', via: [{ item: 5, feed: 1, source: 'A', link: 'https://c.example/1' }] })).toBe('C\nhttps://c.example/1\nvia A')
})

test('a site can be added unless it’s a source already, or nobody’s own', () => {
  const known = [undefined, 'not an address', 'https://www.a.example/feed']
  for (const [site, can] of [['b.example', true], ['a.example', false], ['x.com', false]] as const) expect(couldFollow(site, known), site).toBe(can)
})
