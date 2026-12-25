import { expect, test, vi } from 'vitest'
import { Speech } from './speech.ts'

const piece = (text: string, ms: number, follows: number, starts: [number, string][] = []) => {
  const list = new TextEncoder().encode(JSON.stringify(starts)), at = 16 + list.length
  const b = new Uint8Array(at + text.length), head = new DataView(b.buffer)
  head.setUint32(0, text.length); head.setUint32(4, ms); head.setUint32(8, follows); head.setUint32(12, list.length)
  b.set(list, 16)
  b.set(new TextEncoder().encode(text), at)
  return b
}
const body = (bytes: Uint8Array[], size: number) => new ReadableStream<Uint8Array>({
  start(c) {
    const all = new Uint8Array(bytes.flatMap(b => [...b]))
    for (let i = 0; i < all.length; i += size) c.enqueue(all.slice(i, i + size))
    c.close()
  },
})
const three = [piece('one', 4000, 7000, [[0, 'Où?'], [1500, 'There.']]), piece('', 2000, 5000), piece('three', 3000, 0, [[500, 'End.']])]
const says = (s: Speech) => Promise.all(s.pieces.map(p => p.sound.text()))

test.each([1, 7, 1000])('takes in the pieces, however they arrive (%i bytes at a time)', async size => {
  const s = new Speech(1, 'x'), more = s.more = vi.fn()
  await s.read(body(three, size))
  expect(await says(s)).toEqual(['one', '', 'three'])
  expect(s.pieces.map(p => [p.at, p.length])).toEqual([[0, 4], [4, 2], [6, 3]])
  expect([s.done, s.length, more.mock.calls.length]).toEqual([true, 9, 3])

  const again = new Speech(1, 'x') // from where it was kept
  await again.read(s.whole().stream() as ReadableStream<Uint8Array>)
  expect(await says(again)).toEqual(['one', '', 'three'])
  expect(again.done).toBe(true)
})

test('one that was cut off isn’t done, and goes on from the whole pieces it has', async () => {
  const s = new Speech(1, 'x')
  await s.read(body([three[0], three[1].slice(0, 5)], 6))
  expect([s.done, s.pieces.length, s.length]).toEqual([false, 1, 11])
  await s.read(body(three.slice(1), 6))
  expect([s.done, s.length]).toEqual([true, 9])
  expect(await says(s)).toEqual(['one', '', 'three'])
})

test('finds the piece for a time', async () => {
  const s = new Speech(1, 'x')
  expect(s.find(0)).toBe(-1)
  await s.read(body(three.slice(0, 2), 100))
  expect([0, 3.9, 4, 5.9, 6, 8].map(t => s.find(t))).toEqual([0, 0, 1, 1, -1, -1])
  await s.read(body(three.slice(2), 100))
  expect([6, 8.9, 9, 99].map(t => s.find(t))).toEqual([2, 2, 2, 2])
})

test('knows which sentence is being said', async () => {
  const s = new Speech(1, 'x')
  await s.read(body(three, 10))
  expect(s.starts).toEqual([{ at: 0, text: 'Où?' }, { at: 1.5, text: 'There.' }, { at: 6.5, text: 'End.' }])
  expect([0, 1.4, 1.5, 6.4, 6.5, 99].map(s.sentence)).toEqual([0, 0, 1, 1, 2, 2])
})
