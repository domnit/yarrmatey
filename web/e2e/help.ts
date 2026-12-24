import { expect, type Locator, type Page } from '@playwright/test'

export async function start(page: Page, profile = 'small', path = '/') {
  await page.request.get('/test/reset?profile=' + profile)
  await page.goto(path)
  if (profile !== 'empty') await expect(page.locator('li[data-feed]').first()).toBeVisible({ timeout: 15000 })
}

/** A real touch drag, so browser gesture rules apply. */
export async function drag(page: Page, from: [number, number], to: [number, number], opts: { lift?: boolean; ms?: number } = {}) {
  const cdp = await page.context().newCDPSession(page)
  const at = (x: number, y: number) => [{ x, y, id: 1 }]
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(...from) })
  const steps = 12
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(from[0] + ((to[0] - from[0]) * i) / steps, from[1] + ((to[1] - from[1]) * i) / steps) })
    await page.waitForTimeout((opts.ms ?? 240) / steps)
  }
  if (opts.lift !== false) await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}

export async function swipe(page: Page, on: Locator, way: 'left' | 'right') {
  const b = (await on.boundingBox())!
  const y = b.y + Math.min(b.height / 2, 200)
  await drag(page, way === 'right' ? [80, y] : [330, y], way === 'right' ? [330, y] : [80, y])
  await page.waitForTimeout(400) // Chrome ignores taps right after a flick
}

export const row = (page: Page, name: string) => page.locator('li[data-feed]', { has: page.locator('.name', { hasText: new RegExp(`^${name}$`) }) })
export const open = (page: Page, name: string) => row(page, name).locator('.main').tap()
export const undo = (page: Page) => page.locator('.toast button')
