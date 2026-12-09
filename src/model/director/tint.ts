// The colour of the screensaver's background: the theme's own background tinted by a hue that
// drifts with the beat count and brightens with each kick. The lightness stays close to the theme's,
// so the text keeps its contrast. Pure colour arithmetic.

import { parseHex, toHex } from '../palette'

/** Degrees of hue per beat: a full turn in about 2 minutes at 128 BPM. */
const DEGREES_PER_BEAT = 360 / 256
/** How far a kick moves the lightness, and the tint the background always has. */
const KICK_LIGHTNESS   = 0.075
const BASE_LIGHTNESS   = 0.025
const SATURATION       = 0.6

function toHsl([red, green, blue]: number[]): [number, number, number] {
  const r     = red / 255
  const g     = green / 255
  const b     = blue / 255
  const high  = Math.max(r, g, b)
  const low   = Math.min(r, g, b)
  const light = (high + low) / 2
  if (high === low) return [0, 0, light]
  const span = high - low
  const sat  = light > 0.5 ? span / (2 - high - low) : span / (high + low)
  const hue  = high === r ? (g - b) / span + (g < b ? 6 : 0) : high === g ? (b - r) / span + 2 : (r - g) / span + 4
  return [hue * 60, sat, light]
}

function fromHsl(hue: number, sat: number, light: number): number[] {
  const chroma    = (1 - Math.abs(2 * light - 1)) * sat
  const part      = (((hue % 360) + 360) % 360) / 60
  const second    = chroma * (1 - Math.abs((part % 2) - 1))
  const [r, g, b] = part < 1 ? [chroma, second, 0] : part < 2 ? [second, chroma, 0] : part < 3 ? [0, chroma, second] : part < 4 ? [0, second, chroma] : part < 5 ? [second, 0, chroma] : [chroma, 0, second]
  const match     = light - chroma / 2
  return [(r + match) * 255, (g + match) * 255, (b + match) * 255]
}

/** The hue (degrees) at a beat count, from a starting hue. */
export const hueAt = (beat: number, start: number): number => (start + beat * DEGREES_PER_BEAT) % 360

/** The background `base` tinted toward `hue`, lighter (darker on a light background) by `kick` (0 to 1). */
export function showBackground(base: string, hue: number, kick: number): string {
  const [, , light] = toHsl(parseHex(base))
  const lift        = BASE_LIGHTNESS + KICK_LIGHTNESS * Math.min(1, Math.max(0, kick))
  const lightness   = light > 0.5 ? light - lift : light + lift
  return toHex(fromHsl(hue, SATURATION, Math.min(1, Math.max(0, lightness))))
}
