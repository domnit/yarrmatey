// A post read aloud, as the server sends it: a few files, each as soon as it's
// made, that play one after another. internal/speak writes them.

/** One of them. Times are in seconds. */
export interface Piece { sound: Blob; at: number; length: number }

export class Speech {
  readonly id: number
  readonly name: string // what it's kept under
  pieces: Piece[] = []
  left = 0 // about how long what's still to come is
  done = false
  failed = false
  /** Runs when there's more of it, or there won't be. */
  more?: () => void
  readonly stop = new AbortController()
  private raw: Uint8Array<ArrayBuffer>[] = []

  constructor(id: number, name: string) {
    this.id = id
    this.name = name
  }

  get length(): number {
    const last = this.pieces.at(-1)
    return last ? last.at + last.length + this.left : 0
  }

  /** The piece that's playing at a time, or -1 if it isn't here yet. */
  find(at: number): number {
    const n = this.pieces.findIndex(p => at < p.at + p.length)
    return n < 0 && this.done ? this.pieces.length - 1 : n
  }

  /** Takes in all that comes. It's done only if the last piece says so. */
  async read(body: ReadableStream<Uint8Array>) {
    const r = body.getReader()
    let had = new Uint8Array(0)
    while (!this.done) {
      const { value, done } = await r.read()
      if (done) return
      const all = new Uint8Array(had.length + value.length)
      all.set(had)
      all.set(value, had.length)
      had = all
      for (; had.length >= 12; ) {
        const head = new DataView(had.buffer, had.byteOffset), size = 12 + head.getUint32(0)
        if (had.length < size) break
        const last = this.pieces.at(-1)
        this.raw.push(had.slice(0, size))
        this.pieces.push({ sound: new Blob([had.slice(12, size)], { type: 'audio/ogg' }), at: last ? last.at + last.length : 0, length: head.getUint32(4) / 1000 })
        this.left = head.getUint32(8) / 1000
        this.done = !this.left
        had = had.subarray(size)
        this.more?.()
      }
    }
  }

  /** All of it, for `read` to take in again. */
  whole = () => new Blob(this.raw)
}
