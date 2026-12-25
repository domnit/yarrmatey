import { expect, test } from 'vitest'
import { packets, webm } from './webm.ts'

const page = (sizes: number[], body: number[]) => [...new TextEncoder().encode('OggS'), ...Array(22).fill(0), sizes.length, ...sizes, ...body]
const head = [...new TextEncoder().encode('OpusHead'), 1, 1, 0x38, 1, 0, 0, 0, 0, 0, 0, 0]
const about = [...page([head.length], head), ...page([8], [...new TextEncoder().encode('OpusTags')])]
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex')
const count = (b: Uint8Array, id: string) => hex(b).split(id).length - 1

test('finds the packets, also one that’s on two pages and one that ends with a full part', () => {
  const long = Array(300).fill(7), full = Array(255).fill(8)
  const ogg = new Uint8Array([...about, ...page([2, 255], [1, 2, ...long.slice(0, 255)]), ...page([45, 255, 0, 1], [...long.slice(255), ...full, 9])])
  expect(packets(ogg).slice(2).map(p => [...p])).toEqual([[1, 2], long, full, [9]])
})

test('has all of the sound, with times that fit', () => {
  const n = 1600 // 32 seconds
  const pages = Array.from({ length: n / 200 }, () => page(Array(200).fill(2), Array(200).fill([0xaa, 0xbb]).flat())).flat()
  const b = webm(new Uint8Array([...about, ...pages]), 32)
  expect(count(b, 'aabb')).toBe(n)
  expect(count(b, '1f43b675')).toBe(2) // clusters
  expect(hex(b)).toContain('e71000000400007530' + 'a310000006' + '81000080' + 'aabb') // the second starts at 30 s, and so does its first packet
  expect(hex(b)).toContain('63a2' + '10000013' + hex(new Uint8Array(head)))
  // What the encoder added at the end would be over the start of the next piece.
  expect(count(webm(new Uint8Array([...about, ...pages]), 31.985), 'aabb')).toBe(n)
  expect(count(webm(new Uint8Array([...about, ...pages]), 31.98), 'aabb')).toBe(n - 1)
})
