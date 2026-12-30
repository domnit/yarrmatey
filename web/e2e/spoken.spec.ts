import { expect, test, type Page, type Route } from '@playwright/test'
import { click, desk, drag, goBack, goTo, open, post, start, title } from './help.ts'

const bar = (page: Page) => page.locator('.playing:not(.leaving)')
const essay = (page: Page, n: number) => page.locator('.pane:not([inert]) article', { hasText: `Essays post ${n}` })
const slider = (page: Page) => bar(page).getByRole('slider')
const at = (page: Page) => slider(page).evaluate((e: HTMLInputElement) => Number(e.value))
const to = (page: Page, s: number) => slider(page).evaluate((e: HTMLInputElement, s) => { e.value = String(s); e.dispatchEvent(new Event('input', { bubbles: true })) }, s)
const spoken = async (page: Page) => Number(await (await page.request.get('/test/spoken')).text())
const kept = (page: Page) => page.evaluate(async () => (await (await caches.open('spoken-2')).keys()).length)
const unfold = async (page: Page, n: number) => {
  await essay(page, n).getByRole('button', { name: 'Show more' }).tap()
  await expect(essay(page, n).getByRole('button', { name: 'Show less' })).toHaveCount(1)
}
const later = async (page: Page, n: number) => {
  await essay(page, n).getByLabel(/^Options for/).tap()
  await page.getByRole('dialog').getByText('Listen later').tap()
}

test('an open post can be read aloud, all of it from one request', async ({ page }) => {
  await start(page, 'spoken')
  await open(page, 'Essays')
  await expect(page.getByRole('button', { name: 'Listen' })).toHaveCount(0) // none is open
  await unfold(page, 1)
  const text = essay(page, 1).locator('.html')
  await expect(slider(page)).toHaveCount(0)
  await essay(page, 1).getByRole('button', { name: 'Listen' }).tap()
  await expect(bar(page)).toContainText('Essays post 1')
  // The bar has the controls. Its post only shows that it plays.
  await expect(essay(page, 1).getByRole('button', { name: 'Pause' })).toHaveCount(1)
  await expect(essay(page, 1).getByRole('slider')).toHaveCount(0)
  await expect.poll(() => at(page)).toBeGreaterThan(0.2)
  await expect(slider(page)).toHaveAttribute('max', '12')
  expect(await spoken(page)).toBe(1)

  // It goes from one piece on to the next, and to any other.
  await to(page, 3.7)
  await expect.poll(() => at(page)).toBeGreaterThan(4.2)
  await expect(essay(page, 1).getByRole('button', { name: 'Pause' })).toBeVisible()
  await to(page, 9)
  await expect.poll(() => at(page)).toBeGreaterThan(9.1)
  expect(await at(page)).toBeLessThan(11)
  await to(page, 1)
  await expect.poll(() => at(page)).toBeGreaterThan(1.1)
  expect(await at(page)).toBeLessThan(4)

  // Paused, it stays where it is put.
  await essay(page, 1).getByRole('button', { name: 'Pause' }).tap()
  await to(page, 8.5)
  await page.waitForTimeout(400)
  expect(await at(page)).toBe(8.5)
  await essay(page, 1).getByRole('button', { name: 'Listen' }).tap()
  await expect.poll(() => at(page)).toBeGreaterThan(8.6)

  // Put away, what's being read stays where it is.
  const was = (await text.boundingBox())!.y
  await bar(page).getByRole('button', { name: 'Stop' }).tap()
  await expect(bar(page)).toHaveCount(0)
  expect((await text.boundingBox())!.y).toBe(was)
  expect(await spoken(page)).toBe(1)
  expect(await kept(page)).toBe(0) // it isn't in Read later
})

