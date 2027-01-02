// How things move: they follow the finger, say what letting go will do, and
// finish the movement the finger began.
import { expect, test } from '@playwright/test'
import { card, drag, finger, goBack, goTo, isSaved, open, opens, place, row, seen, start, swipe, track, unfold } from './help.ts'

const counter = (page: any) => page.locator('.layer .deckbar span').first()

test.describe('catch up cards', () => {
  const begin = async (page: any) => {
    await start(page)
    await goTo(page, 'Catch up')
    await expect(card(page).locator('.headlines li').first()).toBeVisible()
    await page.waitForTimeout(300)
  }

  test('the source lies on top of the next one, clear of the screen edges', async ({ page }) => {
    await begin(page)
    const top = await place(card(page)), width = page.viewportSize()!.width
    expect(top.w).toBeLessThan(width - 16)
    const next = page.locator('.card.next')
    await expect(next).toHaveCount(1)
    await expect(next.locator('.headlines li').first()).toBeAttached()
    expect((await place(next)).w).toBeLessThan(top.w)
    await expect(next).toHaveAttribute('inert', '')
  })

  test('the card goes wherever the finger goes, up and down too', async ({ page }) => {
    await begin(page)
    const from = await place(card(page))
    const f = await finger(page, 200, 300)
    await f.to(270, 380)
    const now = await place(card(page))
    expect(now.x - from.x).toBeGreaterThan(50)
    expect(now.x - from.x).toBeLessThanOrEqual(75)
    expect(now.y - from.y).toBeGreaterThan(60)
    expect(now.y - from.y).toBeLessThanOrEqual(85)
    await f.to(210, 310)
    await f.lift()
    await page.waitForTimeout(300)
    const back = await place(card(page))
    expect(back.x).toBeCloseTo(from.x, 0)
    expect(back.y).toBeCloseTo(from.y, 0)
    await expect(counter(page)).toHaveText('1 of 4')
  })

  test('a card with nothing to scroll can be picked up straight up or down', async ({ page }) => {
    await begin(page)
    const from = await place(card(page))
    const f = await finger(page, 200, 300)
    await f.to(200, 400)
    expect((await place(card(page))).y - from.y).toBeGreaterThan(70)
    await f.lift()
    await page.waitForTimeout(300)
    expect((await place(card(page))).y).toBeCloseTo(from.y, 0)
    await expect(counter(page)).toHaveText('1 of 4')
  })

  test('what will happen fades in, and is solid once letting go does it', async ({ page }) => {
    await begin(page)
    const read = card(page).locator('[data-side=right]'), skip = card(page).locator('[data-side=left]')
    await expect.poll(() => seen(read)).toBe(0) // once it has faded
    const f = await finger(page, 200, 300)
    await f.to(270, 300)
    await expect(read).toHaveText(/Mark read/)
    const half = await seen(read)
    expect(half).toBeGreaterThan(0.2)
    expect(half).toBeLessThan(0.8)
    await expect.poll(() => seen(skip)).toBe(0) // once it has faded
    await expect(card(page)).not.toHaveAttribute('data-armed', /./)
    await f.to(375, 300)
    expect(await seen(read)).toBe(1)
    await expect(card(page)).toHaveAttribute('data-armed', 'right')
    await f.to(40, 300) // all the way across, without lifting
    await expect.poll(() => seen(read)).toBe(0) // once it has faded
    await expect(skip).toHaveText(/Skip/)
    await expect(skip).toContainText(/stays unread/i)
    await f.lift()
    await expect(counter(page)).toHaveText('2 of 4')
  })

  test('the buttons send the card the same way, and Undo brings it back from there', async ({ page }) => {
    await begin(page)
    const name = await card(page).locator('h2').textContent()
    // Look at every frame: the old card has to leave to the right.
    const far = async () => { const at = await track(page, '.card.gone, .card.front'); return async () => Math.max(...(await at()).map(p => p.x)) }
    const away = await far()
    await page.getByRole('button', { name: 'Mark read' }).tap()
    await expect.poll(away).toBeGreaterThan(250)
    await expect(page.locator('.card.gone')).toHaveCount(0)
    const back = await far()
    await page.locator('.deckbar button').tap()
    await expect.poll(back).toBeGreaterThan(150)
    await expect(card(page).locator('h2')).toHaveText(name!)
    await expect(counter(page)).toHaveText('1 of 4')
  })

  for (const way of ['left', 'right'] as const) test(`a card can be caught and swiped ${way} while it is still coming back`, async ({ page }) => {
    await begin(page)
    await page.evaluate(way => { // does the finger get hold of the card at all?
      new MutationObserver(() => { if (document.querySelector(`.card.front[data-swipe=${way}]`)) (window as any).held = true })
        .observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-swipe'] })
    }, way)
    await page.getByRole('button', { name: 'Mark read' }).tap()
    await expect(page.locator('.card.gone')).toHaveCount(0)
    await page.waitForTimeout(300)
    await page.evaluate(() => { (window as any).held = false })
    const from = await place(card(page))
    // Touch down one frame after Undo, when it has hardly begun to return.
    // Real touches from outside the page arrive too late to hit that moment.
    await page.evaluate(async way => {
      Element.prototype.setPointerCapture = () => {}
      const frame = () => new Promise(requestAnimationFrame)
      document.querySelector<HTMLElement>('.layer .deckbar button')!.click()
      await frame()
      await frame()
      const from = way === 'left' ? 330 : 60, by = way === 'left' ? -20 : 20
      const on = document.elementFromPoint(from, 300)! // the card behind, as yet
      const send = (type: string, x: number) => on.dispatchEvent(new PointerEvent(type, { bubbles: true, isPrimary: true, pointerType: 'touch', pointerId: 7, clientX: x, clientY: 300 }))
      send('pointerdown', from)
      for (let n = 1; n <= 13; n++) { send('pointermove', from + by * n); await frame() }
      send('pointerup', from + by * 13)
    }, way)
    await expect(page.locator('.card.gone')).toHaveCount(0)
    expect(await page.evaluate(() => (window as any).held)).toBe(true)
    await expect(counter(page)).toHaveText('2 of 4') // decided, and Catch up is still open
    await page.waitForTimeout(300)
    expect((await place(card(page))).x).toBeCloseTo(from.x, 0)
    await expect(card(page)).not.toHaveAttribute('style', /translate/)
  })

  test('quick decisions all count, even while the last card is still leaving', async ({ page }) => {
    await begin(page)
    await page.evaluate(() => {
      const b = () => [...document.querySelectorAll<HTMLElement>('.layer .choices button')]
      b()[1].click()
      return new Promise(r => setTimeout(() => { b()[0].click(); r(0) }, 40))
    })
    await expect(counter(page)).toHaveText('3 of 4')
    await expect(page.locator('.card.gone')).toHaveCount(0)
  })

  test('a long card scrolls, and still swipes', async ({ page }) => {
    await begin(page)
    while (await card(page).locator('h2').textContent() !== 'Daily') {
      await page.getByRole('button', { name: 'Skip' }).tap()
      await page.waitForTimeout(300)
    }
    await expect(card(page).locator('.headline').first()).toHaveText('Daily post 21') // oldest first
    await expect(card(page).locator('.pull')).toHaveText('52 more')
    const from = await place(card(page))
    const f = await finger(page, 200, 500)
    await f.to(200, 300)
    expect(await card(page).locator('.scroll').evaluate((e: Element) => e.scrollTop)).toBeGreaterThan(50)
    expect((await place(card(page))).y).toBeCloseTo(from.y, 0)
    await f.lift()
    await card(page).locator('.scroll').evaluate((e: Element) => { e.scrollTop = 0 })
    await page.waitForTimeout(200)
    const g = await finger(page, 200, 300) // already at the top, so the card itself moves
    await g.to(200, 380)
    expect((await place(card(page))).y - from.y).toBeGreaterThan(50)
    await g.lift()
  })

  test('with less motion asked for, cards change at once', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await begin(page)
    await page.evaluate(() => document.querySelectorAll<HTMLElement>('.layer .choices button')[1].click())
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
    await expect(page.locator('.card.gone')).toHaveCount(0, { timeout: 60 })
    await expect(counter(page)).toHaveText('2 of 4')
  })
})

