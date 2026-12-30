// A wide window: the source list stays, and everything else opens beside it.
import { expect, test, type Page } from '@playwright/test'
import { click, cur, desk, drag, finger, front, goBack, menu, post, row, start, title, unshuffled } from './help.ts'

test.use(desk)

const list = (page: Page) => page.locator('#sources')
const box = async (l: ReturnType<Page['locator']>) => (await l.boundingBox())!

test.describe('side by side', () => {
  test('opens with the list and Catch up', async ({ page }) => {
    await start(page)
    await expect(title(page)).toHaveText('Catch up')
    await expect(page.locator('.card.front h2')).toBeVisible()
    expect((await box(list(page))).width).toBe(288)
    expect((await box(page.locator('.deck'))).x).toBeGreaterThanOrEqual(288)
  })

  test('sources open beside the list, one after another, and Back leaves them all', async ({ page }) => {
    await start(page)
    await click(page, 'Friend')
    await expect(title(page)).toHaveText('Friend')
    await expect(page.locator('.feed article').first()).toBeVisible()
    await click(page, 'Hostile')
    await expect(title(page)).toHaveText('Hostile')
    await expect(page.locator('.layer')).toHaveCount(1)
    await expect(list(page)).toBeInViewport()
    await goBack(page)
    await expect(title(page)).toHaveText('Catch up')
  })

  test('the list says what is open', async ({ page }) => {
    await start(page)
    const here = page.locator('.side [aria-current=page]')
    await expect(here).toHaveText('Catch up')
    await click(page, 'Friend')
    await expect(here).toHaveCount(1)
    await expect(here).toHaveAccessibleName(/^Friend/)
    await page.locator('.side').getByText('Read later').click()
    await expect(here).toHaveText('Read later')
    await expect(title(page)).toHaveText('Read later')
    await expect(page.locator('.layer')).toHaveCount(1) // instead of the source
    await expect(page.locator('.layer').getByLabel('Back')).toBeHidden()
    await page.locator('.side').getByText('Catch up', { exact: true }).first().click()
    await expect(title(page)).toHaveText('Catch up')
  })

  test('a source being decided in Catch up is marked in the list', async ({ page }) => {
    await start(page)
    const first = await front(page)
    await expect(page.locator('li.at .name')).toHaveText([first])
    await page.getByRole('button', { name: 'Skip' }).click()
    await expect(page.locator('li.at .name')).not.toHaveText([first])
    await expect(page.locator('li.at .name')).toHaveText([await front(page)])
  })

  test('at the end of Catch up, what it read is folded away in the list', async ({ page }) => {
    await unshuffled(page) // the last is one of the others
    await start(page)
    const other = page.locator('section', { has: page.locator('h2', { hasText: 'Other' }) }).locator('li[data-feed]')
    const before = await other.count()
    for (let n = 1; n <= 4; n++) {
      await expect(page.locator('.deckbar span')).toHaveText(`${n} of 4`)
      expect(await other.count()).toBe(before) // the list stays as it is meanwhile
      await page.getByRole('button', { name: 'Mark read' }).click()
    }
    await expect(page.locator('.end')).toContainText('You’re caught up')
    await expect(other).toHaveCount(0)
    await page.locator('.deckbar button').click()
    await expect(other).toHaveCount(1)
    await expect(other.locator('.count')).toHaveCount(1)
  })

  test('opened from a card, a source goes back to the next one', async ({ page }) => {
    await start(page)
    const first = await front(page)
    await page.locator('.card.front .title').click()
    await expect(title(page)).toHaveText(first)
    await expect(page.locator('li.at .name')).toHaveText([first])
    await page.locator('.layer').getByLabel('Back').click()
    await expect(title(page)).toHaveText('Catch up')
    await expect(page.locator('.deckbar:visible span')).toHaveText('2 of 4')
    await expect(page.locator('li.at .name')).toHaveText([await front(page)])
  })

  test('opened from the list, there is nothing to go back to', async ({ page }) => {
    await start(page)
    await click(page, 'Friend')
    await expect(title(page)).toHaveText('Friend')
    await expect(page.locator('.layer').getByLabel('Back')).toBeHidden()
  })

  test('settings and a section open beside the list too', async ({ page }) => {
    await start(page)
    await page.getByLabel('Settings').click()
    await expect(title(page)).toHaveText('Settings')
    expect((await box(page.locator('.layer'))).x).toBe(288)
    await page.locator('[data-section]').first().getByRole('button', { name: /^Catch up on News/ }).click()
    await expect(title(page)).toHaveText('News')
    await expect(page.locator('.layer')).toHaveCount(1)
  })

  test('rows are one line, close together, and nothing scrolls sideways', async ({ page }) => {
    await start(page)
    expect((await box(row(page, 'Friend'))).height).toBe(32)
    await click(page, 'Tables')
    await expect(page.locator('.feed article').first()).toBeVisible()
    expect(await page.evaluate(() => document.scrollingElement!.scrollWidth)).toBe(1440)
  })

  test('growing and shrinking the window keeps what is open', async ({ page }) => {
    await start(page)
    await click(page, 'Friend')
    await expect(title(page)).toHaveText('Friend')
    await page.setViewportSize({ width: 700, height: 900 })
    expect((await box(page.locator('.layer'))).x).toBe(0)
    await page.locator('.layer').getByLabel('Back').click()
    await expect(row(page, 'Friend')).toBeVisible()
    await page.locator('.places button', { hasText: 'Catch up' }).click()
    const first = await front(page)
    await page.getByRole('button', { name: 'Skip' }).click()
    await expect(page.locator('.card.front h2')).not.toHaveText(first)
    const second = await front(page)
    await page.setViewportSize({ width: 1440, height: 900 })
    await expect(title(page)).toHaveText('Catch up')
    await expect(page.locator('.card.front h2')).toHaveText([second]) // one deck, not two
    await click(page, 'Friend')
    await expect(title(page)).toHaveText('Friend')
    await page.goBack()
    await expect(title(page)).toHaveText('Catch up')
    await expect(page.locator('.card.front h2')).toHaveText([second])
  })
})

