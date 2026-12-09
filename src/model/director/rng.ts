// A small seeded random number generator (mulberry32), so what the director chooses can be
// repeated in tests, and helpers to choose with it.

export type Rng = () => number

export function seeded(seed: number): Rng {
  let state = seed >>> 0
  return () => {
    state     = (state + 0x6d2b79f5) >>> 0
    let mixed = Math.imul(state ^ (state >>> 15), state | 1)
    mixed     ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61)
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}

/** A number from `low` up to `high`. */
export const between = (rng: Rng, low: number, high: number): number => low + (high - low) * rng()

/** One of the items, all equally likely. */
export const pick = <T>(rng: Rng, items: readonly T[]): T => items[Math.min(items.length - 1, Math.floor(rng() * items.length))]

export interface Weighted<T> {
  item  : T
  weight: number
}

/** One of the items, each as likely as its weight says (items of no weight never come); undefined when none has any. */
export function pickWeighted<T>(rng: Rng, items: readonly Weighted<T>[]): T | undefined {
  const total = items.reduce((sum, { weight }) => sum + Math.max(0, weight), 0)
  if (total <= 0) return undefined
  let left = rng() * total
  for (const { item, weight } of items) {
    left -= Math.max(0, weight)
    if (left < 0) return item
  }
  // Rounding left a sliver: the last item that has any weight.
  for (let i = items.length - 1; i >= 0; i -= 1) if (items[i].weight > 0) return items[i].item
  return undefined
}