test.describe('screens', () => {
  const layers = (page: any) => page.locator('.layer')
  const tabs = (page: any) => page.locator('.home')
  const opened = async (page: any, n = 1) => { await expect(layers(page)).toHaveCount(n); await page.waitForTimeout(260) }

  test('a screen follows the finger off to the right, uncovering what it lay on', async ({ page }) => {
    await start(page)
    await page.getByLabel('Settings', { exact: true }).tap()
    await opened(page)
    const covered = await place(tabs(page))
    const f = await finger(page, 100, 400)
    await f.to(210, 400)
    const left = await layers(page).evaluate((e: Element) => e.getBoundingClientRect().x)
    expect(left).toBeGreaterThan(80)
    expect(left).toBeLessThanOrEqual(110)
    expect((await place(tabs(page))).x).toBeGreaterThan(covered.x + 5) // drifts back into place
    const shade = await seen(page.locator('.shade'))
    expect(shade).toBeGreaterThan(0.4)
    expect(shade).toBeLessThan(0.95)
    await f.to(120, 400) // changed my mind
    await f.lift()
    await page.waitForTimeout(260)
    expect(await layers(page).evaluate((e: Element) => e.getBoundingClientRect().x)).toBe(0)
    const g = await finger(page, 100, 400)
    await g.to(300, 400)
    await g.lift()
    await expect(layers(page)).toHaveCount(0)
    await page.waitForTimeout(260)
    expect(await tabs(page).evaluate((e: HTMLElement) => [e.getBoundingClientRect().x, e.style.transform, e.style.transition])).toEqual([0, '', ''])
    await expect(page.locator('.shade')).toHaveCount(0)
  })

  test('that works on every screen, wherever it was opened from', async ({ page }) => {
    await start(page)
    const away = async (y: number) => { await drag(page, [100, y], [340, y]); await expect(layers(page)).toHaveCount(0); await page.waitForTimeout(400) }
    await page.getByLabel('Add a source').tap()
    await opened(page)
    await away(500)
    await page.getByLabel('Options for Daily').tap()
    await page.locator('.sheet').getByText('Settings').tap()
    await expect(page.locator('.layer:not(.over) .address')).toBeVisible()
    await opened(page)
    await away(200) // over a button, which must not be pressed
    await page.getByLabel(/^Catch up on People/).tap()
    await opened(page)
    await swipe(page, card(page), 'right') // the card, not the screen
    await expect(layers(page)).toHaveCount(1)
    await away(26) // by its title bar
    await page.goto('/')
    await unfold(page)
    await open(page, 'Friend')
    await opened(page)
    await goBack(page) // the history still matches the screens
    await expect(layers(page)).toHaveCount(0)
  })

  test('a question rises from the bottom and can be pulled back down', async ({ page }) => {
    await start(page)
    await page.getByLabel('Options for Daily').tap()
    await page.locator('.sheet').getByText('Move to section').tap()
    await expect(page.locator('.sheet')).toHaveCount(1)
    await opened(page)
    const sheet = page.locator('.sheet'), top = () => sheet.evaluate((e: Element) => e.getBoundingClientRect().y)
    const from = await top()
    const f = await finger(page, 200, from + 60)
    await f.to(200, from + 120)
    expect(await top() - from).toBeGreaterThan(40)
    expect(await seen(page.locator('.shade'))).toBeLessThan(0.95)
    await f.to(200, from + 80)
    await f.lift()
    await page.waitForTimeout(260)
    expect(await top()).toBe(from)
    const g = await finger(page, 200, from + 60)
    await g.to(200, from + 300)
    await g.lift()
    await expect(layers(page)).toHaveCount(0)
    await expect(page.locator('section', { hasText: 'News' }).locator('.name', { hasText: 'Daily' })).toBeVisible() // nothing was chosen
  })

  test('a question slides in and out instead of blinking', async ({ page }) => {
    await start(page)
    const path = (tap: string) => page.evaluate(tap => new Promise<number[]>(ok => {
      const ys: number[] = [], t = performance.now()
      document.querySelector<HTMLElement>(tap)!.click()
      const look = () => {
        const s = document.querySelector('.sheet:not(.near)')
        if (s) ys.push(Math.round(s.getBoundingClientRect().y))
        performance.now() - t < 400 ? requestAnimationFrame(look) : ok(ys)
      }
      requestAnimationFrame(look)
    }), tap)
    await page.getByLabel('Options for Daily').tap()
    await page.locator('.menu').getByText('Move to section').evaluate(e => { e.id = 'to-section' })
    const inward = await path('#to-section')
    expect(new Set(inward).size).toBeGreaterThan(3)
    expect(inward[0]).toBeGreaterThan(inward.at(-1)! + 50)
    const out = await path('.sheet:not(.near) button:last-child')
    expect(new Set(out).size).toBeGreaterThan(3)
    expect(out.at(-1)).toBeGreaterThan(out[0])
  })
})

