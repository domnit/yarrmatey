import { expect, test } from '@playwright/test'
import { goBack, open, start, title, unfold } from './help.ts'

test('stats open from Settings, lead to sources, and are there offline', async ({ page, context }) => {
  await start(page)
  await unfold(page)
  for (const name of ['Weekly', 'Friend', 'Friend']) { await open(page, name); await page.waitForTimeout(260); await goBack(page) }
  await page.waitForTimeout(1700) // it's sent a moment later
  const stats = async () => {
    await page.getByLabel('Settings', { exact: true }).tap()
    await page.getByRole('button', { name: 'Stats' }).tap()
    await expect(title(page)).toHaveText('Stats')
  }
  await stats()
  const most = page.locator('section', { hasText: 'Opened most' }).locator('li')
  await expect(most).toHaveText([/Friend.*2/, /Weekly.*1/])
  await expect(page.getByRole('img', { name: /Most often around/ })).toBeVisible()
  await most.first().getByRole('button').tap()
  await expect(title(page)).toHaveText('Friend')
  await goBack(page)
  await expect(title(page)).toHaveText('Stats')
  await goBack(page)
  await goBack(page)
  await context.setOffline(true)
  await stats()
  await expect(most).toHaveCount(2)
})
