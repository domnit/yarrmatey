import { expect, test, type Page } from '@playwright/test'
import { click, desk, drag, goBack, goTo, open, post, start, title } from './help.ts'

const bar = (page: Page) => page.locator('.playing:not(.leaving)')
const essay = (page: Page, n: number) => page.locator('.pane:not([inert]) article', { hasText: `Essays post ${n}` })
const slider = (page: Page) => page.locator('.pane:not([inert]) .listen').getByRole('slider')
const at = (page: Page) => slider(page).evaluate((e: HTMLInputElement) => Number(e.value))
const to = (page: Page, s: number) => slider(page).evaluate((e: HTMLInputElement, s) => { e.value = String(s); e.dispatchEvent(new Event('input', { bubbles: true })) }, s)
const spoken = async (page: Page) => Number(await (await page.request.get('/test/spoken')).text())
const kept = (page: Page) => page.evaluate(async () => (await (await caches.open('spoken')).keys()).length)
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
  await expect(essay(page, 1).getByRole('button', { name: 'Listen' })).toHaveCount(0)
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
  await essay(page, 1).getByRole('button', { name: 'Play' }).tap()
  await expect.poll(() => at(page)).toBeGreaterThan(8.6)

  // At its end the bar goes, and what's being read stays where it is.
  const was = (await text.boundingBox())!.y
  await to(page, 11.7)
  await expect(bar(page)).toHaveCount(0)
  expect((await text.boundingBox())!.y).toBe(was)
  expect(await spoken(page)).toBe(1)
  expect(await kept(page)).toBe(0) // it isn't in Read later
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
    await page.setViewportSize({ width: 900, height: 700 })
    for (const b of await one.locator('.acts .icon').all()) {
      const { x, width } = (await b.boundingBox())!
      expect(x + width).toBeLessThan(900)
    }
  })
})