test.describe('holding the three dots of a post', () => {
  const menu = (page: any) => page.locator('.layer:not(.leaving) .menu')
  const hold = async (page: any, name: string) => {
    await start(page)
    await open(page, 'Friend')
    const post = page.locator('.feed article', { hasText: name })
    await expect(post).toBeVisible()
    await page.waitForTimeout(300)
    const at = await place(post.locator('.dots'))
    return { post, f: await finger(page, at.x, at.y), at }
  }

  test('opens its menu beside them; sliding to a choice and letting go makes it', async ({ page }) => {
    await opens(page)
    await page.addInitScript(() => { Object.assign(navigator, { share: async (d: ShareData) => { (window as any).shared = d.url } }) })
    const { f, at } = await hold(page, 'Friend post 5')
    const top = await page.locator('.feed').evaluate((e: Element) => e.scrollTop)
    await page.waitForTimeout(340) // sooner than Android's own long press, 400
    await expect(menu(page).locator('button:visible')).toHaveText(['Share']) // the rest has buttons, and it's unread already
    // Android sends this under a finger that's still down. Left alone, Chrome
    // ends the touch, and sliding does nothing.
    expect(await page.evaluate(({ x, y }) => !document.elementFromPoint(x, y)!.dispatchEvent(new PointerEvent('contextmenu', { bubbles: true, cancelable: true, pointerType: 'touch' })), at)).toBe(true)
    const to = await place(menu(page).getByText('Share'))
    expect(Math.abs(to.y - at.y)).toBeLessThan(80)
    await f.to(to.x, to.y)
    await expect(menu(page).locator('[data-on]')).toHaveText('Share')
    await f.lift()
    await expect.poll(() => page.evaluate(() => (window as any).shared)).toBe('https://example.com/5')
    await expect(menu(page)).toHaveCount(0)
    await expect(page.locator('.layer')).toHaveCount(1) // the feed neither scrolled nor closed
    expect(await page.locator('.feed').evaluate((e: Element) => e.scrollTop)).toBe(top)
  })

  test('letting go without sliding leaves it open; sliding back calls it off, and so does the back button', async ({ page }) => {
    const { f, at } = await hold(page, 'Friend post 5')
    await expect(menu(page)).toBeVisible()
    await f.lift()
    await page.waitForTimeout(400)
    await expect(menu(page)).toBeVisible()
    await goBack(page)
    await page.waitForTimeout(400)
    const g = await finger(page, at.x, at.y)
    await expect(menu(page)).toBeVisible()
    const to = await place(menu(page).getByText('Share'))
    await g.to(to.x, to.y)
    await g.to(at.x, at.y)
    await expect(menu(page).locator('[data-on]')).toHaveCount(0)
    await g.lift()
    await expect(menu(page)).toHaveCount(0)
    await expect(page.locator('.layer')).toHaveCount(1)
  })
})

