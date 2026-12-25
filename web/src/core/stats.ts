/** Adds times up by the hour of the day, where this device is. */
export function hours(times: [number, number][]): number[] {
  const n = Array<number>(24).fill(0)
  for (const [at, count] of times) n[new Date(at * 1000).getHours()] += count
  return n
}
