// Owns the phone's copy of the data, off the main thread.
import { Engine } from './core/engine.ts'
import type { Delta } from './core/types.ts'

const engine = new Engine({
  fetch: (u, i) => fetch(u, i),
  now: () => Date.now(),
  emit: (delta: Delta) => postMessage({ delta }),
})
const ready = engine.open()

onmessage = async (e: MessageEvent<{ n: number; method: keyof Engine; args: unknown[] }>) => {
  const { n, method, args } = e.data
  try {
    await ready
    const value = await (engine[method] as (...a: unknown[]) => unknown)(...args)
    postMessage({ n, value })
  } catch {
    postMessage({ n, failed: true })
  }
}