test('every menu opens where it was held for, and sliding chooses there too', async ({ page }) => {
  await start(page)
  const menu = page.locator('.layer:not(.leaving) .menu')
  const slide = async (from: any, to: string) => {
    await page.waitForTimeout(300)
    const at = await place(from), f = await finger(page, at.x, at.y)
    await expect(menu).toBeVisible()
    await expect(menu).toBeInViewport({ ratio: 1 })
    const item = await place(menu.getByText(to, { exact: true })), first = await place(menu.locator('button').first()), last = await place(menu.locator('button').last())
    expect(Math.min(Math.abs(first.y - at.y), Math.abs(last.y - at.y))).toBeLessThan(80)
    await f.to(at.x - 20, item.y) // no hand slides straight down
    await f.lift()
    await expect(menu).toHaveCount(0)
  }
  await slide(row(page, 'Friend').locator('.dots'), 'Mark read')
  await expect(row(page, 'Friend').locator('.count')).toHaveCount(0)
  await expect(page.locator('.bar.chosen')).toHaveCount(0) // that's for the rest of the row
  await slide(page.locator('.section h2', { hasText: 'News' }), 'Mark all read')
  await expect(row(page, 'Daily').locator('.count')).toHaveCount(0)
  await start(page)
  await open(page, 'Friend')
  await slide(page.locator('.layer .bar .dots'), 'Settings')
  await expect(page.locator('.layer .address')).toBeVisible()
  await start(page)
  await goTo(page, 'Catch up')
  await expect(card(page).locator('.headlines li').first()).toBeVisible()
  await slide(card(page).locator('.headlines li').first(), 'Save to Read later')
  await expect(page.locator('.toast')).toContainText('Saved to Read later')
  await slide(card(page).locator('.title h2'), 'Settings')
  await expect(page.locator('.layer .address')).toBeVisible()
})

