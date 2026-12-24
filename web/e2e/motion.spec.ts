// How things move: they follow the finger, say what letting go will do, and
// finish the movement the finger began.
import { expect, test } from '@playwright/test'
import { card, drag, finger, open, place, row, seen, start, swipe } from './help.ts'

const tab = (page: any, name: string) => page.locator('.tabbar').getByText(name, { exact: true }).tap()
const counter = (page: any) => page.locator('.tab:not(.off) .deckbar span').first()

test.describe('catch up cards', () => {
  const begin = async (page: any) => {
    await start(page)
    await tab(page, 'Catch up')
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
    const watch = () => page.evaluate(() => new Promise<number[]>(ok => {
      const xs: number[] = [], t = performance.now()
      const look = () => {
        for (const c of document.querySelectorAll('.card.gone, .card.front')) xs.push(Math.round(c.getBoundingClientRect().x))
        performance.now() - t < 500 ? requestAnimationFrame(look) : ok(xs)
      }
      look()
    }))
    const away = watch()
    await page.getByRole('button', { name: 'Mark read' }).tap()
    expect(Math.max(...(await away))).toBeGreaterThan(250)
    await expect(page.locator('.card.gone')).toHaveCount(0)
    const back = watch()
    await page.locator('.deckbar button').tap()
    expect(Math.max(...(await back))).toBeGreaterThan(150)
    await expect(card(page).locator('h2')).toHaveText(name!)
    await expect(counter(page)).toHaveText('1 of 4')
  })

  test('a card can be caught while it is still coming back', async ({ page }) => {
    await begin(page)
    await page.evaluate(() => { // does the finger get hold of the card at all?
      new MutationObserver(() => { if (document.querySelector('.card.front[data-swipe=left]')) (window as any).held = true })
        .observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-swipe'] })
    })
    await page.getByRole('button', { name: 'Mark read' }).tap()
    await expect(page.locator('.card.gone')).toHaveCount(0)
    await page.waitForTimeout(300)
    await page.evaluate(() => { (window as any).held = false })
    const from = await place(card(page))
    // Touch down one frame after Undo, when it has hardly begun to return.
    // Real touches from outside the page arrive too late to hit that moment.
    await page.evaluate(async () => {
      Element.prototype.setPointerCapture = () => {}
      const frame = () => new Promise(requestAnimationFrame)
      document.querySelector<HTMLElement>('.tab:not(.off) .deckbar button')!.click()
      await frame()
      await frame()
      const on = document.elementFromPoint(330, 300)! // the card behind, as yet
      const send = (type: string, x: number) => on.dispatchEvent(new PointerEvent(type, { bubbles: true, isPrimary: true, pointerType: 'touch', pointerId: 7, clientX: x, clientY: 300 }))
      send('pointerdown', 330)
      for (let x = 320; x >= 60; x -= 20) { send('pointermove', x); await frame() }
      send('pointerup', 60)
    })
    await expect(page.locator('.card.gone')).toHaveCount(0)
    expect(await page.evaluate(() => (window as any).held)).toBe(true)
    await expect(counter(page)).toHaveText('2 of 4') // and skipped
    await page.waitForTimeout(300)
    expect((await place(card(page))).x).toBeCloseTo(from.x, 0)
    await expect(card(page)).not.toHaveAttribute('style', /translate/)
  })

  test('quick decisions all count, even while the last card is still leaving', async ({ page }) => {
    await begin(page)
    await page.evaluate(() => {
      const b = () => [...document.querySelectorAll<HTMLElement>('.tab:not(.off) .choices button')]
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
    await page.evaluate(() => document.querySelectorAll<HTMLElement>('.tab:not(.off) .choices button')[1].click())
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
    await expect(page.locator('.card.gone')).toHaveCount(0, { timeout: 60 })
    await expect(counter(page)).toHaveText('2 of 4')
  })
})

test.describe('screens', () => {
  const layers = (page: any) => page.locator('.layer')
  const tabs = (page: any) => page.locator('.tabs')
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
    await open(page, 'Friend')
    await opened(page)
    await page.goBack() // the history still matches the screens
    await expect(layers(page)).toHaveCount(0)
  })

  test('a menu rises from the bottom and can be pulled back down', async ({ page }) => {
    await start(page)
    await page.getByLabel('Options for Daily').tap()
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
    await expect(row(page, 'Daily').locator('.count')).toHaveText('60') // nothing was chosen
  })

  test('a menu slides in and out instead of blinking', async ({ page }) => {
    await start(page)
    const path = (tap: string) => page.evaluate(tap => new Promise<number[]>(ok => {
      const ys: number[] = [], t = performance.now()
      document.querySelector<HTMLElement>(tap)!.click()
      const look = () => {
        const s = document.querySelector('.sheet')
        if (s) ys.push(Math.round(s.getBoundingClientRect().y))
        performance.now() - t < 400 ? requestAnimationFrame(look) : ok(ys)
      }
      requestAnimationFrame(look)
    }), tap)
    const inward = await path('li[data-feed] .icon')
    expect(new Set(inward).size).toBeGreaterThan(3)
    expect(inward[0]).toBeGreaterThan(inward.at(-1)! + 50)
    const out = await path('.sheet button:last-child')
    expect(new Set(out).size).toBeGreaterThan(3)
    expect(out.at(-1)).toBeGreaterThan(out[0])
  })
})