test('at its end it stays, to go back in or to save, until it’s put away', async ({ page }) => {
  await start(page, 'spoken')
  await open(page, 'Essays')
  await unfold(page, 1)
  const play = bar(page).getByRole('button', { name: 'Play' })
  await essay(page, 1).getByRole('button', { name: 'Listen' }).tap()
  await expect(slider(page)).toHaveAttribute('max', '12')
  await to(page, 11.7)
  await expect(play).toBeVisible()
  await expect.poll(() => at(page)).toBe(12)
  await page.waitForTimeout(400)
  await expect(bar(page)).toHaveCount(1)

  // Back a little, it goes on from there.
  await to(page, 9)
  await play.tap()
  await expect.poll(() => at(page)).toBeGreaterThan(9.1)
  await to(page, 11.7)
  await expect(play).toBeVisible()

  // It can still be saved, from the audio that's here.
  await later(page, 1)
  await expect.poll(() => kept(page)).toBe(1)
  expect(await spoken(page)).toBe(1)

  // Played again, it starts over, whether or not it was put away first.
  await play.tap()
  await expect.poll(() => at(page)).toBeGreaterThan(0.1)
  expect(await at(page)).toBeLessThan(4)
  await to(page, 11.7)
  await expect(play).toBeVisible()
  await bar(page).getByRole('button', { name: 'Stop' }).tap()
  await expect(bar(page)).toHaveCount(0)
  await essay(page, 1).getByRole('button', { name: 'Listen' }).tap()
  await expect.poll(() => at(page)).toBeGreaterThan(0.1)
  expect(await at(page)).toBeLessThan(4)
})

test('one player goes from start to end without a break, or a phone would stop it in the background', async ({ page }) => {
  await page.addInitScript(() => {
    const seen: string[] = [], known = new WeakSet<HTMLMediaElement>(), play = HTMLMediaElement.prototype.play
    Object.assign(window, { seen })
    HTMLMediaElement.prototype.play = function () {
      if (!known.has(this)) for (const e of ['emptied', 'pause', 'ended']) this.addEventListener(e, () => seen.push(e))
      known.add(this)
      return play.call(this)
    }
  })
  await start(page, 'spoken')
  await open(page, 'Essays')
  await unfold(page, 1)
  await essay(page, 1).getByRole('button', { name: 'Listen' }).tap()
  await expect.poll(() => at(page), { timeout: 15000 }).toBeGreaterThan(8.2) // it's in the third piece
  expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).toEqual([])
})

const said = (page: Page) => page.evaluate(() => [...(CSS.highlights.get('said') ?? [])].map(String).join('|'))
/** The middle of some words of a post, from the nth time they're there. */
const spot = (page: Page, words: string, nth = 0) => page.locator('.pane:not([inert]) .open .html').evaluate((el, [words, nth]) => {
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  for (let n = walk.nextNode(), left = nth as number; n; n = walk.nextNode()) for (let i = -1; (i = n.nodeValue!.indexOf(words as string, i + 1)) >= 0;) if (!left--) {
    const r = document.createRange()
    r.setStart(n, i)
    r.setEnd(n, i + (words as string).length)
    const b = r.getClientRects()[0]
    return [b.x + b.width / 2, b.y + b.height / 2] as [number, number]
  }
  throw new Error('not there')
}, [words, nth])

test('the sentence that’s being said is marked, and one that’s tapped is said', async ({ page }) => {
  await start(page, 'spoken')
  await open(page, 'Essays')
  await unfold(page, 1)
  await page.touchscreen.tap(...await spot(page, 'Paragraph 1.')) // nothing plays, so nothing happens
  await expect(bar(page)).toHaveCount(0)
  await essay(page, 1).getByRole('button', { name: 'Listen' }).tap()
  await expect.poll(() => said(page)).toBe('It begins.')
  await expect.poll(() => said(page)).toBe('Paragraph 1.') // as it goes
  await expect(slider(page)).toHaveAttribute('max', '12')
  await essay(page, 1).getByRole('button', { name: 'Pause' }).tap()

  // The next two are the same words, so they're told apart by where they are.
  await page.touchscreen.tap(...await spot(page, 'Some words', 1))
  await expect.poll(() => at(page)).toBe(6)
  await to(page, 8.5)
  await expect.poll(() => said(page)).toBe('') // what isn't on the page isn't marked
  await to(page, 0)
  await expect.poll(() => said(page)).toBe('It begins.')

  // It goes when what plays does.
  await bar(page).getByRole('button', { name: 'Stop' }).tap()
  await expect.poll(() => said(page)).toBe('')
})

