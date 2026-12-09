// Musical time for the screensaver: beats counted from the tempo, and nudged to where the song
// really is while it plays, so every change of view can land on a beat or a bar line. A bar is a
// phrase here: 16 steps, a beat every 4.

export const BEATS_PER_BAR = 4

/** Further than this from the music (beats), the clock jumps to it instead of easing. */
const SNAP_BEATS = 0.5
/** The share of the distance to the music the clock covers at each correction. */
const PULL       = 0.15

const modulo = (value: number, by: number): number => ((value % by) + by) % by

export class BeatClock {
  /** Beats since the clock started. */
  beat = 0

  /** Time passes: `ms` at `bpm`. */
  advance(ms: number, bpm: number): void {
    this.beat += (ms * bpm) / 60000
  }

  /**
   * The music is at `beatInBar` (0 up to 4) of its bar: the clock moves toward that place in its
   * own bar, the short way round (the tempo it counts with is never quite the M8's).
   */
  lock(beatInBar: number): void {
    let error = modulo(beatInBar, BEATS_PER_BAR) - modulo(this.beat, BEATS_PER_BAR)
    if (error > BEATS_PER_BAR / 2) error -= BEATS_PER_BAR
    if (error < -BEATS_PER_BAR / 2) error += BEATS_PER_BAR
    this.beat += Math.abs(error) > SNAP_BEATS ? error : error * PULL
  }

  /** The first bar line at or after `beat`. */
  static barLineAtOrAfter(beat: number): number {
    // `|| 0`: a bar line at the very start is 0, not -0.
    return Math.ceil(beat / BEATS_PER_BAR - 1e-9) * BEATS_PER_BAR || 0
  }
}

/** Where a playing track is in its bar, in beats (0 up to 4): its step in the chain, and how far into the step. */
export const beatInBarOf = (step: number, phase: number, stepsPerBar = 16, stepsPerBeat = 4): number => modulo(step + phase, stepsPerBar) / stepsPerBeat