test.describe('reading', () => {
  const acts = (page: Page) => page.locator('.pane:not([inert]) article.cur .acts')
  const feed = (page: Page) => page.locator('.scroll.feed')
  const read = async (page: Page, name: string) => { await click(page, name); await expect(page.locator('.feed article').first()).toBeVisible(); await page.mouse.move(700, 5) }

  test('posts sit in one readable column in the middle, with the time under the title and buttons beside it', async ({ page }) => {
    await start(page)
    await read(page, 'Friend')
    const p = post(page, 'Friend post 4'), text = await box(p.locator('.post')), time = await box(p.locator('time')), buttons = await box(p.locator('.acts .icon').first())
    expect(text.width).toBe(672)
    const pane = await feed(page).evaluate(e => { const b = e.getBoundingClientRect(); return b.x + e.clientLeft + e.clientWidth / 2 })
    expect(Math.abs(text.x + text.width / 2 - pane)).toBeLessThan(2)
    expect(Math.abs(time.x - text.x)).toBeLessThan(2)
    expect(time.y).toBeGreaterThan((await box(p.locator('h3'))).y)
    expect(buttons.x).toBeGreaterThan(text.x + text.width)
    expect(Math.abs((await box(title(page))).x - text.x)).toBeLessThan(2)
  })

  test('in a smaller window the margin still has room', async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 700 })
    await start(page)
    await read(page, 'Friend')
    const p = post(page, 'Friend post 4'), last = await box(p.locator('.acts .icon').last())
    expect(last.x + last.width).toBeLessThan(900)
  })

  test('one post is current: the first new one, then wherever the pointer goes', async ({ page }) => {
    await start(page)
    await read(page, 'Friend')
    await expect(cur(page)).toHaveText(['Friend post 4'])
    const see = (n: number) => post(page, `Friend post ${n}`).locator('.acts .icon').first().evaluate(e => getComputedStyle(e).opacity)
    expect([await see(4), await see(5)]).toEqual(['1', '0'])
    await post(page, 'Friend post 5').hover()
    await expect(cur(page)).toHaveText(['Friend post 5'])
    expect([await see(4), await see(5)]).toEqual(['0', '1'])
  })

  test('scrolling carries it along, so it always shows', async ({ page }) => {
    await start(page)
    await read(page, 'Daily')
    await expect(cur(page)).toHaveText(['Daily post 21'])
    await feed(page).evaluate(e => { e.scrollTop = [...e.querySelectorAll<HTMLElement>('article')].find(a => a.textContent!.includes('Daily post 27'))!.offsetTop })
    await expect(cur(page)).toHaveText(['Daily post 27'])
  })

  test('its buttons save it, copy its link, and put it back once it is read', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await start(page)
    await read(page, 'Daily')
    const p = post(page, 'Daily post 21')
    await acts(page).getByLabel('Save to Read later').click()
    await expect(acts(page).getByLabel('Remove from Read later')).toBeVisible()
    await acts(page).getByLabel('Copy link').click()
    await expect(page.locator('.toast')).toContainText('Link copied')
    await expect(acts(page).getByLabel(/^Mark/)).toHaveCount(0)
    await page.keyboard.press('j')
    await expect(p).not.toHaveClass(/unread/)
    await page.keyboard.press('k')
    await acts(page).getByLabel('Mark unread from here').click()
    await expect(p).toHaveClass(/unread/)
    await post(page, 'Daily post 22').hover()
    await expect(p.getByLabel('Remove from Read later')).toHaveCSS('opacity', '1') // what's saved says so
    await expect(p.getByLabel('Copy link')).toHaveCSS('opacity', '0')
  })

  test('the buttons stay beside a long post', async ({ page }) => {
    await start(page)
    await read(page, 'Tables')
    const p = post(page, 'Tables post 2')
    await p.getByText('Show more').click()
    await expect(p).toHaveClass(/open/)
    await page.setViewportSize({ width: 1440, height: 420 })
    await p.evaluate((e: HTMLElement) => { e.closest('.scroll')!.scrollTop = e.offsetTop + 200 })
    await expect(p.locator('.acts .icon').first()).toBeInViewport()
    expect((await box(p.locator('.acts .icon').first())).y).toBeLessThan(80)
  })

  test('a title is a link to the original, for all a browser does with links', async ({ page }) => {
    await start(page)
    await read(page, 'Friend')
    const link = post(page, 'Friend post 4').locator('h3 a')
    await expect(link).toHaveAttribute('href', 'https://example.com/4')
    await expect(link).toHaveAttribute('target', '_blank')
    await expect(link).toHaveAttribute('rel', /noopener/)
  })

  test('without a finger to pull with, scrolling to the end reads the last posts', async ({ page }) => {
    await start(page)
    await click(page, 'Friend')
    const unread = page.locator('.feed article.unread')
    await expect(unread).toHaveCount(3)
    await page.waitForTimeout(300)
    await feed(page).evaluate(e => { e.scrollTop = e.scrollHeight - e.clientHeight - 100 })
    await expect(unread).toHaveCount(2)
    await feed(page).evaluate(e => { e.scrollTop = e.scrollHeight })
    await expect(unread).toHaveCount(0)
  })

  test('after the last post comes the next source with something new', async ({ page }) => {
    await start(page)
    await read(page, 'Daily')
    await expect(page.locator('.nextup')).toHaveCount(0) // more of this one is still to load
    await read(page, 'Friend')
    await expect(page.locator('.nextup')).toHaveText(/Hostile\s*2/)
    await page.locator('.nextup').click()
    await expect(title(page)).toHaveText('Hostile')
    await expect(row(page, 'Friend').locator('.count')).toHaveCount(0) // going on from the end reads what shows there
    await expect(page.locator('.layer')).toHaveCount(1)
  })

  test('saved posts read the same way, and one opens beside the list', async ({ page }) => {
    await start(page)
    await read(page, 'Friend')
    await acts(page).getByLabel('Save to Read later').click()
    await page.locator('.side').getByText('Read later').click()
    await expect(cur(page)).toHaveText(['Friend post 4'])
    await expect(acts(page).getByLabel(/^Mark/)).toHaveCount(0)
    await post(page, 'Friend post 4').locator('.excerpt').click()
    await expect(title(page)).toHaveText('Friend')
    await expect(post(page, 'Friend post 4').locator('.body')).toBeVisible()
    await page.locator('.layer:not(.leaving)').last().getByLabel('Back').click()
    await acts(page).getByLabel('Remove from Read later').click()
    await expect(page.locator('.pane:not([inert]) .empty')).toBeVisible()
  })
})

