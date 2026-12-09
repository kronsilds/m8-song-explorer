// The song's pulse, read from its notes: which steps of the bar the tracks hit (all of the song while
// it stands still, the phrases that play now while it plays), the beat grid that fits the hits
// best, and a Pump that gives each accent a kick that dies away. The camera moves with the kicks.
// Pure: it counts beats, it does not know the screen.

import { type Activity, phraseAt } from './activity'

export const STEPS_PER_BAR   = 16
export const STEPS_PER_BEAT  = 4
/** A kick has lost half its strength this many beats after it. */
const HALF_LIFE_BEATS        = 0.3
/** The camera's kick is gentler: at most one a beat, it builds up over a fraction of a beat and fades slower, so the view does not shake. */
const CAMERA_HALF_LIFE_BEATS = 0.4
const CAMERA_ATTACK_BEATS    = 0.1
const CAMERA_MIN_GAP_BEATS   = 0.9
/** Hits weaker than this (of the strongest) count for nothing. */
const FAINT                  = 0.15
const PERIODS                = [2, 4, 8] as const

/** A beat grid: a hit every `period` steps from `offset`; `strength` says how well it fits (0 to 1). */
export interface Pulse {
  period  : number
  offset  : number
  strength: number
}

/** The steps of the bar the song hits, from 0 (never) to 1 (the most). */
export function pulseProfile(activity: Activity, playing: readonly (number | null)[]): number[] {
  const sum     = new Array<number>(STEPS_PER_BAR).fill(0)
  const stopped = playing.every((row) => row == null)
  activity.tracks.forEach((phrases, track) => {
    const found = stopped ? phrases : [phraseAt(activity, track, playing[track] ?? -1)].filter((phrase) => phrase != null)
    for (const phrase of found) phrase.hits.forEach((hit, step) => { sum[step] += hit })
  })
  const most = Math.max(0, ...sum)
  return most > 0 ? sum.map((value) => value / most) : sum
}

/**
 * The grid that fits the hits best: every 2, 4 or 8 steps, from the downbeat or another step. It
 * scores the hits on the grid against the ones off it, and prefers the wider grids (a beat over an
 * eighth) and the downbeat when they fit as well.
 */
export function inferPulse(profile: readonly number[]): Pulse {
  const mean = profile.reduce((sum, value) => sum + value, 0) / (profile.length || 1)
  let best   : Pulse & { score: number } = {
    period  : 4,
    offset  : 0,
    strength: 0,
    score   : Number.NEGATIVE_INFINITY
  }
  for (const period of PERIODS) {
    for (let offset = 0; offset < period; offset += 1) {
      let on    = 0
      let count = 0
      for (let step = offset; step < profile.length; step += period) {
        on    += profile[step] ?? 0
        count += 1
      }
      const onMean  = count ? on / count : 0
      const offMean = profile.length > count ? (mean * profile.length - on) / (profile.length - count) : 0
      const score   = onMean - offMean + (period === 4 ? 0.04 : period === 8 ? 0.02 : 0) + (offset === 0 ? 0.03 : 0)
      if (score > best.score) {
        best = {
          period,
          offset,
          strength: Math.min(1, Math.max(0, onMean - offMean)),
          score
        }
      }
    }
  }
  return {
    period  : best.period,
    offset  : best.offset,
    strength: best.strength
  }
}

/** How hard each step of the bar kicks (0 to 1): the hits, the grid, and the downbeat above all. */
export function accentsOf(profile: readonly number[], pulse: Pulse): number[] {
  return Array.from({ length: STEPS_PER_BAR }, (_, step) => {
    const onGrid = (step - pulse.offset + STEPS_PER_BAR) % pulse.period === 0
    const hit    = profile[step] ?? 0
    let accent   = hit >= FAINT ? 0.45 * (onGrid ? 1 : 0) + 0.55 * hit : onGrid ? 0.25 + 0.2 * pulse.strength : 0
    if (step === 0) accent += 0.3
    return Math.min(1, accent)
  })
}

/**
 * Kicks on the accents as the beat count goes by, each dying away: `frame` says how strong the kick
 * is now (sharp: for light), `camera` the softer kick the view takes (at most one a beat).
 */
export class Pump {
  private level    = 0
  private kick     = 0
  private soft     = 0
  private lastKick = Number.NEGATIVE_INFINITY
  private lastStep = Number.NaN
  private lastBeat = Number.NaN

  /** The camera's kick as of the last frame. */
  get camera(): number {
    return this.soft
  }

  frame(beat: number, accents: readonly number[]): number {
    const step = Math.floor(beat * STEPS_PER_BEAT)
    if (!Number.isNaN(this.lastBeat)) {
      const gone = beat - this.lastBeat
      // The count only goes back when the clock moves onto the music's bar: no kick for that.
      if (gone > 0) {
        this.level *= 0.5 ** (gone / HALF_LIFE_BEATS)
        this.kick  *= 0.5 ** (gone / CAMERA_HALF_LIFE_BEATS)
        this.soft  += (this.kick - this.soft) * (1 - 0.5 ** (gone / CAMERA_ATTACK_BEATS))
      } else if (gone < 0) {
        this.lastKick = Number.NEGATIVE_INFINITY
      }
      if (step > this.lastStep) {
        const accent = accents[((step % STEPS_PER_BAR) + STEPS_PER_BAR) % STEPS_PER_BAR] ?? 0
        this.level   = Math.max(this.level, accent)
        if (accent > 0 && beat - this.lastKick >= CAMERA_MIN_GAP_BEATS) {
          this.kick     = Math.max(this.kick, accent)
          this.lastKick = beat
        }
      }
    }
    this.lastStep = step
    this.lastBeat = beat
    return this.level
  }
}