test.describe('holding a post', () => {
  const ring = (page: any) => page.locator('.layer:not(.leaving) .ring')
  const hold = async (page: any, name: string) => {
    await start(page)
    await open(page, 'Friend')
    const post = page.locator('.feed article', { hasText: name })
    await expect(post).toBeVisible()
    await page.waitForTimeout(300)
    const at = await place(post.locator('.html'))
    const f = await finger(page, 200, at.y)
    return { post, f, y: at.y }
  }
  /** Where a choice comes to rest. It's still on its way there when the ring opens. */
  const spot = (page: any, name: string) => ring(page).getByRole('button', { name }).evaluate((e: HTMLElement) => {
    const at = (v: string) => parseFloat(e.style.getPropertyValue(v))
    return { x: at('left') + at('--x'), y: at('top') + at('--y') }
  })

  test('opens a menu around the finger; sliding to a choice and letting go makes it', async ({ page }) => {
    const { post, f } = await hold(page, 'Friend post 5')
    const top = await page.locator('.feed').evaluate((e: Element) => e.scrollTop)
    await expect(ring(page)).toBeVisible({ timeout: 700 })
    await page.waitForTimeout(260)
    const to = await spot(page, 'Save to Read later')
    await f.to(to.x, to.y)
    await expect(ring(page).locator('[data-on]')).toHaveAttribute('aria-label', 'Save to Read later')
    await f.lift()
    await expect(post).toContainText('Saved')
    await expect(ring(page)).toHaveCount(0)
    await expect(page.locator('.layer')).toHaveCount(1) // the feed neither scrolled nor closed
    expect(await page.locator('.feed').evaluate((e: Element) => e.scrollTop)).toBe(top)
  })

  test("the phone's own long press doesn't take the finger away", async ({ page }) => {
    const { post, f, y } = await hold(page, 'Friend post 5')
    await expect(ring(page)).toBeVisible()
    // Android sends this under a finger that's still down. Left alone, Chrome
    // ends the touch, and sliding does nothing.
    const stopped = () => page.evaluate(y => !document.elementFromPoint(200, y)!.dispatchEvent(new PointerEvent('contextmenu', { bubbles: true, cancelable: true, pointerType: 'touch' })), y)
    expect(await stopped()).toBe(true)
    const to = await spot(page, 'Save to Read later')
    await f.to(to.x, to.y)
    expect(await stopped()).toBe(true)
    await f.lift()
    await expect(post).toContainText('Saved')
    await expect(page.locator('.sheet')).toHaveCount(0)
  })

  test('opens soon enough to press and slide in one go', async ({ page }) => {
    const { post, f } = await hold(page, 'Friend post 5')
    await page.waitForTimeout(340) // sooner than Android's own long press, 400
    const { x, y } = await spot(page, 'Save to Read later')
    await f.to(x, y)
    await f.lift()
    await expect(post).toContainText('Saved')
  })

  test('letting go without sliding leaves it open to tap', async ({ page }) => {
    const { post, f } = await hold(page, 'Friend post 5')
    await expect(ring(page)).toBeVisible()
    await f.lift()
    await page.waitForTimeout(400)
    await expect(ring(page).getByRole('button')).toHaveCount(5)
    await ring(page).getByRole('button', { name: 'Save to Read later' }).tap()
    await expect(post).toContainText('Saved')
    await expect(ring(page)).toHaveCount(0)
  })

  test('sliding back to the middle calls it off, and so does the back button', async ({ page }) => {
    const { f, y } = await hold(page, 'Friend post 5')
    await expect(ring(page)).toBeVisible()
    const to = await spot(page, 'Share')
    await f.to(to.x, to.y)
    await f.to(200, y)
    await expect(ring(page).locator('[data-on]')).toHaveCount(0)
    await f.lift()
    await expect(ring(page)).toHaveCount(0)
    await expect(page.locator('.layer')).toHaveCount(1)
    await page.waitForTimeout(400)
    const g = await finger(page, 200, y)
    await expect(ring(page)).toBeVisible()
    await g.lift()
    await page.goBack()
    await expect(ring(page)).toHaveCount(0)
    await expect(page.locator('.layer')).toHaveCount(1)
  })

  test('scrolling and swiping never open it', async ({ page }) => {
    const { f, y } = await hold(page, 'Friend post 5')
    await f.to(170, y)
    await page.waitForTimeout(600)
    await expect(ring(page)).toHaveCount(0)
    await f.lift()
  })
})