const inside = async (page: Page, l: ReturnType<Page['locator']>) => {
  const b = await box(l), v = page.viewportSize()!
  return b.x >= 0 && b.y >= 0 && b.x + b.width <= v.width && b.y + b.height <= v.height
}
/** Asks for the browser's menu, and says whether the app kept it for itself. */
const kept = (l: ReturnType<Page['locator']>) => l.evaluate(e => !e.dispatchEvent(new PointerEvent('contextmenu', { bubbles: true, cancelable: true, pointerType: 'mouse' })))

test.describe('with a mouse', () => {
  test("a row's buttons take the place of its time and count, and nothing moves", async ({ page }) => {
    await start(page)
    const r = row(page, 'Friend'), tools = r.locator('.tools'), name = r.locator('.name')
    await expect(tools).toHaveCSS('opacity', '0')
    await expect(r.locator('.count')).toBeVisible()
    const before = await box(name)
    await r.hover()
    await expect(tools).toHaveCSS('opacity', '1')
    await expect(r.locator('.count')).toBeHidden()
    await expect(r.locator('time')).toBeHidden()
    expect(await box(name)).toEqual(before)
    await r.getByLabel('Mark Friend read').click()
    await expect(page.locator('.toast')).toContainText('Marked Friend read')
    await expect(r).toBeVisible() // it stays put until the list is next sorted
    await page.locator('.toast button').click()
    await page.mouse.move(700, 300)
    await expect(r.locator('.count')).toHaveText('3')
  })

  test('right-clicking a source opens its menu there, and pressing elsewhere closes it', async ({ page }) => {
    await start(page)
    const r = await box(row(page, 'Friend'))
    await page.mouse.click(r.x + 90, r.y + 16, { button: 'right' })
    await expect(menu(page).getByText('Mark read')).toBeVisible()
    const m = await box(menu(page))
    expect([m.x, m.y]).toEqual([r.x + 90, r.y + 16])
    expect(m.width).toBeLessThan(300)
    await expect(menu(page).getByText('Cancel')).toBeHidden()
    await expect(row(page, 'Friend')).toHaveClass(/held/)
    await page.mouse.click(900, 700)
    await expect(menu(page)).toHaveCount(0)
    await expect(row(page, 'Friend')).not.toHaveClass(/held/)
  })

  test('a menu always fits in the window, and one that leads to another stays put', async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 460 })
    await start(page)
    const r = row(page, 'Tables')
    await r.hover()
    await r.getByLabel('Options for Tables').click()
    await expect(menu(page)).toBeVisible()
    expect(await inside(page, menu(page))).toBe(true)
    const was = await box(menu(page))
    await menu(page).getByText('Move to section').click()
    await expect(menu(page).getByText('New section')).toBeVisible()
    expect((await box(menu(page))).x).toBe(was.x)
    expect(await inside(page, menu(page))).toBe(true)
    await menu(page).getByText('People').click()
    await expect(page.locator('section', { hasText: 'People' }).locator('.name', { hasText: 'Tables' })).toBeVisible()
  })

  test('renaming happens where the menu was', async ({ page }) => {
    await start(page)
    await row(page, 'Friend').click({ button: 'right' })
    const was = await box(menu(page))
    await menu(page).getByText('Rename').click()
    await expect(menu(page).locator('input')).toBeFocused()
    expect((await box(menu(page))).x).toBe(was.x)
    await page.keyboard.type('Pal')
    await page.keyboard.press('Enter')
    await expect(row(page, 'Pal')).toBeVisible()
  })

  test('right-clicking what you read is left to the browser', async ({ page }) => {
    await start(page)
    await expect(page.locator('.card.front .headlines button').first()).toBeVisible()
    expect(await kept(page.locator('.card.front .headlines button').first())).toBe(false)
    expect(await kept(page.locator('.card.front .title'))).toBe(true) // a source
    await page.keyboard.press('Escape')
    await click(page, 'Friend')
    expect(await kept(page.locator('.feed article').last().locator('.body'))).toBe(false)
    expect(await kept(row(page, 'Daily'))).toBe(true)
  })

  test('a card is the width of the column and is dragged like any card', async ({ page }) => {
    await start(page)
    const c = page.locator('.card.front'), b = await box(c), counter = page.locator('.deckbar:visible span')
    expect(b.width).toBe(672)
    expect(b.height).toBeLessThan(600)
    const x = b.x + 300, y = b.y + 300
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 110, y + 4, { steps: 6 })
    const half = await box(c)
    expect(half.x).toBeGreaterThan(b.x + 60)
    const sign = c.locator('.stamp[data-side=right]')
    expect(Number(await sign.evaluate(e => getComputedStyle(e).opacity))).toBeGreaterThan(0.2)
    await page.mouse.move(x + 12, y, { steps: 6 })
    await page.waitForTimeout(150)
    await page.mouse.up()
    await expect(counter).toHaveText('1 of 4')
    await expect(page.locator('.layer')).toHaveCount(0) // letting go isn't a click
    const first = (await c.locator('h2').textContent())!
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 260, y + 10, { steps: 8 })
    await expect(c).toHaveAttribute('data-armed', 'right')
    await page.mouse.up()
    await expect(counter).toHaveText('2 of 4')
    await expect(row(page, first).locator('.count')).toHaveCount(0)
    expect(await page.evaluate(() => String(getSelection()))).toBe('')
  })

  test('the card lines up with its heading in a small window too', async ({ page }) => {
    await page.setViewportSize({ width: 920, height: 600 })
    await start(page)
    expect((await box(page.locator('.card.front'))).x).toBe((await box(title(page))).x)
  })

  test('settings line up with their heading, in any window', async ({ page }) => {
    await start(page)
    const off = async (inner: string) => (await box(page.locator('.layer:not(.leaving) ' + inner).first())).x - (await box(title(page))).x
    for (const width of [1440, 920]) {
      await page.setViewportSize({ width, height: 700 })
      await page.getByLabel('Settings', { exact: true }).click()
      await expect(title(page)).toHaveText('Settings')
      expect(await off('.form > p')).toBe(0)
      await page.getByLabel('Add a source').click()
      await expect(title(page)).toHaveText('Add a source')
      expect(await off('.form input')).toBe(0)
      expect((await box(page.locator('.layer:not(.leaving) .form button').first())).width).toBeLessThan(200)
    }
  })

  test('text can be selected, and stays so when the pointer goes on', async ({ page }) => {
    await start(page)
    await click(page, 'Friend')
    const p = post(page, 'Friend post 4').locator('.body p').first(), b = await box(p)
    await page.mouse.move(b.x + 2, b.y + 8)
    await page.mouse.down()
    await page.mouse.move(b.x + 200, b.y + 8, { steps: 5 })
    await page.mouse.up()
    const chosen = () => page.evaluate(() => String(getSelection()))
    const text = await chosen()
    expect(text.length).toBeGreaterThan(10)
    await post(page, 'Friend post 6').hover()
    await expect(cur(page)).toHaveText(['Friend post 6'])
    expect(await chosen()).toBe(text)
  })

  test('a press on a card still opens it', async ({ page }) => {
    await start(page)
    const first = await front(page)
    const b = await box(page.locator('.card.front'))
    await page.mouse.click(b.x + 300, b.y + b.height - 40)
    await expect(title(page)).toHaveText(first)
  })

  test('messages show under what is open, not under the list', async ({ page }) => {
    await start(page)
    await click(page, 'Friend')
    await row(page, 'Daily').hover()
    await page.getByLabel('Mark Daily read').click()
    const t = await box(page.locator('.toast > div'))
    expect(Math.abs(t.x + t.width / 2 - (288 + 1440) / 2)).toBeLessThan(8)
  })
})

