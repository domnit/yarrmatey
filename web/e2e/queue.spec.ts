import { expect, test, type Page } from '@playwright/test'
import { click, desk, drag, focus, goBack, goTo, menu, open, place, post, start, wav } from './help.ts'

const bar = (page: Page) => page.locator('.playing:not(.leaving)')
const essay = (page: Page, n: number) => page.locator('.pane:not([inert]) article', { hasText: `Essays post ${n}` })
const slider = (page: Page) => bar(page).getByRole('slider')
const at = (page: Page) => slider(page).evaluate((e: HTMLInputElement) => Number(e.value))
const to = (page: Page, s: number) => slider(page).evaluate((e: HTMLInputElement, s) => { e.value = String(s); e.dispatchEvent(new Event('input', { bubbles: true })) }, s)
const spoken = async (page: Page) => Number(await (await page.request.get('/test/spoken')).text())
const queue = (page: Page) => page.locator('.layer:not(.leaving) .queue')
const names = (page: Page) => queue(page).locator('.main b').allTextContents()
const count = (page: Page, n: number) => expect(bar(page).getByRole('button', { name: `Queue, ${n}`, exact: true })).toBeVisible()
const openQueue = async (page: Page) => {
  await bar(page).getByRole('button', { name: /^Queue/ }).tap()
  await expect(queue(page)).toBeVisible()
  await page.waitForTimeout(260)
}
const ask = async (page: Page, n: number) => {
  const e = essay(page, n)
  await expect(e.getByRole('button', { name: /^Show (more|less)/ })).toBeVisible()
  if (await e.getByRole('button', { name: 'Show more' }).count()) await e.getByRole('button', { name: 'Show more' }).tap()
  await e.getByRole('button', { name: 'Listen' }).tap()
}
const add = async (page: Page, n: number) => {
  await ask(page, n)
  await menu(page).getByText('Add to queue').tap()
  await expect(page.locator('.layer .sheet')).toHaveCount(0)
}
/** Plays the first essay, all of which is here, with others after it. */
const fill = async (page: Page, ...more: number[]) => {
  await start(page, 'spoken')
  await open(page, 'Essays')
  await ask(page, 1)
  await expect(slider(page)).toHaveAttribute('max', '12')
  for (const n of more) await add(page, n)
}

test('with something playing, play asks: now, or in the queue', async ({ page }) => {
  await fill(page)
  await expect(menu(page)).toHaveCount(0) // nothing was playing, so it just played
  await expect(bar(page).getByRole('button', { name: /^Queue/ })).toHaveCount(0)
  await add(page, 2)
  await expect(bar(page)).toContainText('Essays post 1')
  await count(page, 1)
  await page.locator('.toast button').tap()
  await expect(bar(page).getByRole('button', { name: /^Queue/ })).toHaveCount(0)

  await add(page, 2)
  await ask(page, 2)
  await menu(page).getByText('Remove from queue').tap()
  await expect(bar(page).getByRole('button', { name: /^Queue/ })).toHaveCount(0)

  // What's interrupted is next, and goes on from where it was.
  await to(page, 5)
  const asked = await spoken(page)
  await ask(page, 2)
  await menu(page).getByText('Play now').tap()
  await expect(bar(page)).toContainText('Essays post 2')
  await count(page, 1)
  await expect(slider(page)).toHaveAttribute('max', '12')
  await to(page, 11.7)
  await expect(bar(page)).toContainText('Essays post 1')
  await expect.poll(() => at(page)).toBeGreaterThan(5)
  expect(await at(page)).toBeLessThan(8)
  await expect(bar(page).getByRole('button', { name: 'Pause' })).toBeVisible()
  expect(await spoken(page)).toBe(asked + 1) // the first was still here

  // Its own button only pauses it.
  await essay(page, 1).getByRole('button', { name: 'Pause' }).tap()
  await expect(menu(page)).toHaveCount(0)
})

test('one post read aloud goes into the next without the player stopping, or a phone would end it there', async ({ page }) => {
  await page.addInitScript(() => {
    const seen: string[] = [], known = new WeakSet<HTMLMediaElement>(), play = HTMLMediaElement.prototype.play
    Object.assign(window, { seen })
    HTMLMediaElement.prototype.play = function () {
      if (!known.has(this)) for (const e of ['emptied', 'pause', 'ended']) this.addEventListener(e, () => seen.push(e))
      known.add(this)
      return play.call(this)
    }
  })
  await fill(page, 2, 3)
  await expect.poll(() => spoken(page)).toBe(3) // all of it is here at once
  for (const n of [2, 3]) {
    await to(page, 10.5)
    await expect(bar(page)).toContainText(`Essays post ${n}`)
    await expect(slider(page)).toHaveAttribute('max', '12')
    await expect.poll(() => at(page)).toBeGreaterThan(0.3)
    expect(await at(page)).toBeLessThan(5)
  }
  expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).toEqual([])
  // The last one stays at its end, and then play plays at once.
  await to(page, 11.7)
  await expect(bar(page).getByRole('button', { name: 'Play', exact: true })).toBeVisible()
  await expect(bar(page)).toContainText('Essays post 3')
  await essay(page, 1).getByRole('button', { name: 'Listen' }).tap()
  await expect(bar(page)).toContainText('Essays post 1')
  await expect(bar(page).getByRole('button', { name: /^Queue/ })).toHaveCount(0)
})