test('one that’s tapped before the voice got there is said once it did', async ({ page }) => {
  await start(page, 'spoken')
  await page.request.get('/test/cut') // only the first piece comes, until it's asked for the rest
  const go: (() => void)[] = []
  await page.route('**/api/spoken/*', async r => { await new Promise<void>(ok => go.push(ok)); await r.continue() })
  const spins = page.locator('.playing .spin'), list = page.locator('.pane:not([inert]) .scroll')
  const tap = async (words: string) => {
    const [, y] = await spot(page, words)
    await list.evaluate((e, by) => e.scrollBy(0, by), y - 400)
    await page.touchscreen.tap(...await spot(page, words))
  }
  await open(page, 'Essays')
  await unfold(page, 1)
  await essay(page, 1).getByRole('button', { name: 'Listen' }).tap()
  await expect.poll(() => go.length).toBe(1)
  go.shift()!()
  await expect.poll(() => said(page)).toBe('It begins.')
  await tap('Paragraph 2.')
  await expect.poll(() => said(page)).toBe('Paragraph 2.') // at once
  await expect(spins).toHaveCount(1)
  await expect.poll(() => go.length, { timeout: 10000 }).toBe(1)
  await expect.poll(() => said(page)).toBe('Paragraph 2.')
  go.shift()!()
  await expect(spins).toHaveCount(0)
  await expect.poll(() => at(page)).toBeGreaterThan(10)
  expect(await at(page)).toBeLessThan(11.5)
  await expect.poll(() => said(page)).toBe('Paragraph 2.')
})

test('what’s tapped and never said leaves it where it was', async ({ page }) => {
  await start(page, 'spoken')
  await page.request.get('/test/cut')
  const go: (() => void)[] = []
  await page.route('**/api/spoken/*', async r => { await new Promise<void>(ok => go.push(ok)); await r.continue() })
  await open(page, 'Essays')
  await unfold(page, 1)
  await essay(page, 1).getByRole('button', { name: 'Listen' }).tap()
  await expect.poll(() => go.length).toBe(1)
  go.shift()!()
  await expect.poll(() => said(page)).toBe('It begins.')
  await essay(page, 1).getByRole('button', { name: 'Pause' }).tap()
  const was = await at(page), list = page.locator('.pane:not([inert]) .scroll')
  const [, y] = await spot(page, 'Paragraph 3.')
  await list.evaluate((e, by) => e.scrollBy(0, by), y - 400)
  await page.touchscreen.tap(...await spot(page, 'Paragraph 3.'))
  await expect.poll(() => said(page)).toBe('Paragraph 3.')
  await expect.poll(() => go.length, { timeout: 10000 }).toBe(1)
  go.shift()!()
  await expect(slider(page)).toHaveAttribute('max', '12')
  await expect.poll(async () => Math.abs(await at(page) - was)).toBeLessThan(0.1)
})

test('the page goes along with whoever is following, and with nobody else', async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 420 })
  await start(page, 'spoken')
  await open(page, 'Essays')
  await unfold(page, 1)
  await essay(page, 1).getByRole('button', { name: 'Listen' }).tap()
  await expect(slider(page)).toHaveAttribute('max', '12')
  const list = page.locator('.pane:not([inert]) .scroll'), top = () => list.evaluate(e => e.scrollTop)
  // Just the start of what's said shows, and what comes next is under it.
  const under = async (words: string) => { const [, y] = await spot(page, words), b = (await list.boundingBox())!; await list.evaluate((e, by) => e.scrollBy(0, by), y - b.y - b.height - 20) }
  await to(page, 8.5)
  await under('Paragraph 2.')
  const was = await top()
  await expect.poll(() => said(page)).toBe('Paragraph 2.')
  await expect.poll(top).toBeGreaterThan(was + 100)

  await to(page, 8.5)
  await list.evaluate(e => e.scrollTo(0, 3000)) // reading on elsewhere
  await expect.poll(() => said(page)).toBe('Paragraph 2.')
  await page.waitForTimeout(400)
  expect(await top()).toBe(3000)
})

