// A wide window: the source list stays, and everything else opens beside it.
import { expect, test, type Page } from '@playwright/test'
import { row, start } from './help.ts'

test.use({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 })

const list = (page: Page) => page.locator('#sources')
/** What the pane beside the list shows. */
const title = (page: Page) => page.locator('.pane:not([inert]) .bar h1').last()
const click = (page: Page, name: string) => row(page, name).locator('.main').click()
const front = async (page: Page) => (await page.locator('.card.front h2').textContent())!
const box = async (l: ReturnType<Page['locator']>) => (await l.boundingBox())!

test.describe('side by side', () => {
  test('opens with the list and Catch up, and no tabs', async ({ page }) => {
    await start(page)
    await expect(page.locator('.tabbar')).toBeHidden()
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
    await page.goBack()
    await expect(page.locator('.layer')).toHaveCount(0)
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
    await expect(page.locator('.layer')).toHaveCount(0)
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

  test('opened from a card, a source goes back to it', async ({ page }) => {
    await start(page)
    const first = await front(page)
    await page.locator('.card.front .title').click()
    await expect(title(page)).toHaveText(first)
    await expect(page.locator('li.at .name')).toHaveText([first])
    await page.locator('.layer').getByLabel('Back').click()
    await expect(title(page)).toHaveText('Catch up')
    await expect(page.locator('.deckbar:visible span')).toHaveText('1 of 4')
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
    await expect(page.locator('.tabbar')).toBeVisible()
    await expect(row(page, 'Friend')).toBeVisible()
    await page.setViewportSize({ width: 1440, height: 900 })
    await expect(title(page)).toHaveText('Catch up')
  })
})