test.describe('rows', () => {
  const x = (l: any) => l.evaluate((e: Element) => Math.round(e.getBoundingClientRect().x))
  /** Every place an element was drawn over the next moment. */
  const path = (l: any, ms = 500) => l.evaluate((e: Element, ms: number) => new Promise<number[]>(ok => {
    const ys: number[] = [], t = performance.now()
    const look = () => { ys.push(Math.round(e.getBoundingClientRect().y)); performance.now() - t < ms ? requestAnimationFrame(look) : ok(ys) }
    look()
  }), ms)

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
    await page.goBack()
    await expect(page.locator('.layer')).toHaveCount(0)
    await tab(page, 'Read later')
    const all = page.locator('.tab:not(.off) article')
    await expect(all).toHaveCount(2)
    const second = await all.nth(1).elementHandle()
    const moving = path(second!, 900)
    await drag(page, [100, (await place(all.first())).y], [350, (await place(all.first())).y])
    expect(new Set(await moving).size).toBeGreaterThan(4)
    const parting = path(second!, 500)
    await page.locator('.toast button').tap()
    expect(new Set(await parting).size).toBeGreaterThan(4)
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
    const list = page.locator('#sources'), sign = page.locator('.pullsign')
    const top = (await place(list)).y
    const f = await finger(page, 200, 300)
    await f.to(200, 350)
    expect((await place(list)).y - top).toBeGreaterThan(12)
    await expect(sign).toContainText('Pull to refresh')
    expect(await seen(sign)).toBeLessThan(0.9)
    await f.to(200, 440)
    await expect(sign).toContainText('Let go to refresh')
    expect(await seen(sign)).toBe(1)
    await f.to(200, 340) // or not
    await expect(sign).toContainText('Pull to refresh')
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

  test('pulling up past the end of a feed closes it, and it leaves that way', async ({ page }) => {
    await start(page)
    await open(page, 'Friend')
    const feed = page.locator('.feed'), layer = page.locator('.layer')
    await feed.evaluate((e: Element) => { e.scrollTop = e.scrollHeight })
    await page.waitForTimeout(300)
    const top = (await place(feed)).y
    const f = await finger(page, 200, 600)
    await f.to(200, 560)
    await expect(page.locator('.pull .idle')).toHaveText('Pull up to close')
    await f.to(200, 460)
    expect(top - (await place(feed)).y).toBeGreaterThan(25)
    await expect(page.locator('.pull .ready')).toHaveText('Let go to close')
    await f.to(200, 580) // or not
    await f.lift()
    await page.waitForTimeout(300)
    await expect(layer).toHaveCount(1)
    expect((await place(feed)).y).toBeCloseTo(top, 0)
    await feed.evaluate((e: Element) => { e.scrollTop = e.scrollHeight }) // going back down also scrolled it
    const g = await finger(page, 200, 600)
    await g.to(200, 460)
    await expect(page.locator('.pull .ready')).toBeVisible()
    const from = (await place(feed)).y
    const going = page.evaluate(async () => {
      const at: number[][] = []
      for (let e = document.querySelector('.feed'); e?.isConnected; await new Promise(requestAnimationFrame)) { const b = e.getBoundingClientRect(); at.push([b.x, b.y + b.height / 2]) }
      return at
    })
    await g.lift()
    const way = await going
    expect(new Set(way.map(p => p[1])).size).toBeGreaterThan(4)
    for (const [x, y] of way) { expect(x).toBeCloseTo(0, 0); expect(y).toBeLessThan(from + 2) } // up, and never back down first
    await expect(layer).toHaveCount(0)
    await expect(row(page, 'Friend').locator('.count')).toHaveCount(0)
    await expect(page.locator('.toast > div')).toHaveCount(0)
    await open(page, 'Friend') // the next one comes in as usual
    await expect(feed).toBeVisible()
    await page.waitForTimeout(300)
    expect((await place(feed)).x).toBeCloseTo(200, -2)
    await feed.evaluate((e: Element) => { e.scrollTop = e.scrollHeight })
    await page.locator('.pull').tap()
    await expect(layer).toHaveCount(0)
  })
})

test.describe('tips', () => {
  const tip = (page: any) => page.locator('.tip:visible')

  test('say what a swipe does until it has been done once', async ({ page }) => {
    await start(page)
    await expect(tip(page)).toContainText('Swipe a source right to mark it read')
    await swipe(page, row(page, 'Friend'), 'right')
    await expect(tip(page)).toHaveCount(0)
    await page.reload()
    await expect(row(page, 'Friend')).toBeVisible()
    await expect(tip(page)).toHaveCount(0)
    await open(page, 'Daily')
    await expect(page.locator('.layer .tip')).toContainText('Swipe a post left to save it')
    await page.getByRole('button', { name: 'Got it' }).tap()
    await expect(tip(page)).toHaveCount(0)
  })

  test('there are none before there is anything to swipe', async ({ page }) => {
    await start(page, 'empty')
    await expect(page.locator('.empty').first()).toBeVisible()
    await expect(tip(page)).toHaveCount(0)
  })
})