test('what comes next can still change once the player has it', async ({ page }) => {
  await fill(page, 2, 3)
  await expect.poll(() => spoken(page)).toBe(3)
  await page.waitForTimeout(500)
  await openQueue(page)
  const a = await place(queue(page).locator('.grip').first())
  await drag(page, [a.x, a.y], [a.x, a.y + 70])
  await expect.poll(() => names(page)).toEqual(['Essays post 3', 'Essays post 2'])
  await goBack(page)
  await to(page, 10.5)
  await expect(bar(page)).toContainText('Essays post 3')
  await expect.poll(() => at(page)).toBeGreaterThan(0.3)
  await count(page, 1)
  await to(page, 11)
  await expect(bar(page)).toContainText('Essays post 2')
  await expect.poll(() => at(page)).toBeGreaterThan(0.3)
})

test('the queue: play, move, remove and clear, each with Undo where something goes', async ({ page }) => {
  await fill(page, 2, 3)
  await bar(page).getByRole('button', { name: 'Pause' }).tap()
  await openQueue(page)
  await expect(queue(page)).toContainText('Up next')
  expect(await names(page)).toEqual(['Essays post 2', 'Essays post 3'])
  // It lies on the player, which still works.
  const q = (await queue(page).boundingBox())!, b = (await bar(page).boundingBox())!
  expect(Math.abs(q.y + q.height - b.y)).toBeLessThan(2)
  await bar(page).getByRole('button', { name: 'Play', exact: true }).tap()
  await bar(page).getByRole('button', { name: 'Pause' }).tap()
  await expect(queue(page)).toBeVisible()

  await expect(queue(page).locator('.out').first()).toBeHidden() // a swipe does it

  // Swiped away, it's gone, and the message about it covers nothing here.
  const r = (await queue(page).locator('li').first().boundingBox())!
  await drag(page, [r.x + 300, r.y + 25], [r.x + 60, r.y + 25])
  await expect.poll(() => names(page)).toEqual(['Essays post 3'])
  await page.waitForTimeout(400)
  const t = (await page.locator('.toast > div').boundingBox())!, now = (await queue(page).boundingBox())!
  expect(t.y + t.height).toBeLessThanOrEqual(now.y - 11)
  await page.locator('.toast button').tap()
  await expect.poll(() => names(page)).toEqual(['Essays post 2', 'Essays post 3'])

  await queue(page).getByText('Essays post 3').tap()
  await expect(bar(page)).toContainText('Essays post 3')
  await expect.poll(() => names(page)).toEqual(['Essays post 1', 'Essays post 2'])

  await queue(page).getByRole('button', { name: 'Clear' }).tap()
  await expect(page.locator('.layer .sheet')).toHaveCount(0)
  await expect(bar(page)).toContainText('Essays post 3')
  await page.locator('.toast button').tap()
  await count(page, 2)

  // Putting the player away clears it as well, and that can be undone too.
  await bar(page).getByRole('button', { name: 'Stop' }).tap()
  await expect(bar(page)).toHaveCount(0)
  await page.locator('.toast button').tap()
  await expect(bar(page)).toContainText('Essays post 3')
  await count(page, 2)
  await openQueue(page)
  await bar(page).getByRole('button', { name: 'Stop' }).tap()
  await expect(page.locator('.layer .sheet')).toHaveCount(0)
  await expect(page.locator('.pane:not([inert]) .bar h1')).toHaveText('Essays') // only the queue closed
})

test('offline, it goes on with what’s here and leaves out the rest', async ({ page, context }) => {
  await fill(page, 2)
  await expect.poll(() => spoken(page)).toBe(2)
  await page.waitForTimeout(500)
  await context.setOffline(true)
  await to(page, 10.5)
  await expect(bar(page)).toContainText('Essays post 2')
  await expect.poll(() => at(page)).toBeGreaterThan(0.3)
})

