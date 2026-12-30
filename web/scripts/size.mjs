// Fails when the JavaScript needed to launch passes 120 KB compressed.
import { readdirSync, readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'

const dir = new URL('../../internal/webapp/dist/assets/', import.meta.url)
const js = readdirSync(dir).filter(f => f.endsWith('.js'))
const total = js.reduce((n, f) => n + gzipSync(readFileSync(new URL(f, dir)), { level: 9 }).length, 0)
console.log(`${(total / 1024).toFixed(1)} KB of JavaScript, limit 120 KB`)
if (!js.length || total > 120 * 1024) process.exit(1)