test('the bar leads back to the sentence that’s being said', async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 420 })
  await start(page, 'spoken')
  await open(page, 'Essays')
  await unfold(page, 1)
  await essay(page, 1).getByRole('button', { name: 'Listen' }).tap()
  await expect(slider(page)).toHaveAttribute('max', '12')
  await essay(page, 1).getByRole('button', { name: 'Pause' }).tap()
  await to(page, 10.5)
  const list = page.locator('.pane:not([inert]) .scroll')
  const back = async (words: string) => {
    await bar(page).getByText('Essays post 1').tap()
    // Near the top, with a little of what came before it.
    await expect.poll(async () => { const b = (await list.boundingBox())!; return Math.round(((await spot(page, words))[1] - b.y) / b.height * 10) }).toBe(2)
    await page.waitForTimeout(300)
    await expect.poll(() => said(page)).toBe(words)
  }
  // From further on in it, and from another post.
  await list.evaluate(e => e.scrollTo(0, 3000))
  await back('Paragraph 2.')
  await list.evaluate(e => e.scrollTo(0, e.scrollHeight))
  await back('Paragraph 2.')

  // Folded, it opens.
  await essay(page, 1).getByRole('button', { name: 'Show less' }).evaluate((e: HTMLElement) => e.click())
  await expect(essay(page, 1).locator('.html')).toHaveCount(0)
  await back('Paragraph 2.')

  // Closed, its source opens there.
  await goBack(page)
  await back('Paragraph 2.')
  await expect(title(page)).toHaveText('Essays')

  // And so does a saved one, wherever that was left.
  await essay(page, 1).getByLabel(/^Options for/).evaluate((e: HTMLElement) => e.click())
  await page.getByRole('dialog').getByText('Save to Read later').tap()
  await goBack(page)
  await goTo(page, 'Read later')
  await essay(page, 1).locator('.excerpt').tap()
  await expect(essay(page, 1).locator('.html')).toBeVisible()
  await list.evaluate(e => e.scrollTo(0, 3000))
  await page.waitForTimeout(400)
  await goBack(page)
  await back('Paragraph 2.')

  // What isn't on the page is after what was said last that is.
  await to(page, 8.5)
  await list.evaluate(e => e.scrollTo(0, 3000))
  await bar(page).getByText('Essays post 1').tap()
  await expect.poll(() => list.evaluate(e => e.scrollTop)).toBeLessThan(1000)
  expect(await list.evaluate(e => e.scrollTop)).toBeGreaterThan(50)
})

test('the bar does all there is to do with what plays, on any screen', async ({ page }) => {
  await start(page, 'spoken')
  await open(page, 'Essays')
  await unfold(page, 1)
  await essay(page, 1).getByRole('button', { name: 'Listen' }).tap()
  await expect(slider(page)).toHaveAttribute('max', '12')
  await goBack(page)
  const far = bar(page).getByRole('slider'), where = () => far.evaluate((e: HTMLInputElement) => Number(e.value))
  await bar(page).getByRole('button', { name: 'Pause' }).tap()

  // Sliding it goes there, and doesn't push the bar away.
  const b = (await far.boundingBox())!, y = b.y + b.height / 2
  const now = b.x + 8 + (b.width - 16) * (await where()) / 12
  await drag(page, [now, y], [b.x + b.width * 0.75, y])
  await expect(bar(page)).toHaveCount(1)
  await expect.poll(where).toBeGreaterThan(8)
  expect(await where()).toBeLessThan(10)
  await bar(page).getByRole('button', { name: 'Speed, 1×' }).tap()
  await page.getByRole('dialog').getByRole('button', { name: '1.25×' }).tap()
  await expect(bar(page).getByRole('button', { name: 'Speed, 1.25×' })).toBeVisible()
  const was = await where()
  await bar(page).getByRole('button', { name: 'Play' }).tap()
  await expect.poll(where).toBeGreaterThan(was)

  await bar(page).getByText('Essays post 1').tap()
  await expect(title(page)).toHaveText('Essays')
})