test('podcasts queue as well', async ({ page }) => {
  await page.route('https://example.com/*.wav', r => r.fulfill({ contentType: 'audio/wav', body: wav(), headers: { 'Accept-Ranges': 'none' } }))
  await start(page, 'talks')
  await open(page, 'Talks')
  const play = page.locator('.pane:not([inert]) article').getByRole('button', { name: 'Play', exact: true })
  const first = await page.locator('.pane:not([inert]) article h3').first().textContent()
  await play.first().tap()
  await expect(slider(page)).toHaveAttribute('max', '60')
  await play.first().tap() // the first of those that don't play
  await menu(page).getByText('Add to queue').tap()
  await count(page, 1)
  await to(page, 59.8)
  await expect(bar(page)).not.toContainText(first!)
  await expect(bar(page).getByRole('button', { name: 'Pause' })).toBeVisible()
  await expect.poll(() => at(page)).toBeGreaterThan(0.2)
  expect(await at(page)).toBeLessThan(10)
})

test('speed is a slider and the usual ones', async ({ page }) => {
  await fill(page)
  const pace = page.locator('.layer:not(.leaving) .pace'), rate = bar(page).locator('.speed')
  await rate.tap()
  await expect(pace.locator('[aria-current=true]')).toHaveText('1×')
  await page.waitForTimeout(260)
  await pace.getByRole('slider').fill('1.7')
  await expect(rate).toHaveText('1.7×')
  await expect(pace.locator('p')).toHaveText('1.7×')
  await expect(pace.locator('[aria-current=true]')).toHaveCount(0)
  await pace.getByRole('button', { name: '1.5×' }).tap()
  await expect(page.locator('.layer .sheet')).toHaveCount(0)
  await expect(rate).toHaveText('1.5×')
  await rate.tap()
  await expect(pace).toBeVisible()
  await rate.tap() // it closes what it opened
  await expect(page.locator('.layer .sheet')).toHaveCount(0)
})

test('Read later’s play asks as well', async ({ page }) => {
  await fill(page)
  await essay(page, 2).getByLabel(/^Options for/).tap()
  await page.getByRole('dialog').getByText('Listen later').tap()
  await goBack(page)
  await goTo(page, 'Read later')
  await essay(page, 2).locator('.excerpt').tap()
  await essay(page, 2).getByRole('button', { name: 'Listen' }).tap()
  await menu(page).getByText('Add to queue').tap()
  await count(page, 1)
})

test.describe('in a wide window', () => {
  test.use(desk)
  test('everything about the queue has a key', async ({ page }) => {
    await start(page, 'spoken')
    await click(page, 'Essays')
    for (const n of [1, 2, 3]) {
      await expect(post(page, `Essays post ${n}`)).toBeVisible()
      if (n > 1) await page.keyboard.press('j')
      await expect(post(page, `Essays post ${n}`)).toHaveClass(/cur/)
      await page.keyboard.press('Enter')
      const listen = post(page, `Essays post ${n}`).locator('.hear')
      await expect(listen).toBeVisible()
      await page.waitForTimeout(400) // until it has scrolled there
      const b = (await listen.boundingBox())!
      await page.keyboard.press('p')
      if (n === 1) { await expect(bar(page)).toBeVisible(); continue }
      // The menu is under the button.
      const m = (await menu(page).boundingBox())!
      expect(Math.abs(m.y - b.y - b.height)).toBeLessThan(8)
      await page.keyboard.press('a')
      await page.keyboard.press('Enter')
      await expect(menu(page)).toHaveCount(0)
    }
    await count(page, 2)
    await page.keyboard.press('q')
    await expect(queue(page)).toBeVisible()
    await expect.poll(() => focus(page)).toContain('Essays post 2')
    const q = (await queue(page).boundingBox())!, b = (await bar(page).boundingBox())!
    expect(q.y + q.height).toBeLessThan(b.y)
    await page.keyboard.press('Shift+ArrowDown')
    await expect.poll(() => names(page)).toEqual(['Essays post 3', 'Essays post 2'])
    await expect.poll(() => focus(page)).toContain('Essays post 2')
    await page.keyboard.press('ArrowUp')
    await expect.poll(() => focus(page)).toContain('Essays post 3')
    await page.keyboard.press('x')
    await expect.poll(() => names(page)).toEqual(['Essays post 2'])
    await expect.poll(() => focus(page)).toContain('Essays post 2')
    // By mouse, a row has a button for that.
    await page.mouse.move(900, 300)
    await queue(page).locator('li').hover()
    await queue(page).getByRole('button', { name: 'Remove Essays post 2' }).click()
    await expect(menu(page)).toHaveCount(0)
    await page.keyboard.press('>')
    await expect(bar(page).locator('.speed')).toHaveText('1.25×')
    await page.keyboard.press('<')
    await expect(bar(page).locator('.speed')).toHaveText('1×')
  })
})
