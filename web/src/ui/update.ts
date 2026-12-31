// Takes the newest version of the app that's on the server, when asked or while
// nobody is looking. The old one stays until all of the new one is here.
import { errorText } from '../core/format.ts'
import { sound } from './audio.ts'
import { catching } from './CatchUp.tsx'
import { depth } from './nav.ts'
import { mention, offering, showBar } from './parts.tsx'
import { changed, engine, state } from './store.ts'
import { film } from './video.ts'

const shell = navigator.serviceWorker as ServiceWorkerContainer | undefined
let kept = !!shell?.controller
let behind = false // another window has taken a newer version than this one
let app: ServiceWorkerRegistration | undefined
shell?.addEventListener('controllerchange', () => { behind = kept; kept = true; noted() })

function noted() {
  const fresh = behind || !!app?.waiting
  if (fresh !== state.fresh) { state.fresh = fresh; changed() }
}

/** Gets a newer version of the app onto this device, to wait there. */
export async function look() {
  if (!shell) return
  const known = app
  app = await shell.register('/sw.js', { updateViaCache: 'none' })
  if (!known) {
    const watch = () => app!.installing?.addEventListener('statechange', noted)
    app.addEventListener('updatefound', watch)
    watch()
  } else await app.update()
  noted()
}

/** Goes to a newer version, if there is one. Unless `quietly`, it says so if not. */
export async function update(quietly = false) {
  if (state.updating) return
  state.updating = true
  changed()
  try {
    if (await newer()) return location.reload()
    if (!quietly) mention('No new version')
  } catch {
    if (!quietly) {
      await engine.sync().catch(() => {}) // finds out what's wrong
      const { signedOut, offline } = state.status
      showBar({ text: errorText(signedOut ? 'signed_out' : offline ? 'offline' : 'update') })
    }
  }
  state.updating = false
  changed()
}

/** Whether nobody would miss anything if the app started over: nothing is open,
 *  playing, scrolled, half decided or waiting for an Undo. */
const idle = () => !depth() && !sound.item && !film.item && !catching() && !offering() && ![...document.querySelectorAll('#app *')].some(e => e.scrollTop > 0)

let next: ReturnType<typeof setTimeout> | undefined

/** Goes to a newer version while nobody is looking, once nothing would be lost. */
export function whileAway(wait = 1000) {
  clearTimeout(next)
  next = setTimeout(() => {
    if (document.visibilityState !== 'hidden') return
    if (state.fresh && idle()) void update(true)
    whileAway(30000)
  }, wait)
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
