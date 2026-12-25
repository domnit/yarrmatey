import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { defineConfig, type Plugin } from 'vite'

// Files in public/ that the service worker stores too.
const extra = ['manifest.webmanifest', 'icon-192.png']

// Writes the list of files the service worker stores, and a version that
// changes whenever any of them does.
function appShell(): Plugin {
  return {
    name: 'app-shell',
    enforce: 'post',
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        const files = Object.keys(bundle).filter(f => f !== 'sw.js' && !f.endsWith('.map')).sort()
        const hash = createHash('sha256')
        for (const f of files) {
          const b = bundle[f]
          hash.update(f).update(b.type === 'chunk' ? b.code : b.source)
        }
        for (const f of extra) hash.update(readFileSync('public/' + f))
        const sw = bundle['sw.js']
        if (sw?.type !== 'chunk') throw new Error('no service worker')
        if (sw.imports?.length) throw new Error('the service worker shares code with the app, so it couldn’t start')
        const list = ['/', ...[...files.filter(f => f !== 'index.html'), ...extra].map(f => '/' + f)]
        sw.code = `self.__SHELL={version:${JSON.stringify(hash.digest('hex').slice(0, 12))},files:${JSON.stringify(list)}};` + sw.code
      },
    },
  }
}

export default defineConfig({
  plugins: [appShell()],
  build: {
    outDir: '../internal/webapp/dist',
    emptyOutDir: true,
    modulePreload: { polyfill: false },
    target: 'chrome120',
    assetsInlineLimit: 0,
    rollupOptions: {
      input: { main: 'index.html', sw: 'src/sw.ts' },
      output: { entryFileNames: c => (c.name === 'sw' ? 'sw.js' : 'assets/[name]-[hash].js') },
    },
  },
  worker: { format: 'es', rollupOptions: { output: { entryFileNames: 'assets/[name]-[hash].js' } } },
  test: { include: ['src/**/*.test.ts'] },
} as Parameters<typeof defineConfig>[0])
