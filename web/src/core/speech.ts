// A post read aloud, as the server sends it: a few files, each as soon as it's
// made, that play one after another. internal/speak writes them.

/** One of them. Times are in seconds. */
export interface Piece { sound: Uint8Array; at: number; length: number }

/** When a sentence of the post starts. */
export interface Start { at: number; text: string }

export class Speech {
  readonly id: number
  readonly html?: string // its text, if it's in no source: the server may not have it
  name = '' // the hash of its text, once that's known
  pieces: Piece[] = []
  starts: Start[] = []
  left = 0 // about how long what's still to come is
  done = false
  failed = false
  stale = false // it's of an older text than the post has now
  outdated = false // its post was edited, so the rest of it can't come
  /** Runs when there's more of it, or there won't be. */
  more?: () => void
  readonly stop = new AbortController()
  private raw: Uint8Array<ArrayBuffer>[] = []

  constructor(id: number, html?: string) { this.id = id; this.html = html }

  /** How much of it is here, in seconds. */
  get here(): number {
    const last = this.pieces.at(-1)
    return last ? last.at + last.length : 0
  }

  get length(): number { return this.here + this.left }

  /** The piece that's playing at a time, or -1 if it isn't here yet. */
  find(at: number): number {
    const n = this.pieces.findIndex(p => at < p.at + p.length)
    return n < 0 && this.done ? this.pieces.length - 1 : n
  }

  /** The sentence that's said at a time, or -1 before the first. */
  sentence = (at: number): number => this.starts.findLastIndex(s => s.at <= at + 0.01)

  /** Stops it from coming, unless all of it has. */
  cancel() { if (!this.done) this.stop.abort() }

  /** Takes in all that comes. It's done only if the last piece says so. The end
   *  is waited for even then, since the browser caches only what was read to it. */
  async read(body: ReadableStream<Uint8Array>) {
    const r = body.getReader()
    let had = new Uint8Array(0)
    for (;;) {
      const { value, done } = await r.read()
      if (done) return
      if (this.done) continue
      const all = new Uint8Array(had.length + value.length)
      all.set(had)
      all.set(value, had.length)
      had = all
      for (; had.length >= 16; ) {
        const head = new DataView(had.buffer, had.byteOffset), from = 16 + head.getUint32(12), size = from + head.getUint32(0)
        if (had.length < size) break
        const at = this.here
        const raw = had.slice(0, size)
        this.raw.push(raw)
        this.pieces.push({ sound: raw.subarray(from), at, length: head.getUint32(4) / 1000 })
        for (const [ms, text] of JSON.parse(new TextDecoder().decode(had.subarray(16, from))) as [number, string][]) this.starts.push({ at: at + ms / 1000, text })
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
