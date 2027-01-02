// Things that happen at once, in a hurry or in an odd order must still do what
// was asked, to what it was asked of.
import { expect, test, type Page } from '@playwright/test'
import { card, finish, goBack, goTo, isSaved, open, place, row, start, swipe, toEnd, undo, unfold, unshuffled } from './help.ts'

const toast = (page: Page) => page.locator('.toast > div:not(.leaving)')
const counter = (page: Page) => page.locator('.deckbar:visible span')
const title = (page: Page) => card(page).locator('h2')
const again = (page: Page) => page.locator('.deckbar:visible button')

/** Leaving the app and coming back sorts the lists afresh and syncs. */
async function away(page: Page) {
  await page.evaluate(() => {
    for (const v of ['hidden', 'visible']) {
      Object.defineProperty(document, 'visibilityState', { value: v, configurable: true })
      document.dispatchEvent(new Event('visibilitychange'))
    }
  })
  await page.waitForTimeout(400)
}

/** A finger that goes to each place in one step, as fast ones do. */
async function flick(page: Page, ...at: [number, number][]) {
  const cdp = await page.context().newCDPSession(page)
  for (const [i, [x, y]] of at.entries()) await cdp.send('Input.dispatchTouchEvent', { type: i ? 'touchMove' : 'touchStart', touchPoints: [{ x, y, id: 1 }] })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}

test('a nudge does nothing, whatever the swipe before it did', async ({ page }) => {
  await start(page)
  await open(page, 'Friend')
  const post = (n: number) => page.locator('.feed article', { hasText: `Friend post ${n}` })
  await swipe(page, post(4), 'left')
  await expect(isSaved(post(4))).toHaveCount(1)
  const { y } = await place(post(5).locator('h3'))
  await flick(page, [300, y], [286, y])
  await page.waitForTimeout(400)
  await expect(isSaved(post(5))).toHaveCount(0)
  await expect(isSaved(post(4))).toHaveCount(1)
})

test('a flick too quick for more than one step still counts', async ({ page }) => {
  await start(page)
  const { y } = await place(row(page, 'Friend'))
  await flick(page, [120, y], [260, y])
  await expect(row(page, 'Friend').locator('.count')).toHaveCount(0)
})

test('Undo brings a source back even after the list has folded it away', async ({ page }) => {
  await start(page)
  await swipe(page, row(page, 'Hostile'), 'right')
  await expect(row(page, 'Hostile').locator('.count')).toHaveCount(0)
  await away(page)
  await expect(row(page, 'Hostile')).toHaveCount(0)
  await undo(page).tap()
  await expect(row(page, 'Hostile').locator('.count')).toHaveText('2')
})

test('new posts elsewhere never swap the card you are looking at', async ({ page }) => {
  await start(page)
  await unfold(page)
  await goTo(page, 'Catch up')
  await expect(counter(page)).toHaveText('1 of 4')
  const first = await title(page).textContent()
  const weekly = await row(page, 'Weekly').getAttribute('data-feed')
  await page.request.get(`/test/post?feed=${weekly}&title=Late+news`)
  await page.evaluate(() => fetch('/api/refresh', { method: 'POST', headers: { 'X-Reader': '1', 'X-App-Version': '1' }, body: '{"mode":"manual"}' }).then(r => r.text()))
  await away(page)
  await expect(counter(page)).toHaveText('1 of 5')
  expect(await title(page).textContent()).toBe(first)
})

test('a sync while reading from the first card changes nothing about the deck', async ({ page }) => {
  await unshuffled(page)
  await start(page)
  const daily = await row(page, 'Daily').getAttribute('data-feed')
  await page.request.get(`/test/post?feed=${daily}&title=Late+news`)
  await page.getByLabel('Refresh all').tap()
  await expect(row(page, 'Daily').locator('.count')).toHaveText('61')
  await goTo(page, 'Catch up')
  await expect(title(page)).toHaveText('Daily') // a long one
  const first = await title(page).textContent()
  const second = await page.locator('.layer .card.next h2').textContent()
  const read = async () => {
    await card(page).locator('.title').tap()
    await expect(page.locator('.feed article').first()).toBeVisible()
    await page.waitForTimeout(300)
  }
  await read()
  await away(page)
  await goBack(page)
  await expect(counter(page)).toHaveText('2 of 4')
  expect(await title(page).textContent()).toBe(second)
  await again(page).tap()
  await expect(counter(page)).toHaveText('1 of 4')
  expect(await title(page).textContent()).toBe(first)
  await read()
  await toEnd(page)
  await away(page)
  await finish(page)
  await expect(counter(page)).toHaveText('2 of 4')
  expect(await title(page).textContent()).toBe(second)
  await again(page).tap()
  await expect(counter(page)).toHaveText('1 of 4')
  expect(await title(page).textContent()).toBe(first)
  await expect(card(page)).toContainText(/\d+ unread/)
})

test('Undo in Catch up takes back what was done last, though it was done from the menu', async ({ page }) => {
  const choose = async (label: string) => {
    await title(page).click({ button: 'right' })
    await page.locator('.layer:not(.leaving) .sheet').getByText(label, { exact: true }).tap()
    await expect(page.locator('.sheet')).toHaveCount(0)
  }
  await unshuffled(page)
  await start(page)
  await goTo(page, 'Catch up')
  const first = (await title(page).textContent())!
  await swipe(page, card(page), 'right')
  const second = (await title(page).textContent())!
  await choose('Mark read')
  await expect(counter(page)).toHaveText('3 of 4') // decided, as by a swipe
  await again(page).tap()
  await expect(title(page)).toHaveText(second)
  await expect(card(page)).toContainText(/\d+ unread/)
  await choose('Unsubscribe')
  await again(page).tap()
  await expect(toast(page)).toHaveCount(0)
  await expect(counter(page)).toHaveText('2 of 4')
  await page.waitForTimeout(300)
  await expect(row(page, second).locator('.count')).toHaveCount(1)
  await expect(row(page, first).locator('.count')).toHaveCount(0) // still read
})

test('an Undo for something earlier goes away once a card is decided', async ({ page }) => {
  await start(page)
  await swipe(page, row(page, 'Friend'), 'right')
  await expect(toast(page)).toContainText('Undo')
  await goTo(page, 'Catch up')
  await swipe(page, card(page), 'left')
  await expect(counter(page)).toHaveText('2 of 3')
  await expect(toast(page)).toHaveCount(0)
})

test('closing twice in a hurry closes one thing', async ({ page }) => {
  await start(page)
  await open(page, 'Friend')
  await page.waitForTimeout(300)
  await page.locator('.layer').getByLabel('Source options').tap()
  await page.locator('.sheet').getByText('Move to section').tap()
  const cancel = page.locator('.sheet').getByText('Cancel')
  await expect(cancel).toBeVisible()
  await cancel.evaluate((b: HTMLElement) => { b.click(); b.click() })
  await page.waitForTimeout(500)
  await expect(page.locator('.sheet')).toHaveCount(0)
  await expect(page.locator('.layer .feed')).toHaveCount(1)
})

test('the message that shows is the one its button acts on', async ({ page }) => {
  await start(page)
  await swipe(page, row(page, 'Friend'), 'right')
  await swipe(page, row(page, 'Hostile'), 'right')
  await expect(toast(page)).toContainText('Hostile')
  await undo(page).tap()
  await expect(row(page, 'Hostile').locator('.count')).toHaveText('2')
  await expect(row(page, 'Friend').locator('.count')).toHaveCount(0)
})
