import { test } from '@playwright/test'
import { open, start } from './help.ts'
import * as fs from 'node:fs'
for (let k = 0; k < 8; k++) test('probe' + k, async ({ page }) => {
  test.setTimeout(20000)
  const src = fs.readFileSync(new URL('./embeds.spec.ts', import.meta.url), 'utf8')
  const talks = src.match(/const talks = `([\s\S]*?)`\n/)![1]
  await page.context().route(u => u.hostname !== 'localhost', r => r.request().resourceType() === 'image' ? r.abort() : r.fulfill({ contentType: 'text/html', body: '<body>playing' + talks }))
  await start(page, 'embeds'); await open(page, 'Embeds')
  const p = page.locator('.feed article', { hasText: 'Embeds post 3' })
  await p.getByRole('button', { name: 'Show more' }).tap()
  await p.locator('a.video').tap(); await page.waitForTimeout(300)
  await page.evaluate(() => { for (const t of ['pointerdown','pointerup','pointercancel','click','scroll']) addEventListener(t, e => console.log(t, Math.round(performance.now()), (e.target as any).className, (e as any).clientY), true)
    new MutationObserver(m => console.log('mut', Math.round(performance.now()), m.map(x => (x.target as any).className + ':' + x.attributeName).join())).observe(document.body, { subtree: true, attributeFilter: ['aria-expanded','class'] }) })
  page.on('console', m => console.log(m.text()))
  const y = () => p.getByRole('button', { name: /Show/ }).boundingBox()
  console.log(await y())
  await p.getByRole('button', { name: 'Show less' }).tap(); await page.waitForTimeout(500)
  console.log('END', await p.getByRole('button', { name: /Show/ }).textContent())
})