test('it goes on from where it was cut off', async ({ page }) => {
  await start(page, 'spoken')
  await page.request.get('/test/cut')
  await open(page, 'Essays')
  await unfold(page, 1)
  await essay(page, 1).getByRole('button', { name: 'Listen' }).tap()
  await expect(slider(page)).toHaveAttribute('max', '12', { timeout: 10000 })
  await to(page, 9)
  await expect.poll(() => at(page)).toBeGreaterThan(9.1)
  expect(await spoken(page)).toBe(2)
})

test('played again, it comes from the browser’s cache', async ({ page }) => {
  await start(page, 'spoken')
  await open(page, 'Essays')
  await unfold(page, 1)
  const again = async () => {
    await essay(page, 1).getByRole('button', { name: 'Listen' }).tap()
    await expect(slider(page)).toHaveAttribute('max', '12')
    await to(page, 9)
    await expect.poll(() => at(page)).toBeGreaterThan(9.1)
    await bar(page).getByRole('button', { name: 'Stop' }).tap() // as soon as all of it is here
    await expect(bar(page)).toHaveCount(0)
  }
  await again()
  await page.waitForTimeout(1000)
  await again()
  expect(await spoken(page)).toBe(1)
  await later(page, 1) // that's as good a place to keep it from
  await expect.poll(() => kept(page)).toBe(1)
  expect(await spoken(page)).toBe(1)
})

test('if a post is edited while it’s cut off, it starts over with the new text', async ({ page }) => {
  await start(page, 'spoken')
  await page.request.get('/test/cut')
  await open(page, 'Essays')
  await unfold(page, 1)
  const asked: string[] = []
  page.on('response', r => { if (r.url().includes('/api/spoken/')) asked.push(new URL(r.url()).searchParams.get('from') + ' ' + r.status()) })
  await essay(page, 1).getByRole('button', { name: 'Listen' }).tap()
  await expect.poll(() => at(page)).toBeGreaterThan(0.1)
  await page.request.get('/test/edit?n=1')
  await expect.poll(() => asked, { timeout: 15000 }).toEqual(['0 200', '1 409', '0 200'])
  await expect(slider(page)).toHaveAttribute('max', '12')
  await expect.poll(() => at(page), { timeout: 10000 }).toBeGreaterThan(4.5) // it plays on
  await expect(page.locator('.toast > div')).toHaveCount(0)
})

test('a saved post follows its source, and its old audio plays until the new one is here', async ({ page, context }) => {
  await start(page, 'spoken')
  await open(page, 'Essays')
  await later(page, 1)
  await expect.poll(() => kept(page)).toBe(1)
  const name = () => page.evaluate(async () => (await (await caches.open('spoken-2')).keys()).map(k => k.url).join())
  const was = await name(), old = page.locator('.toast', { hasText: 'from before the post was edited' })
  const no = (r: Route) => r.abort()
  await page.route('**/api/spoken/*', no)
  await page.request.get('/test/edit?n=1')
  await page.reload()
  await goTo(page, 'Read later')
  await expect(essay(page, 1)).toContainText('Something new')
  await expect(essay(page, 1)).toContainText('1 min audio')

  await context.setOffline(true)
  await essay(page, 1).locator('.excerpt').tap()
  await essay(page, 1).getByRole('button', { name: 'Listen' }).tap()
  await expect(old).toBeVisible()
  await expect.poll(() => at(page)).toBeGreaterThan(0.2)
  const marked = () => page.evaluate(() => [...(CSS.highlights.get('said') ?? [])].map(String).join())
  await expect.poll(marked).toBe('It begins.') // though a lot is before it now
  await bar(page).getByRole('button', { name: 'Stop' }).tap()

  await page.unroute('**/api/spoken/*', no)
  await context.setOffline(false)
  await expect.poll(name, { timeout: 15000 }).not.toBe(was)
  expect(await kept(page)).toBe(1)
  expect(await spoken(page)).toBe(2)
  await expect(old).toHaveCount(0, { timeout: 10000 })
  await essay(page, 1).getByRole('button', { name: 'Listen' }).tap()
  await expect.poll(() => at(page)).toBeGreaterThan(0.2)
  await expect(old).toHaveCount(0)
  expect(await spoken(page)).toBe(2)
})

