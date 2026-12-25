// Takes the server's newest version of the app now, not at the next launch.
// The old one stays until all of the new one is here.
import { errorText } from '../core/format.ts'
import { mention, showBar } from './parts.tsx'
import { changed, engine, state } from './store.ts'

const shell = navigator.serviceWorker as ServiceWorkerContainer | undefined
let kept = !!shell?.controller
let behind = false // another window has taken a newer version than this one
shell?.addEventListener('controllerchange', () => { behind = kept; kept = true })

export async function update() {
  if (state.updating) return
  state.updating = true
  changed()
  try {
    if (await newer()) return location.reload()
    mention('No new version')
  } catch {
    await engine.sync().catch(() => {}) // finds out what's wrong
    const { signedOut, offline } = state.status
    showBar({ text: errorText(signedOut ? 'signed_out' : offline ? 'offline' : 'update') })
  }
  state.updating = false
  changed()
}

/** Whether loading the page again would show a newer version. */
async function newer(): Promise<boolean> {
  if (!shell) return true
  const app = await shell.register('/sw.js', { updateViaCache: 'none' })
  const failed = await app.update().then(() => null, (e: Error) => e)
  const next = app.installing ?? app.waiting
  if (next) {
    next.postMessage('now')
    await inUse(next)
  } else if (failed && !behind) throw failed
  return !!next || behind
}

const inUse = (w: ServiceWorker) => new Promise<void>((ok, no) => {
  const look = () => {
    if (w.state === 'activated') ok()
    if (w.state === 'redundant') no(new Error('not installed'))
  }
  w.addEventListener('statechange', look)
  look()
})
