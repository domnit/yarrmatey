// Takes the newest version of the app now, not at the next launch. If the
// server doesn't have it yet, it's put there first, which takes a few minutes.
// The old one stays until all of the new one is here.
import { errorText } from '../core/format.ts'
import { mention, showBar } from './parts.tsx'
import { live } from './nav.ts'
import { changed, engine, state } from './store.ts'

const shell = navigator.serviceWorker as ServiceWorkerContainer | undefined
let kept = !!shell?.controller
let behind = false // another window has taken a newer version than this one
shell?.addEventListener('controllerchange', () => { behind = kept; kept = true })

const LOOK = 2000
const AWAY = 60 // looks without an answer; it restarts on the way

export async function update() {
  if (state.updating) return
  state.updating = true
  changed()
  const from = live().at(-1)
  try {
    if (await newer()) return location.reload()
    const how = await deployed()
    if (how === 'none') mention('No new version')
    else if (how !== 'done') showBar({ text: errorText('update_' + how) })
    else if (from === live().at(-1)) {
      if (await newer()) return location.reload()
      mention('Updated')
    } else mention('A new version is ready', 'Open', () => void update()) // you've gone on to something else
  } catch {
    await engine.sync().catch(() => {}) // finds out what's wrong
    const { signedOut, offline } = state.status
    showBar({ text: errorText(signedOut ? 'signed_out' : offline ? 'offline' : 'update') })
  }
  state.updating = false
  changed()
}

/** Puts the newest version on the server, and says how it went. */
async function deployed(): Promise<string> {
  const known = ['none', 'done', 'checking', 'refused', 'failed']
  let how = await engine.deploy(true)
  if (how !== 'running' && !known.includes(how)) throw new Error(how)
  for (let away = 0; !known.includes(how); how = await engine.deploy(false)) {
    away = how === 'running' ? 0 : away + 1
    if (away > AWAY) throw new Error(how)
    await new Promise(ok => setTimeout(ok, LOOK))
  }
  return how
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