test('a voice that falls behind is waited for, to the end', async ({ page }) => {
  await start(page, 'spoken')
  await page.request.get('/test/slow')
  await open(page, 'Essays')
  await unfold(page, 1)
  await essay(page, 1).getByRole('button', { name: 'Listen' }).tap()
  await expect.poll(() => at(page), { timeout: 20000, intervals: [100] }).toBe(6)
  await expect(bar(page).getByRole('button', { name: 'Play' })).toBeVisible()
})

test('its button spins while there’s nothing to hear yet', async ({ page }) => {
  await start(page, 'spoken')
  await page.request.get('/test/cut') // only the first piece comes, until it's asked for the rest
  const go: (() => void)[] = []
  await page.route('**/api/spoken/*', async r => { await new Promise<void>(ok => go.push(ok)); await r.continue() })
  const spins = page.locator(':is(article, .playing) .spin'), pause = essay(page, 1).getByRole('button', { name: 'Pause' })
  await open(page, 'Essays')
  await unfold(page, 1)
  await essay(page, 1).getByRole('button', { name: 'Listen' }).tap()
  await expect(spins).toHaveCount(2) // in its post and in the bar
  await expect(pause).toHaveAttribute('aria-busy', 'true')
  await pause.tap() // it can still be stopped
  await expect(essay(page, 1).getByRole('button', { name: 'Listen' })).toBeVisible()
  await expect(spins).toHaveCount(0)
  await essay(page, 1).getByRole('button', { name: 'Listen' }).tap()
  await expect(spins).toHaveCount(2)
  go.shift()!()
  await expect(spins).toHaveCount(0)
  await expect(pause).toBeVisible()

  // It's ahead of what's here.
  await to(page, 9)
  await expect(spins).toHaveCount(2)
  await expect.poll(() => go.length, { timeout: 10000 }).toBe(1)
  await expect(spins).toHaveCount(2)
  go.shift()!()
  await expect(spins).toHaveCount(0)
  await expect.poll(() => at(page)).toBeGreaterThan(9.1)
})

test('listen later saves a post with its audio, which goes when the post does', async ({ page, context }) => {
  await start(page, 'spoken')
  await open(page, 'Essays')
  await later(page, 1)
  await expect(page.locator('.toast')).toContainText('Saved to Read later')
  await expect.poll(() => kept(page)).toBe(1)
  await essay(page, 1).getByLabel(/^Options for/).tap()
  await expect(page.getByRole('dialog').getByText('Copy link')).toBeVisible()
  await expect(page.getByRole('dialog').getByText('Listen later')).toHaveCount(0) // it's here
  await goBack(page)
  await essay(page, 2).getByLabel(/^Options for/).tap()
  await page.getByRole('dialog').getByText('Save to Read later').tap()
  await goBack(page)
  await goTo(page, 'Read later')
  await expect(essay(page, 1)).toContainText('1 min audio')
  await expect(essay(page, 2)).not.toContainText('audio')

  // Offline, that's the one that can be played.
  await context.setOffline(true)
  await essay(page, 2).locator('.excerpt').tap()
  await expect(essay(page, 2).locator('.html')).toContainText('It begins')
  await expect(page.getByRole('button', { name: 'Listen' })).toHaveCount(0)
  await goBack(page)
  await essay(page, 1).locator('.excerpt').tap()
  await essay(page, 1).getByRole('button', { name: 'Listen' }).tap()
  await expect.poll(() => at(page)).toBeGreaterThan(0.2)
  await to(page, 9)
  await expect.poll(() => at(page)).toBeGreaterThan(9.1)
  await context.setOffline(false)
  expect(await spoken(page)).toBe(1)

  // Undo finds it still there.
  await page.clock.install()
  await essay(page, 1).getByLabel(/^Options for/).tap()
  await page.getByRole('dialog').getByText('Remove from Read later').tap()
  await page.clock.runFor(1000)
  await expect(title(page)).toHaveText('Read later')
  await expect(essay(page, 1)).toHaveCount(0)
  await page.locator('.toast button').tap()
  await page.clock.runFor(70000)
  await expect(essay(page, 1)).toContainText('1 min audio')
  expect(await kept(page)).toBe(1)

  await essay(page, 1).getByLabel(/^Options for/).tap()
  await page.getByRole('dialog').getByText('Remove from Read later').tap()
  await page.clock.runFor(70000)
  await expect.poll(() => kept(page)).toBe(0)
})

