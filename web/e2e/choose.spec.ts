import { expect, test, type Page } from '@playwright/test'
import { click, desk, finger, focus, menu, place, row, start, title, undo } from './help.ts'

const picked = (page: Page) => page.locator('li.picked .name').allTextContents()
const bar = (page: Page) => page.locator('.bar.chosen')
const names = (page: Page) => page.locator('li[data-feed] .name').allTextContents()
const hold = async (page: Page, name: string) => {
  const p = await place(row(page, name)), f = await finger(page, 150, p.y)
  await expect(bar(page)).toBeVisible({ timeout: 700 })
  return { f, y: p.y }
}
const ended = async (page: Page) => {
  await expect(bar(page)).toHaveCount(0)
  await expect(page.locator('li.picked')).toHaveCount(0)
}

test.describe('holding a source', () => {
  test('selects it, moves nothing and opens no menu; taps then add and remove', async ({ page }) => {
    await start(page)
    const before = await place(row(page, 'Friend').locator('.name'))
    const { f, y } = await hold(page, 'Friend')
    // Android's own long press, a little later
    expect(await page.evaluate(y => !document.elementFromPoint(150, y)!.dispatchEvent(new PointerEvent('contextmenu', { bubbles: true, cancelable: true, pointerType: 'touch' })), y)).toBe(true)
    await f.lift()
    await page.waitForTimeout(400)
    await expect(menu(page)).toHaveCount(0)
    expect(await picked(page)).toEqual(['Friend'])
    expect(await place(row(page, 'Friend').locator('.name'))).toEqual(before)
    await row(page, 'Daily').locator('.main').tap()
    await page.touchscreen.tap(390, (await place(row(page, 'Tables'))).y) // where its three dots were
    await expect(bar(page)).toContainText('3 selected')
    await expect(page.locator('.layer')).toHaveCount(0)
    for (const n of ['Daily', 'Tables', 'Friend']) await row(page, n).locator('.main').tap()
    await ended(page)
    await row(page, 'Friend').locator('.main').tap()
    await expect(title(page)).toHaveText('Friend')
  })

  test('sliding on takes in those it passes, until it comes back', async ({ page }) => {
    await start(page)
    const all = await names(page), first = all[0]
    const { f, y } = await hold(page, first)
    const third = (await place(row(page, all[2]))).y
    await f.to(150, third)
    expect(await picked(page)).toEqual(all.slice(0, 3))
    await f.to(150, y)
    expect(await picked(page)).toEqual([first])
    await f.to(150, third)
    await f.lift()
    expect(await picked(page)).toEqual(all.slice(0, 3))
    expect(await page.locator('#sources').evaluate(e => e.scrollTop)).toBe(0)
  })

  test('at the end of a long list it scrolls along', async ({ page }) => {
    await page.setViewportSize({ width: 412, height: 330 })
    await start(page)
    const all = await names(page)
    const { f } = await hold(page, all[0])
    const b = (await page.locator('#sources').boundingBox())!
    await f.to(150, b.y + b.height - 5)
    await expect.poll(() => picked(page)).toEqual(all)
    await f.lift()
  })

  test('back lets go of them, and scrolling selects nothing', async ({ page }) => {
    await start(page)
    const { f } = await hold(page, 'Friend')
    await f.lift()
    await page.goBack()
    await ended(page)
    const p = await place(row(page, 'Friend')), g = await finger(page, 150, p.y)
    await g.to(150, p.y - 40)
    await page.waitForTimeout(500)
    await g.lift()
    await ended(page)
  })

  test('one Undo puts back what was done to all of them', async ({ page }) => {
    await start(page)
    const two = async () => {
      const { f } = await hold(page, 'Friend')
      await f.lift()
      await page.waitForTimeout(100)
      await row(page, 'Daily').locator('.main').tap()
      await expect(bar(page)).toContainText('2 selected')
    }
    const pick = async (what: string) => {
      await bar(page).getByLabel('Options').tap()
      await menu(page).getByText(what, { exact: true }).tap()
    }
    const count = (n: string) => row(page, n).locator('.count')
    const was = await count('Daily').textContent()
    await two()
    await bar(page).getByLabel('Mark read').tap()
    await ended(page)
    await expect(page.locator('.toast')).toContainText('Marked 2 sources read')
    await expect(count('Daily')).toHaveCount(0)
    await undo(page).tap()
    await expect(count('Friend')).toHaveText('3')
    await expect(count('Daily')).toHaveText(was!)

    await two()
    await pick('Mute')
    await ended(page)
    await expect(page.locator('.row.muted')).toHaveCount(2)
    await undo(page).tap()
    await expect(page.locator('.row.muted')).toHaveCount(0)

    const news = page.locator('section', { has: page.locator('h2', { hasText: 'News' }) }), people = page.locator('section', { has: page.locator('h2', { hasText: 'People' }) })
    await two()
    await pick('Move to section')
    await menu(page).getByText('News', { exact: true }).tap()
    await ended(page)
    await expect(news.locator('.name', { hasText: 'Friend' })).toBeVisible()
    await undo(page).tap()
    await expect(people.locator('.name', { hasText: 'Friend' })).toBeVisible()

    await two()
    await pick('Unsubscribe')
    await expect(row(page, 'Friend')).toHaveCount(0)
    await expect(row(page, 'Daily')).toHaveCount(0)
    await undo(page).tap()
    await expect(row(page, 'Friend')).toHaveCount(1)
    await expect(row(page, 'Daily')).toHaveCount(1)
    await ended(page)
  })
})

test.describe('selecting in a wide window', () => {
  test.use(desk)

  test('with a mouse: Ctrl adds, a right click asks about them all, opening something ends it', async ({ page }) => {
    await start(page)
    await click(page, 'Tables')
    await expect(title(page)).toHaveText('Tables')
    await row(page, 'Friend').locator('.main').click({ modifiers: ['Control'] })
    await click(page, 'Daily')
    await expect(bar(page)).toContainText('2 selected')
    await expect(title(page)).toHaveText('Tables')
    await row(page, 'Friend').click({ button: 'right' })
    await expect(menu(page)).toHaveAttribute('aria-label', '2 sources')
    await page.keyboard.press('Escape')
    await expect(menu(page)).toHaveCount(0)
    await expect(bar(page)).toBeVisible()
    await page.locator('.places button').first().click()
    await ended(page)
  })

  test('with keys', async ({ page }) => {
    await start(page)
    await row(page, 'Friend').locator('.main').focus()
    await page.keyboard.press('x')
    await page.keyboard.press('ArrowDown') // the next section
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('x')
    await expect(bar(page)).toContainText('2 selected')
    const on = await focus(page)
    await page.keyboard.press('m')
    await expect(menu(page)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(menu(page)).toHaveCount(0)
    await row(page, 'Friend').locator('.main').focus()
    await page.keyboard.press('ArrowRight')
    await ended(page)
    await expect(page.locator('.toast')).toContainText('Marked 2 sources read')
    expect(await focus(page)).toBe('row Friend')
    await page.keyboard.press('x')
    await page.keyboard.press('Escape')
    await ended(page)
    expect(on).toMatch(/^row /)
  })
})
