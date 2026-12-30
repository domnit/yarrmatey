import type { RefObject } from 'preact'
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks'
import type { Speech } from '../core/speech.ts'
import type { Item } from '../core/types.ts'
import { aloudFrom, seek, seekAhead, sound, useSound } from './audio.ts'
import { reduced, scrollTo } from './gestures.ts'

const UNSAID = 'pre, figcaption, .mark, .fold, .alt, video' // internal/speak leaves these out
const BLOCK = 'p, li, h1, h2, h3, h4, h5, h6, td, th, dt, dd, blockquote, div'
const FAR = 500 // characters that can be skipped to find a sentence, unless it's there only once: the post may have been edited

// Where each open post that's being read aloud has what's being said.
const spots = new Map<HTMLElement, () => Range | null | undefined>()
let wanted: { post: number; glide: boolean } | null = null // gone to once it's open
for (const e of ['pointerdown', 'wheel', 'keydown']) addEventListener(e, () => { wanted = null }, { capture: true, passive: true }) // they've gone on

const squeeze = (s: string) => s.replace(/\s+/g, '')

type Span = [from: number, to: number] // in the characters of a post, without its spaces

/** Finds sentences in a post on the page. Spaces don't count, since they can
 *  differ from what the server has. */
class Text {
  readonly root: Element
  private all = ''
  private nodes: { node: globalThis.Text; from: number }[] = []
  private spans: (Span | null)[] = []
  private ranges: (Range | null)[] = []
  private at = 0 // the end of the last one

  /** Whether it's still what's on the page. */
  is = (root: Element) => this.root === root && !!this.nodes[0]?.node.isConnected

  constructor(root: Element) {
    this.root = root
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, n =>
      n instanceof Element ? (n.matches(UNSAID) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP) : NodeFilter.FILTER_ACCEPT)
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const s = squeeze(n.nodeValue!)
      this.nodes.push({ node: n as globalThis.Text, from: this.all.length })
      this.all += s
    }
  }

  /** Where the character is that has this many before it. */
  private place(i: number): [Node, number] {
    const { node, from } = this.nodes.findLast(n => n.from <= i)!
    let left = i - from, at = 0
    for (; /\s/.test(node.data[at]) || left--; at++);
    return [node, at]
  }

  range([from, to]: Span): Range {
    const r = document.createRange(), [end, after] = this.place(to - 1)
    r.setStart(...this.place(from))
    r.setEnd(end, after + 1)
    return r
  }

  /** Where each sentence is, or null for one that isn't there. */
  find(s: Speech): (Range | null)[] {
    for (const { text } of s.starts.slice(this.ranges.length)) {
      const t = squeeze(text), i = t ? this.all.indexOf(t, this.at) : -1
      const span: Span | null = i < 0 || (i - this.at > FAR && this.all.indexOf(t, i + 1) >= 0) ? null : [i, i + t.length]
      this.spans.push(span)
      this.ranges.push(span && this.range(span))
      if (span) this.at = span[1]
    }
    return this.ranges
  }

  /** About where the sentences around an element are that are still to come. */
  coming(el: Element): Span[] {
    const block = el.closest(BLOCK) ?? this.root, nodes = this.nodes.filter(n => block.contains(n.node)), out: Span[] = []
    let at = nodes[0]?.from
    const text = nodes.map(({ node }) => (node.previousSibling?.nodeName === 'BR' ? '\n' : '') + node.data).join('')
    for (const { segment } of new Intl.Segmenter(undefined, { granularity: 'sentence' }).segment(text)) {
      const to = at + squeeze(segment).length
      if (to > at && at >= this.at) out.push([at, to])
      at = to
    }
    return out
  }

  /** When what's at a place is said, once that has come. */
  when(s: Speech, at: number): number | undefined {
    this.find(s)
    return s.starts[this.spans.findIndex(x => x && x[1] > at)]?.at
  }

  /** How much of what's still to come is before a place. */
  part = (at: number) => (at - this.at) / (this.all.length - this.at)
}

/** Marks the sentence that's being said in an open post, keeps it in sight for
 *  whoever is following, and goes to one that's tapped. */