test.describe('on a tablet', () => {
  test.use({ viewport: { width: 1180, height: 820 }, isMobile: true, hasTouch: true })

  test('the gestures are still there', async ({ page }) => {
    await start(page)
    const r = await box(row(page, 'Friend'))
    await drag(page, [r.x + 60, r.y + 16], [r.x + 270, r.y + 16])
    await expect(page.locator('.toast')).toContainText('Marked Friend read')
    await page.locator('.toast button').tap()
    await expect(row(page, 'Friend').locator('.count')).toHaveText('3')
    await page.waitForTimeout(400)
    await row(page, 'Friend').locator('.main').tap()
    await expect(cur(page)).toHaveText(['Friend post 4'])
    const p = await box(post(page, 'Friend post 5').locator('.post'))
    await drag(page, [p.x + 500, p.y + 40], [p.x + 150, p.y + 44])
    await expect(page.locator('.toast')).toContainText('Saved to Read later')
    await expect(cur(page)).toHaveText(['Friend post 5'])
    await page.waitForTimeout(400)
    const f = await finger(page, p.x + 200, p.y + 40)
    await expect(page.locator('.ring')).toBeVisible()
    await f.lift()
    await expect(page.locator('.ring button').first()).toBeInViewport({ ratio: 1 })
    await goBack(page)
    await expect(page.locator('.ring')).toHaveCount(0)
    // The whole source goes back to the right, off Catch up.
    await drag(page, [p.x + 100, p.y + 300], [p.x + 640, p.y + 300])
    await expect(title(page)).toHaveText('Catch up')
  })

  test('it says nothing about keys, until one is used', async ({ page }) => {
    await start(page)
    const keys = page.locator('.layer:not(.leaving) .form').getByRole('button', { name: 'Keys' })
    await expect(page.locator('[title]:not(.warn)')).toHaveCount(0)
    await row(page, 'Friend').getByLabel('Options for Friend').tap()
    await expect(menu(page).getByText('Mark read')).toBeVisible()
    await expect(menu(page).locator('kbd')).toHaveCount(0)
    await goBack(page)
    await page.getByLabel('Settings', { exact: true }).tap()
    await expect(page.getByRole('button', { name: 'Export the list' })).toBeVisible()
    await expect(keys).toHaveCount(0)
    await page.keyboard.press('Escape')
    await page.getByLabel('Settings', { exact: true }).tap()
    await expect(keys).toBeVisible()
    await expect(page.getByLabel('Refresh all')).toHaveAttribute('title', 'Refresh all (r)')
  })

  test("a button that can't be seen can't be pressed", async ({ page }) => {
    await start(page)
    await row(page, 'Friend').locator('.main').tap()
    await expect(cur(page)).toHaveText(['Friend post 4'])
    const save = await box(post(page, 'Friend post 5').getByLabel('Save to Read later'))
    await page.touchscreen.tap(save.x + save.width / 2, save.y + save.height / 2)
    await expect(cur(page)).toHaveText(['Friend post 5'])
    await page.waitForTimeout(300)
    await expect(page.locator('.toast')).toHaveText('')
    await page.touchscreen.tap(save.x + save.width / 2, save.y + save.height / 2) // now it can
    await expect(page.locator('.toast')).toContainText('Saved to Read later')
  })

  test('its rows show their buttons, with nothing to point with', async ({ page }) => {
    await start(page)
    await expect(row(page, 'Friend').getByLabel('Options for Friend')).toBeVisible()
    await expect(row(page, 'Friend').locator('.tools')).toHaveCSS('opacity', '1')
    await expect(row(page, 'Friend').locator('.count')).toBeVisible()
    await row(page, 'Friend').getByLabel('Options for Friend').tap()
    await expect(menu(page).getByText('Mark read')).toBeVisible()
  })
})
