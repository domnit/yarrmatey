import { expect, test, type Page } from '@playwright/test'
import { card, desk, finger, focus, goBack, goTo, menu, open, row, seen, start, swipe, title, undo } from './help.ts'

const names = (page: Page) => card(page).locator('.ask .name')
const ask = (page: Page, name: string) => page.locator('.card.front .ask', { hasText: name })
const reply = (page: Page, name: string, what: 'Keep' | 'Unsubscribe' | 'Undo') => ask(page, name).getByRole('button', { name: what })
const counter = (page: Page) => page.locator('.deckbar span')
const keepIt = (page: Page, name: string) => row(page, name).locator('.keep')
/** Goes through the sources with something new, to the card after them. */
async function toCard(page: Page) {
  await goTo(page, 'Catch up')
  while (!await card(page).locator('.ask').count()) { await page.getByRole('button', { name: 'Skip' }).tap(); await page.waitForTimeout(250) }
}

test('a source can be tried for some days', async ({ page }) => {
  await start(page, 'empty')
  await page.getByRole('button', { name: 'Add a source' }).last().tap()
  await page.getByLabel('Feed or site address').fill('new.example')
  await page.getByRole('button', { name: 'Find feed' }).tap()
  await expect(page.getByRole('button', { name: 'Subscribe', exact: true })).toBeVisible()
  await page.getByLabel('Try it for').tap()
  await expect(page.getByRole('button', { name: 'Try for 30 days' })).toBeVisible()
  await page.getByLabel('Days').fill('')
  await expect(page.getByRole('button', { name: 'Subscribe', exact: true })).toBeDisabled()
  await page.getByLabel('Days').fill('7')
  await page.getByRole('button', { name: 'Try for 7 days' }).tap()
  await expect(page.locator('.toast')).toContainText(/^Trying New Source until \w+ \d+$/)
  await expect(row(page, 'New Source')).toBeVisible()
  await expect(page.locator('.keep')).toHaveCount(0)
  await row(page, 'New Source').getByLabel('Options for New Source').tap()
  await menu(page).getByText('Settings').tap()
  await expect(page.getByLabel('Trial ends')).toHaveValue(/^\d{4}-\d\d-\d\d$/)
})

test('the list asks about each that is over, and keeps it in sight', async ({ page }) => {
  await start(page, 'trials')
  for (const name of ['Some Blog', 'Another Site', 'Third One']) await expect(keepIt(page, name)).toHaveText('Keep?')
  await expect(row(page, 'Just Begun').locator('time')).toBeVisible()
  await expect(row(page, 'Quiet')).toHaveCount(0) // folded away
  await row(page, 'Third One').getByLabel('Options for Third One').tap()
  await menu(page).getByText('Keep', { exact: true }).tap()
  await expect(keepIt(page, 'Third One')).toHaveCount(0)
  await undo(page).tap()
  await expect(keepIt(page, 'Third One')).toHaveCount(1)
})

test('Catch up ends with one card for them all, and each is answered at once', async ({ page }) => {
  await start(page, 'trials')
  const inList = await page.locator('li[data-feed]', { has: page.locator('.keep') }).locator('.name').allTextContents()
  await goTo(page, 'Catch up')
  await expect(counter(page)).toHaveText('1 of 4') // three with something new, and the card
  await goBack(page)
  await toCard(page)
  await expect(counter(page)).toHaveText('4 of 4')
  await expect(card(page).locator('h2')).toHaveText('Keep these?')
  await expect(names(page)).toHaveText(inList)
  await expect(ask(page, 'Third One').locator('small')).toHaveText('5 posts · opened 2 times')
  await expect(ask(page, 'Some Blog').locator('small')).toHaveText('5 posts · never opened')

  const at = () => card(page).locator('.ask').evaluateAll(all => all.map(e => Math.round(e.getBoundingClientRect().y)))
  const before = await at()
  await reply(page, 'Another Site', 'Unsubscribe').tap()
  await expect(ask(page, 'Another Site')).toContainText('Unsubscribed')
  await reply(page, 'Third One', 'Keep').tap()
  await expect(ask(page, 'Third One')).toContainText('Kept')
  expect(await at()).toEqual(before)

  // Undo beside one, and then the one above for what's left.
  await reply(page, 'Another Site', 'Undo').tap()
  await expect(reply(page, 'Another Site', 'Keep')).toBeVisible()
  await expect(ask(page, 'Third One')).toContainText('Kept')
  await page.locator('.deckbar button').tap()
  await expect(reply(page, 'Third One', 'Keep')).toBeVisible()
  await expect(counter(page)).toHaveText('4 of 4')

  for (const name of ['Some Blog', 'Third One']) await reply(page, name, 'Keep').tap()
  await reply(page, 'Another Site', 'Unsubscribe').tap()
  await expect(page.locator('.choices button')).toHaveText(['Done'])
  await swipe(page, card(page), 'right')
  await expect(page.locator('.smile')).toBeVisible()
  await goBack(page)
  await expect(row(page, 'Another Site')).toHaveCount(0)
  await expect(page.locator('.keep')).toHaveCount(0)

  await page.waitForTimeout(1700) // sent a moment later
  await page.evaluate(() => indexedDB.deleteDatabase('reader'))
  await page.reload()
  await expect(row(page, 'Friend')).toBeVisible()
  await expect(row(page, 'Another Site')).toHaveCount(0)
  await expect(page.locator('.keep')).toHaveCount(0)
})