export function Follow({ item, text }: { item: Item; text: RefObject<HTMLElement | null> }) {
  useSound()
  const speech = aloudFrom(item)
  const found = useRef<Text | null>(null)
  const was = useRef(-1)
  const n = speech ? speech.sentence(sound.at) : -1
  const ahead = speech ? sound.ahead : null

  const words = () => {
    const root = text.current?.firstElementChild
    if (root && !found.current?.is(root)) found.current = new Text(root)
    return root ? found.current : null
  }
  const ranges = () => (speech && words()?.find(speech)) || []

  useLayoutEffect(() => {
    found.current = null
    was.current = -1
    if (!speech) return
    const el = text.current!
    // Not every sentence is on the page. It's after the last one that is.
    spots.set(el, () => (sound.ahead ? words()?.range(sound.ahead.span) : undefined) ?? ranges().slice(0, speech.sentence(sound.at) + 1).findLast(Boolean))
    if (wanted?.post === item.id) {
      const { glide } = wanted
      wanted = null
      requestAnimationFrame(() => go(el, glide)) // once the screen has been put where it opens
    }
    return () => { spots.delete(el) }
  }, [speech])

  useLayoutEffect(() => {
    if (!speech || (n < 0 && !ahead)) return
    const all = ranges(), r = ahead ? words()?.range(ahead.span) : all[n], before = all.slice(0, n).findLast(Boolean), next = Math.abs(n - was.current) === 1
    was.current = n
    if (!r || !('highlights' in CSS)) return
    const h = new Highlight(r)
    CSS.highlights.set('said', h)
    if (next && before && !ahead && sound.playing) keepInSight(before, r, text.current!)
    return () => { if (CSS.highlights.get('said') === h) CSS.highlights.delete('said') }
  }, [speech, n, ahead])

  useEffect(() => {
    const el = text.current!
    if (!speech) return
    const tap = (e: MouseEvent) => {
      if (e.defaultPrevented || (e.target as Element).closest('a, button, .fold') || !getSelection()?.isCollapsed) return
      const on = (r: Range | null) => !!r && [...r.getClientRects()].some(b => e.clientX >= b.left && e.clientX <= b.right && e.clientY >= b.top - 4 && e.clientY <= b.bottom + 4)
      const i = ranges().findIndex(on)
      if (i >= 0) return seek(speech.starts[i].at, item)
      const w = words(), at = e.target as Element
      if (!w || speech.done || at.closest(UNSAID)) return
      const span = w.coming(at).find(s => on(w.range(s)))
      if (span) seekAhead(span, () => w.when(speech, span[0]), w.part(span[0]))
    }
    el.dataset.said = ''
    el.addEventListener('click', tap)
    return () => { delete el.dataset.said; el.removeEventListener('click', tap) }
  }, [speech])
  return null
}

/** How far down a list is with a sentence near its top. */
const below = (list: HTMLElement, r: Range) => list.scrollTop + r.getBoundingClientRect().top - list.getBoundingClientRect().top - list.clientHeight * 0.2

function go(el: HTMLElement, glide: boolean) {
  const list = el.closest<HTMLElement>('.scroll'), spot = spots.get(el)
  if (!list || !spot?.()) return false
  const to = () => { const r = spot(); return r ? below(list, r) : list.scrollTop }
  if (glide) scrollTo(list, to, () => {})
  else list.scrollTop = to()
  return true
}

/** Goes to the sentence that's being said in a post, or once it's open there.
 *  `post` is it, if it's on the screen. */
export function goToSaid(item: Item, post?: HTMLElement | null) {
  if (!aloudFrom(item)) return false
  const el = post && [...spots.keys()].find(el => post.contains(el))
  wanted = el ? null : { post: item.id, glide: !!post }
  return !!el && go(el, true)
}

/** Scrolls on once the voice has gone past what shows, but only if the sentence
 *  before did show: otherwise they're reading somewhere else. */
function keepInSight(before: Range, now: Range, el: HTMLElement) {
  const list = el.closest<HTMLElement>('.scroll')
  if (!list) return
  const view = list.getBoundingClientRect(), a = before.getBoundingClientRect(), b = now.getBoundingClientRect()
  if (a.bottom < view.top || a.top > view.bottom || (b.top >= view.top && b.bottom <= view.bottom)) return
  list.scrollTo({ top: below(list, now), behavior: reduced.matches ? 'auto' : 'smooth' })
}