test('saving what’s already playing keeps the audio it has', async ({ page }) => {
  await start(page, 'spoken')
  await open(page, 'Essays')
  await unfold(page, 1)
  await essay(page, 1).getByRole('button', { name: 'Listen' }).tap()
  await expect(slider(page)).toHaveAttribute('max', '12') // all of it is here
  await later(page, 1)
  await expect.poll(() => kept(page)).toBe(1)
  await page.waitForTimeout(500)
  expect(await spoken(page)).toBe(1)
})

test('saving what’s still coming keeps it, though it’s stopped first', async ({ page }) => {
  await start(page, 'spoken')
  await open(page, 'Essays')
  await unfold(page, 1)
  await essay(page, 1).getByRole('button', { name: 'Listen' }).tap()
  await essay(page, 1).getByLabel(/^Options for/).tap()
  await page.getByRole('dialog').getByText('Save to Read later').tap()
  await bar(page).getByRole('button', { name: 'Stop' }).tap()
  await expect.poll(() => kept(page)).toBe(1)
  expect(await spoken(page)).toBe(1)
})

test('what was asked for offline comes once it can', async ({ page, context }) => {
  await start(page, 'spoken')
  await open(page, 'Essays')
  await context.setOffline(true)
  await later(page, 3)
  await page.waitForTimeout(300)
  await goBack(page)
  await goTo(page, 'Read later')
  await expect(essay(page, 3)).toContainText('Getting audio')
  await context.setOffline(false)
  await expect(essay(page, 3)).toContainText('1 min audio')
  expect(await spoken(page)).toBe(1)
})

test('without a voice there’s nothing about listening', async ({ page }) => {
  await start(page)
  await open(page, 'Tables')
  await page.locator('article').first().getByLabel(/^Options for/).tap()
  await expect(page.getByRole('dialog')).not.toContainText('Listen')
})

test.describe('in a wide window', () => {
  test.use(desk)
  test('it’s beside the post, and p does it', async ({ page }) => {
    await start(page, 'spoken')
    await click(page, 'Essays')
    await expect(title(page)).toHaveText('Essays')
    const one = post(page, 'Essays post 1')
    await expect(one).toBeVisible()
    await page.keyboard.press('p')
    await expect(one).toHaveClass(/cur/)
    await expect(bar(page)).toHaveCount(0) // it isn't open
    await page.keyboard.press('Enter')
    await expect(one.locator('.acts').getByRole('button', { name: 'Listen' })).toBeVisible()
    await page.keyboard.press('p')
    await expect(one.locator('.acts').getByRole('button', { name: 'Pause' })).toBeVisible()
    await expect.poll(() => at(page)).toBeGreaterThan(0.2)
    await page.keyboard.press('p')
    await expect(one.locator('.acts').getByRole('button', { name: 'Listen' })).toBeVisible()
    await page.keyboard.press('l')
    await expect.poll(() => kept(page)).toBe(1)

    // A sentence on, and back.
    await to(page, 0.5)
    await page.keyboard.press(']')
    await expect.poll(() => at(page)).toBe(2)
    await expect.poll(() => said(page)).toBe('Paragraph 1.')
    await page.keyboard.press(']')
    await expect.poll(() => at(page)).toBe(4)
    await page.keyboard.press('[')
    await expect.poll(() => at(page)).toBe(2)
    await page.setViewportSize({ width: 900, height: 700 })
    for (const b of await one.locator('.acts .icon').all()) {
      const { x, width } = (await b.boundingBox())!
      expect(x + width).toBeLessThan(900)
    }
  })
})