test('choosing words in a post is no swipe', async ({ page }) => {
  await start(page)
  await open(page, 'Friend')
  const text = page.locator('.feed article', { hasText: 'Friend post 5' }).locator('.html p').first()
  await expect(text).toBeVisible()
  await page.waitForTimeout(300)
  const { y } = await place(text)
  const f = await finger(page, 100, y)
  await page.waitForTimeout(50)
  await text.evaluate((e: Element) => getSelection()!.selectAllChildren(e)) // as holding it does
  await page.waitForTimeout(50)
  await f.to(330, y)
  await f.lift()
  await page.waitForTimeout(400)
  await expect(page.locator('.layer')).toHaveCount(1)
})

test.describe('the bar a title comes back as', () => {
  /** Opens a long post and says where things are, from the top of the list. */
  const long = async (page: any) => {
    await start(page)
    await open(page, 'Tables')
    const post = page.locator('.feed article', { hasText: 'Tables post 2' })
    await post.locator('.excerpt').tap()
    await expect(post.locator('.html')).toContainText('More words.')
    await page.waitForTimeout(300)
    const list = page.locator('.feed')
    const by = async (...all: number[]) => { for (const px of all) { await list.evaluate((e: Element, px: number) => { e.scrollTop += px }, px); await page.waitForTimeout(32) } }
    const row = () => post.evaluate((a: Element) => {
      const edge = a.closest('.scroll')!.getBoundingClientRect().top, y = (e: Element) => Math.round(e.getBoundingClientRect().top - edge)
      return { place: y(a), row: y(a.querySelector('.top')!), text: y(a.querySelector('.html')!) - y(a) }
    })
    return { post, by, row }
  }

  test('comes down with the finger, turns into the title, and goes along', async ({ page }) => {
    const { post, by, row } = await long(page)
    const before = (await row()).text
    await by(300, 300)
    await expect(post).not.toHaveClass(/unread/)
    expect((await row()).row).toBeLessThan(-52)
    await by(-20)
    expect((await row()).row).toBe(-32)
    await by(-20, -20)
    expect((await row()).row).toBe(0)
    const save = post.getByLabel('Save to Read later'), at = await place(save)
    await save.tap()
    await expect(isSaved(post)).toHaveCount(1)
    // Its place gets there: nothing jumps, and the text was never moved.
    await by(-(-(await row()).place - 8))
    expect(await row()).toEqual({ place: -8, row: 0, text: before })
    await by(-8)
    expect((await row()).row).toBe(0)
    expect(await place(isSaved(post))).toEqual(at)
    await by(-30)
    expect((await row()).row).toBe(30)
    await expect(post.locator('.folded')).toHaveCount(0)
  })

  test('goes half way to where it is nearer to, and a tap leads to where the post begins', async ({ page }) => {
    const { post, by, row } = await long(page)
    await by(400, -15)
    await expect.poll(async () => (await row()).row).toBeLessThan(-52)
    await by(-40)
    await expect.poll(async () => (await row()).row).toBe(0)
    await page.touchscreen.tap(80, (await place(post.locator('.brief'))).y)
    await expect.poll(async () => (await row()).place).toBe(11)
    await expect(post).toHaveClass(/open/)
  })

  test('doesn’t keep a post from being read, or from being unread again', async ({ page }) => {
    const { post, by, row } = await long(page)
    await by(400, -60)
    await post.locator('.dots').tap()
    await page.locator('.menu').getByText('Mark unread from here').tap()
    await expect(post).toHaveClass(/unread/)
    await expect(page.locator('.menu')).toHaveCount(0)
    await by(-40)
    await expect(post).toHaveClass(/unread/)
    await by(-(-(await row()).place), 100)
    await expect(post).not.toHaveClass(/unread/)
  })
})

