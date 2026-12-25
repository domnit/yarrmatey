// Browsers take only WebM or MP4 a bit at a time, and a piece of speech is an
// Ogg file. The sound in it stays as it is; only what's around it changes.

export const WEBM = 'audio/webm; codecs="opus"'

const PACKET = 20 // ms of sound in each: `frame` in internal/speak
const CLUSTER = 30000 // ms. Times in one are counted from its start, in 16 bits.

/** What's in an Ogg file: two packets about it, then its sound. */
export function packets(ogg: Uint8Array): Uint8Array[] {
  const out: Uint8Array[] = []
  let part: number[] = []
  for (let at = 0; at + 27 <= ogg.length; ) {
    const sizes = ogg.subarray(at + 27, at + 27 + ogg[at + 26])
    at += 27 + sizes.length
    for (const n of sizes) {
      for (let i = at; i < at + n; i++) part.push(ogg[i])
      at += n
      if (n < 255) { out.push(new Uint8Array(part)); part = [] } // a full one goes on, maybe on the next page
    }
  }
  return out
}

type Bytes = ArrayLike<number>
const text = (s: string) => new TextEncoder().encode(s)
const uint = (n: number, size: number) => Array.from({ length: size }, (_, i) => Math.floor(n / 256 ** (size - 1 - i)) & 255)

function join(parts: Bytes[]) {
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) { all.set(p, at); at += p.length }
  return all
}

/** One element: its id, its size in four bytes, and what's in it. */
const element = (id: number[], ...parts: Bytes[]) => join([id, uint(0x10000000 + parts.reduce((n, p) => n + p.length, 0), 4), ...parts])

/** Makes a WebM file of a piece that's this many seconds long. */
export function webm(ogg: Uint8Array, length: number): Uint8Array<ArrayBuffer> {
  const [head, , ...sound] = packets(ogg)
  const skip = head[10] + head[11] * 256 // samples, at 48 kHz, before it really starts
  const clusters: Uint8Array[] = []
  const end = Math.min(sound.length, Math.ceil(length * 1000 / PACKET)) // the next piece starts there
  for (let n = 0; n < end; n += CLUSTER / PACKET) {
    clusters.push(element([0x1f, 0x43, 0xb6, 0x75],
      element([0xe7], uint(n * PACKET, 4)),
      ...sound.slice(n, Math.min(end, n + CLUSTER / PACKET)).map((p, i) => element([0xa3], [0x81, ...uint(i * PACKET, 2), 0x80], p))))
  }
  return join([
    element([0x1a, 0x45, 0xdf, 0xa3],
      element([0x42, 0x86], [1]), element([0x42, 0xf7], [1]), element([0x42, 0xf2], [4]), element([0x42, 0xf3], [8]),
      element([0x42, 0x82], text('webm')), element([0x42, 0x87], [4]), element([0x42, 0x85], [2])),
    element([0x18, 0x53, 0x80, 0x67],
      element([0x15, 0x49, 0xa9, 0x66], element([0x2a, 0xd7, 0xb1], uint(1e6, 3)), element([0x4d, 0x80], text('YarrMatey')), element([0x57, 0x41], text('YarrMatey'))), // times are in ms
      element([0x16, 0x54, 0xae, 0x6b], element([0xae],
        element([0xd7], [1]), element([0x73, 0xc5], [1]), element([0x83], [2]), element([0x86], text('A_OPUS')), element([0x63, 0xa2], head),
        element([0x56, 0xaa], uint(Math.round(skip / 48 * 1e6), 4)), element([0x56, 0xbb], uint(8e7, 4)),
        element([0xe1], element([0xb5], [0x47, 0x3b, 0x80, 0]), element([0x9f], [1])))), // 48000, as a float
      ...clusters),
  ])
}
