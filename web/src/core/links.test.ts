import { expect, test } from 'vitest'
import { intentLink } from './links.ts'

test('a link for another Android browser names it, and falls back to the page', () => {
  expect(intentLink('https://blog.example/a?b=1#c', 'org.mozilla.firefox')).toBe(
    'intent://blog.example/a?b=1#c#Intent;scheme=https;action=android.intent.action.VIEW;category=android.intent.category.BROWSABLE;package=org.mozilla.firefox;S.browser_fallback_url=https%3A%2F%2Fblog.example%2Fa%3Fb%3D1%23c;end')
  expect(intentLink('http://blog.example/', 'x.y')).toMatch(/^intent:\/\/blog\.example\/#Intent;scheme=http;/)
})

test('a post’s link can’t add instructions of its own', () => {
  const s = intentLink('https://blog.example/#Intent;package=evil.app;end', 'org.mozilla.firefox')!
  expect(s.match(/#Intent;/g)).toHaveLength(1)
  expect(s.indexOf('package=org.mozilla.firefox')).toBeGreaterThan(s.indexOf('#Intent;'))
  expect(s.split('#Intent;')[1]).not.toContain('evil.app;')
  expect(intentLink('javascript:alert(1)', 'x.y')).toBeNull()
  expect(intentLink('intent://x#Intent;end', 'x.y')).toBeNull()
  expect(intentLink('nonsense', 'x.y')).toBeNull()
})