test.describe('rows', () => {
  const x = (l: any) => l.evaluate((e: Element) => Math.round(e.getBoundingClientRect().x))

  test('a swiped source says what will happen, and changes its mind with the finger', async ({ page }) => {
    await start(page)
    const f = row(page, 'Friend'), y = (await place(f)).y
    const read = f.locator('[data-side=right]'), back = f.locator('[data-side=left]')
    const g = await finger(page, 150, y)
    await g.to(230, y)
    await expect(read).toHaveText('Mark read')
    const half = await seen(read)
    expect(half).toBeGreaterThan(0.2)
    expect(half).toBeLessThan(0.8)
    await g.to(340, y)
    await expect(f).toHaveAttribute('data-armed', 'right')
    expect(await seen(read)).toBe(1)
    await g.to(110, y)
    await expect.poll(() => seen(read)).toBe(0) // once it has faded
    await expect(back).toHaveText('Nothing to put back') // it hasn't been read yet
    await g.to(150, y)
    await g.lift()
    await expect(f.locator('.count')).toHaveText('3')
    await expect.poll(() => x(f.locator('.row'))).toBe(0)
  })

  test('a swipe with nothing to do gives a little, says so and does nothing', async ({ page }) => {
    await start(page)
    await unfold(page)
    const w = row(page, 'Weekly'), y = (await place(w)).y
    const g = await finger(page, 100, y)
    await g.to(360, y)
    expect(await x(w.locator('.row'))).toBeGreaterThan(20)
    expect(await x(w.locator('.row'))).toBeLessThan(180) // the finger went 260
    await expect(w.locator('[data-side=right]')).toHaveText('Already read')
    const said = await w.locator('[data-side=right] .label').evaluate((e: Element) => e.getBoundingClientRect().right)
    expect(said).toBeLessThan(await x(w.locator('.row'))) // all of it shows
    await expect(w).not.toHaveAttribute('data-armed', /./)
    await g.lift()
    await page.waitForTimeout(300)
    await expect(page.locator('.toast > div')).toHaveCount(0)
    expect(await x(w.locator('.row'))).toBe(0)
  })

  test('the sign on a tall post is beside the finger', async ({ page }) => {
    await start(page)
    await open(page, 'Tables')
    const post = page.locator('.feed article', { hasText: 'Tables post 2' })
    await post.locator('.excerpt').tap()
    await expect(post.locator('.html')).toBeVisible()
    await page.waitForTimeout(300)
    const g = await finger(page, 330, 600)
    await g.to(200, 600)
    expect(Math.abs((await place(post.locator('[data-side=left]'))).y - 600)).toBeLessThan(30)
    await expect(post.locator('[data-side=left]')).toHaveText('Read later')
    await g.to(320, 600)
    await g.lift()
  })

  test('saved posts close up smoothly after one goes, and part again for Undo', async ({ page }) => {
    await start(page)
    await open(page, 'Friend')
    for (const n of [4, 5]) await swipe(page, page.locator('.feed article', { hasText: `Friend post ${n}` }), 'left')
    await goBack(page)
    await expect(row(page, 'Friend').locator('.count')).toHaveText('1') // they're read
    await goTo(page, 'Read later')
    const all = page.locator('.layer article')
    await expect(all).toHaveCount(2)
    const second = `.layer article[data-item="${await all.nth(1).getAttribute('data-item')}"]`
    const places = async () => { const at = await track(page, second); return async () => new Set((await at()).map(p => p.y)).size }
    const y = (await place(all.first())).y
    const moving = await places()
    await drag(page, [350, y], [100, y])
    await expect.poll(moving).toBeGreaterThan(4)
    await expect(all).toHaveCount(1)
    await page.waitForTimeout(300)
    const parting = await places()
    await page.locator('.toast button').tap()
    await expect.poll(parting).toBeGreaterThan(4)
    await expect(all).toHaveCount(2)
  })

  test('the message at the bottom can be flicked away', async ({ page }) => {
    await start(page)
    await swipe(page, row(page, 'Friend'), 'right')
    const bar = page.locator('.toast > div')
    await expect(bar).toBeVisible()
    const at = await place(bar)
    const g = await finger(page, at.x - 40, at.y)
    await g.to(at.x + 20, at.y)
    expect((await place(bar)).x - at.x).toBeGreaterThan(40)
    await g.to(at.x + 170, at.y)
    await g.lift()
    await expect(bar).toHaveCount(0)
    await expect(row(page, 'Friend').locator('.count')).toHaveCount(0) // still read: that isn't Undo
  })
})

