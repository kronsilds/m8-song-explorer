// The director at work, frame by frame: it counts beats from the tempo, keeps that count on the
// music's bar while the song plays, and, whenever a shot has run its bars, plans the next one
// (planShot) to start on the bar line. Pure: the screensaver gives it each frame's time, tempo and
// playheads, and has the 3D view play what it answers.

import type { Activity } from './activity'
import { BEATS_PER_BAR, BeatClock, beatInBarOf } from './beatClock'
import { type Rng, seeded } from './rng'
import { type DirectorMemory, newMemory, planShot, type Shot } from './shots'

/** What the director needs of a track's playhead. */
export interface PlayheadReading {
  /** Timeline row, null when the track plays nothing. */
  row  : number | null
  /** True once the step is known, false while guessed. */
  exact: boolean
  step : number
  /** How far into the step, 0 to 1. */
  phase: number
}

export interface DirectorInput {
  /** Milliseconds since the last frame. */
  ms         : number
  bpm        : number
  playheads  : readonly (PlayheadReading | null)[]
  activity   : Activity
  wallDegrees: number
}

export interface DirectorFrame {
  shot    : Shot
  /** The first frame of a shot: the view cuts to it. */
  cut     : boolean
  /** How far through the shot, 0 to 1. */
  progress: number
  /** The clock now, and where the shot started and ends (in beats). */
  beat    : number
  start   : number
  end     : number
}

/** A cut this many beats late (the page was hidden, say) starts from now instead of from where the last shot ended. */
const LATE_BEATS = 1

interface Running {
  shot : Shot
  start: number
  end  : number
}

export class Director {
  readonly clock          = new BeatClock()
  private readonly rng    : Rng
  private readonly memory : DirectorMemory = newMemory()
  private current         : Running | null = null

  constructor(seed: number) {
    this.rng = seeded(seed)
  }

  frame({ ms, bpm, playheads, activity, wallDegrees }: DirectorInput): DirectorFrame {
    const { clock } = this
    clock.advance(ms, bpm)
    // The clock follows the music: the first track that knows where it is says where the bar stands.
    const lead      = playheads.find((head) => head?.exact && head.row != null)
    if (lead) clock.lock(beatInBarOf(lead.step, lead.phase))
    let cut         = false
    if (!this.current || clock.beat >= this.current.end) {
      this.current = this.next({ playheads, activity, bpm, wallDegrees })
      cut          = true
    }
    const { shot, start, end } = this.current
    return {
      shot,
      cut,
      progress: Math.min(1, Math.max(0, (clock.beat - start) / (end - start))),
      beat    : clock.beat,
      start,
      end
    }
  }

  /**
   * The next shot. It starts where the last ended, on a bar line, and lasts whole bars. The first
   * (or one after a long gap) starts now and runs to a bar line at least a beat away, then for the
   * rest of its bars.
   */
  private next({ playheads, activity, bpm, wallDegrees }: Pick<DirectorInput, 'playheads' | 'activity' | 'bpm' | 'wallDegrees'>): Running {
    const { clock } = this
    const shot      = planShot({
      activity,
      playing: playheads.map((head) => head?.row ?? null),
      bpm,
      wallDegrees
    }, this.rng, this.memory)
    const last      = this.current?.end
    const onTime    = last != null && clock.beat - last < LATE_BEATS
    const start     = onTime ? last : clock.beat
    return {
      shot,
      start,
      end: onTime ? start + shot.bars * BEATS_PER_BAR : BeatClock.barLineAtOrAfter(start + 1) + (shot.bars - 1) * BEATS_PER_BAR
    }
  }
}
