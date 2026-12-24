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
    expect(await seen(read)).toBe(0)
    const f = await finger(page, 200, 300)
    await f.to(270, 300)
    await expect(read).toHaveText(/Mark read/)
    const half = await seen(read)
    expect(half).toBeGreaterThan(0.2)
    expect(half).toBeLessThan(0.8)
    expect(await seen(skip)).toBe(0)
    await expect(card(page)).not.toHaveAttribute('data-armed', /./)
    await f.to(375, 300)
    expect(await seen(read)).toBe(1)
    await expect(card(page)).toHaveAttribute('data-armed', 'right')
    await f.to(40, 300) // all the way across, without lifting
    expect(await seen(read)).toBe(0)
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