test.describe('pulling', () => {
  test('the list comes down with the finger and says when letting go refreshes', async ({ page }) => {
    await start(page)
    await unfold(page)
    const list = page.locator('#sources'), sign = page.locator('.pullsign')
    const top = (await place(list)).y
    const f = await finger(page, 200, 300)
    await f.to(200, 350)
    expect((await place(list)).y - top).toBeGreaterThan(12)
    await expect(sign).toHaveText('') // an icon turning says enough
    expect(await seen(sign)).toBeLessThan(0.9)
    await f.to(200, 440)
    await expect(page.locator('[data-pull=ready] .pullsign')).toBeAttached()
    expect(await seen(sign)).toBe(1)
    await f.to(200, 340) // or not
    await expect(page.locator('[data-pull=ready]')).toHaveCount(0)
    await f.lift()
    await page.waitForTimeout(260)
    expect((await place(list)).y).toBeCloseTo(top, 0)
    await expect(page.locator('.toast > div')).toHaveCount(0)
    const friend = await row(page, 'Weekly').getAttribute('data-feed')
    await page.request.get(`/test/post?feed=${friend}&title=Late+news`)
    const g = await finger(page, 200, 300)
    await g.to(200, 440)
    await g.lift()
    await expect(row(page, 'Weekly').locator('.count')).toHaveText('1')
    await page.waitForTimeout(300)
    const h = await finger(page, 200, 300)
    await h.to(200, 440)
    await h.lift()
    await expect(page.locator('.toast')).toContainText('No new posts')
  })

  test('pulling up past the end of a feed lifts it off what is underneath, and closes it', async ({ page }) => {
    await start(page)
    await open(page, 'Friend')
    const feed = page.locator('.feed'), layer = page.locator('.layer'), under = page.locator('.home')
    const bottom = () => feed.evaluate((e: Element) => { e.scrollTop = e.scrollHeight })
    const y = () => layer.evaluate((e: Element) => Math.round(e.getBoundingClientRect().y))
    await bottom()
    await page.waitForTimeout(300)
    const f = await finger(page, 200, 600)
    await f.to(200, 540)
    expect(Math.abs((await y()) + 35)).toBeLessThan(3) // along with the finger, once past the slop, but heavier
    expect((await place(under)).x).toBeCloseTo((await place(layer)).x, 0) // it lies right there, not off to a side
    expect(await seen(page.locator('.shade'))).toBeLessThan(0.98)
    await f.to(200, 400)
    expect(Math.abs((await y()) + 133)).toBeLessThan(3)
    await f.to(200, 580) // or not
    await f.lift()
    await page.waitForTimeout(300)
    await expect(layer).toHaveCount(1)
    expect(await y()).toBe(0)
    expect(await feed.evaluate((e: Element) => e.scrollHeight - e.clientHeight - e.scrollTop)).toBeLessThan(2) // still at the end
    const g = await finger(page, 200, 600)
    await g.to(200, 440)
    const from = await y()
    const going = page.evaluate(async () => {
      const at: number[][] = []
      for (let e = document.querySelector('.layer'); e?.isConnected; await new Promise(requestAnimationFrame)) { const b = e.getBoundingClientRect(); at.push([b.x, b.y]) }
      return at
    })
    await g.lift()
    const way = await going
    expect(new Set(way.map(p => p[1])).size).toBeGreaterThan(4)
    for (const [x, y] of way) { expect(x).toBeCloseTo(0, 0); expect(y).toBeLessThan(from + 2) } // up, and never back down first
    await expect(layer).toHaveCount(0)
    await expect(row(page, 'Friend')).toHaveCount(0)
    await expect(page.locator('.toast > div')).toHaveCount(0)
    expect(await under.evaluate((e: Element) => e.getBoundingClientRect().x)).toBe(0)
    await unfold(page)
    await open(page, 'Friend') // the next one comes in as usual
    await page.waitForTimeout(300)
    expect(await layer.evaluate((e: Element) => [e.getBoundingClientRect().x, e.getBoundingClientRect().y])).toEqual([0, 0])
  })
})

test('nothing on the screen explains how to use it', async ({ page }) => {
  await start(page)
  const said = /\b(swipe|pull|hold|let go|got it)\b/i
  await expect(page.locator('body')).not.toContainText(said)
  await open(page, 'Friend')
  await expect(page.locator('.feed article').first()).toBeVisible()
  await expect(page.locator('body')).not.toContainText(said)
  // The last post is the last thing there.
  expect(await page.locator('.feed > :not(.room)').last().evaluate((e: Element) => e.tagName)).toBe('ARTICLE')
})
