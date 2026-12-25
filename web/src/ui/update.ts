// Takes the newest version of the app now, not at the next launch. If the
// server doesn't have it yet, it's put there first, which takes a few minutes.
// The old one stays until all of the new one is here.
import { errorText } from '../core/format.ts'
import type { Progress } from '../core/types.ts'
import { mention, showBar } from './parts.tsx'
import { live } from './nav.ts'
import { changed, engine, state } from './store.ts'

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

const LOOK = 2000
const AWAY = 60 // looks without an answer; it restarts on the way
const ENDS = ['none', 'done', 'checking', 'refused', 'failed']

export async function update() {
  if (state.updating) return
  state.updating = true
  state.update = null
  changed()
  const from = live().at(-1)
  try {
    if (await newer()) return location.reload()
    const how = await deployed(true)
    if (how === 'none') mention('No new version')
    else if (how !== 'done') showBar({ text: errorText('update_' + how) })
    else if (from === live().at(-1)) {
      if (await newer()) return location.reload()
      mention('Updated')
      void engine.refresh('open') // finds out what's newer than this one
    } else {
      void engine.refresh('open')
      mention('A new version is ready', 'Open', () => void update()) // you've gone on to something else
    }
  } catch {
    await engine.sync().catch(() => {}) // finds out what's wrong
    const { signedOut, offline } = state.status
    showBar({ text: errorText(signedOut ? 'signed_out' : offline ? 'offline' : 'update') })
  }
  over()
}

/** Finds out how the server's last update went, and stays with one that's still
 *  going: it may have been started before the app was closed, or elsewhere. */
export async function follow() {
  if (state.updating) return
  const now = await engine.deploy(false).catch(() => null)
  if (!now || !heard(now) || now.state !== 'running' || state.updating) return
  state.updating = true
  changed()
  if (await deployed(false).catch(() => '') === 'done') await engine.refresh('open').catch(() => {})
  over()
}

function over() {
  state.updating = false
  if (state.update?.state === 'running') state.update = null // nobody knows
  changed()
}

/** Keeps what the server says about an update, if it says anything. */
function heard(p: Progress): boolean {
  if (p.state !== 'running' && !ENDS.includes(p.state)) return false
  state.update = p
  changed()
  return true
}

/** Waits for the server to have the newest version, and says how it went. */
async function deployed(start: boolean): Promise<string> {
  let now = await engine.deploy(start)
  if (!heard(now)) throw new Error(now.state)
  for (let away = 0; !ENDS.includes(now.state); now = await engine.deploy(false)) {
    away = heard(now) ? 0 : away + 1
    if (away > AWAY) throw new Error(now.state)
    await new Promise(ok => setTimeout(ok, LOOK))
  }
  heard(now)
  return now.state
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