test('right puts the card off until tomorrow, left skips it for now, and neither answers', async ({ page }) => {
  await page.clock.install({ time: Date.now() })
  await start(page, 'trials')
  await toCard(page)
  const b = (await card(page).boundingBox())!, f = await finger(page, b.x + 100, b.y + 300)
  await f.to(b.x + 300, b.y + 300)
  await expect(card(page).locator('.stamp[data-side=right]')).toHaveText('Tomorrow')
  expect(await seen(card(page).locator('.stamp[data-side=right]'))).toBe(1)
  await f.to(b.x + 100, b.y + 300)
  await f.lift()
  await page.waitForTimeout(300)

  await swipe(page, card(page), 'left')
  await expect(page.locator('.smile')).toBeVisible()
  await goBack(page)
  await toCard(page)
  await swipe(page, card(page), 'right')
  await expect(page.locator('.smile')).toBeVisible()
  await page.locator('.deckbar button').tap() // Undo brings it back
  await expect(names(page)).toHaveCount(3)
  await page.waitForTimeout(300)
  await swipe(page, card(page), 'right')
  await expect(page.locator('.smile')).toBeVisible()
  await goBack(page)
  await expect(page.locator('.keep')).toHaveCount(3)

  await goTo(page, 'Catch up')
  await expect(counter(page)).toHaveText('1 of 3')
  await goBack(page)
  await page.clock.fastForward(24 * 3600 * 1000)
  await goTo(page, 'Catch up')
  for (let n = 0; n < 3; n++) { await page.getByRole('button', { name: 'Skip' }).tap(); await page.waitForTimeout(250) }
  await goBack(page)
  await toCard(page)
  await expect(names(page)).toHaveCount(3)
})

test('the source asks under its last post, and what it shows stays put', async ({ page }) => {
  await start(page, 'trials')
  await open(page, 'Some Blog')
  const box = page.locator('.feed .ask')
  await expect(box.locator('strong')).toHaveText('Keep Some Blog?')
  await expect(box).toBeInViewport()
  const top = () => page.locator('.feed').evaluate(e => [e.scrollTop, e.scrollHeight])
  await page.waitForTimeout(300)
  const was = await top()
  await box.getByRole('button', { name: 'Unsubscribe' }).tap()
  await expect(box).toContainText('Unsubscribed')
  await box.getByRole('button', { name: 'Undo' }).tap()
  await box.getByRole('button', { name: 'Keep' }).tap()
  await expect(box).toContainText('Kept')
  expect(await top()).toEqual(was)
  await goBack(page)
  await expect(keepIt(page, 'Some Blog')).toHaveCount(0)
})

test('a trial that is over can go on for longer', async ({ page }) => {
  await start(page, 'trials')
  await row(page, 'Some Blog').getByLabel('Options for Some Blog').tap()
  await menu(page).getByText('Settings').tap()
  await page.getByLabel('Trial ended').fill('2099-01-24')
  await expect(page.getByLabel('Trial ends')).toHaveValue('2099-01-24')
  await goBack(page)
  await expect(keepIt(page, 'Some Blog')).toHaveCount(0)
  await toCard(page)
  await expect(names(page)).toHaveCount(2)
})

test.describe('with keys', () => {
  test.use(desk)
  test('the card is answered, taken back and put off', async ({ page }) => {
    await start(page, 'trials')
    await expect(title(page)).toHaveText('Catch up')
    await page.locator('.card.front .title').focus()
    for (let n = 0; n < 3; n++) { await page.keyboard.press('ArrowLeft'); await page.waitForTimeout(250) }
    await expect(card(page).locator('h2')).toHaveText('Keep these?')
    const first = (await names(page).first().textContent())!
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await expect.poll(() => focus(page)).toBe(`Keep ${first}`)
    await page.keyboard.press('Enter')
    await expect(ask(page, first)).toContainText('Kept')
    await expect.poll(() => focus(page)).toBe(`Undo for ${first}`)
    await page.keyboard.press('Control+z')
    await expect(reply(page, first, 'Keep')).toBeVisible()
    await page.keyboard.press('ArrowRight')
    await expect(page.locator('.smile')).toBeVisible()
    await page.keyboard.press('Control+z')
    await expect(names(page)).toHaveCount(3)
  })
})
