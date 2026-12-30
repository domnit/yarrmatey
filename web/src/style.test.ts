// The look comes from the logo, and stays readable. See "How it looks" in AGENTS.md.
import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

const file = (f: string) => readFileSync(new URL('../' + f, import.meta.url), 'utf8')
const css = file('src/style.css').replace(/\/\*[\s\S]*?\*\//g, ''), icon = file('icon.svg')
const [light, dark] = [...css.matchAll(/:root \{([^}]*)\}/g)].map(m => Object.fromEntries([...m[1].matchAll(/--([\w-]+):\s*([^;]+);/g)].map(v => [v[1], v[2]])))
const themes = { light, dark: { ...light, ...dark } }
const rules = css.replace(/:root \{[^}]*\}/g, '')

/** Works a colour out as the browser would. */
function rgb(t: Record<string, string>, v: string): number[] {
  const name = v.match(/^var\(--([\w-]+)\)$/), mix = v.match(/^color-mix\(in srgb, (\S+) (\d+)%, (\S+)\)$/)
  if (name) return rgb(t, t[name[1]])
  if (mix) { const a = rgb(t, mix[1]), b = rgb(t, mix[3]), p = Number(mix[2]) / 100; return a.map((x, i) => x * p + b[i] * (1 - p)) }
  const hex = v.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/)![1]
  return (hex.length === 3 ? [...hex].map(c => c + c) : hex.match(/../g)!).map(c => parseInt(c, 16))
}
function contrast(t: Record<string, string>, a: string, b: string): number {
  const [hi, lo] = [a, b].map(n => rgb(t, `var(--${n})`).map(x => x / 255).map(x => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)))
    .map(([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b).sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

test('the colours are the logo’s', () => {
  for (const name of ['orange', 'patch', 'white']) expect(rgb(light, light[name]), name).toEqual(rgb(light, { orange: icon.match(/<rect [^>]*height="512" fill="(.*?)"/)![1], patch: icon.match(/stroke="(.*?)"/)![1], white: icon.match(/<g fill="(.*?)"/)![1] }[name]!))
  const page = file('index.html')
  expect(page).toContain(`content="#${rgb(themes.light, 'var(--bg)').map(x => x.toString(16)).join('')}" media="(prefers-color-scheme: light)"`)
  expect(page).toContain(`content="#${rgb(themes.dark, 'var(--bg)').map(x => x.toString(16)).join('')}" media="(prefers-color-scheme: dark)"`)
})

test('the logo in the list is drawn like the icon', () => {
  const list = file('src/ui/parts.tsx')
  for (const [, shape] of icon.replace(/<clipPath.*/, '').matchAll(/ (d="[^"]+"|transform="[^"]+"|stroke-width="[^"]+"|r="[^"]+")/g)) expect(list).toContain(shape)
})

test.each(Object.entries(themes))('words and shapes show in the %s', (_, t) => {
  const words = { ink: ['bg', 'side', 'here', 'press', 'card', 'under', 'choice'], quiet: ['bg', 'side', 'here', 'press', 'card', 'under'], accent: ['bg', 'side', 'here', 'press', 'card'], link: ['bg', 'press', 'card', 'here'], danger: ['bg', 'card', 'press'], 'on-bar': ['bar'], 'bar-accent': ['bar'] }
  for (const [ink, on] of Object.entries(words)) for (const bg of on) expect(contrast(t, ink, bg), `${ink} on ${bg}`).toBeGreaterThanOrEqual(4.5)
  for (const bg of ['bg', 'card']) expect(contrast(t, 'orange', bg), `orange on ${bg}`).toBeGreaterThanOrEqual(3)
})

test('what you’re about to do is ink, and only the logo and the dot on Settings are filled with orange', () => {
  const filled = (v: string) => [...rules.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(m => m[2].includes(`background: var(--${v});`))
  expect(filled('orange').map(m => m[1].trim())).toEqual(['.logo', '.due::after'])
  const ink = filled('bar')
  for (const on of ['.primary', '.hint', '.stamp', '.choices', '.ring']) expect(ink.some(m => m[1].includes(on)), on).toBe(true)
  for (const [, on, how] of ink) expect(how, on.trim()).toContain(' color: var(--on-bar)')
})

test('links are blue', () => {
  expect(rules).toMatch(/^a \{ color: var\(--link\); \}$/m)
  for (const t of Object.values(themes)) { const [r, g, b] = rgb(t, 'var(--link)'); expect(b).toBeGreaterThan(Math.max(r, g)) }
})

test('everything uses the same few colours, corners and sizes', () => {
  expect(rules.match(/#[0-9a-f]{3,8}\b|rgba?\([^)]*\)/g)).toBeNull()
  for (const [, v] of rules.matchAll(/border-radius: ([^;}]+)/g)) expect(v).toMatch(/^(50%|var\(--(tile|corner|sheet)\)( var\(--sheet\) 0 0)?)$/)
  for (const [, v] of rules.matchAll(/font-size: ([^;}]+)/g)) expect(v).toMatch(/^(1rem|[\d.]+em|var\(--\w+\))( !important)?$/)
})
