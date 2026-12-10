// The groove metronome of the M8 screen board: clicks on each step of a phrase as the groove the
// board shows times it (a row of 00 does not click), the first step of each group of four
// accented, at the song's tempo. Played with Web Audio, scheduled a little ahead of time so the
// clicks stay even; it stops by itself when the board no longer shows a groove.

import { grooveTimeline, type MetronomeState, tickSeconds } from '../model/deviceScreen'
import type { Groove } from '../model/song'

/** Clicks are scheduled this far ahead (seconds), every SCHEDULE_MS. */
const LOOKAHEAD_S   = 0.12
const SCHEDULE_MS   = 25
/** The first click starts this late, so it is not cut. */
const START_DELAY_S = 0.06
const CLICK_S       = 0.035
const ACCENT_HZ     = 1760
const CLICK_HZ      = 1175
const ACCENT_GAIN   = 0.5
const CLICK_GAIN    = 0.28
const DEFAULT_BPM   = 120

interface Run {
  /** Audio time of tick 0. */
  start: number
  bpm  : number
  /** Seconds a tick lasts. */
  tick : number
  /** The next step to schedule, counted from the start (it wraps over the groove's steps). */
  next : number
  /** Ticks of the steps scheduled so far: where step `next` starts. */
  ticks: number
  timer: ReturnType<typeof setInterval>
}

export class Metronome {
  private context: AudioContext | null = null
  private run    : Run | null = null

  constructor(
    /** The groove to follow, null when the board shows none (the metronome then stops). */
    private readonly groove: () => Groove | null,
    /** The tempo to play at, when known. */
    private readonly bpm: () => number | null,
    /** Called when it starts or stops. */
    private readonly changed: () => void,
  ) {}

  get playing(): boolean {
    return this.run != null
  }

  toggle(): void {
    if (this.run) this.stop()
    else this.start()
  }

  start(): void {
    if (this.run || !this.groove()) return
    this.context ??= new AudioContext()
    void this.context.resume()
    const bpm    = this.bpm() ?? DEFAULT_BPM
    const groove = this.groove()
    const tick   = tickSeconds(bpm, groove?.ppq ?? 24)
    this.run     = {
      start: this.context.currentTime + START_DELAY_S,
      bpm,
      tick,
      next : 0,
      ticks: 0,
      timer: setInterval(() => this.schedule(), SCHEDULE_MS)
    }
    this.schedule()
    this.changed()
  }

  stop(): void {
    if (!this.run) return
    clearInterval(this.run.timer)
    this.run = null
    this.changed()
  }

  /** What the board shows: playing, the tempo, and where it is in ticks (as heard). */
  state(): MetronomeState {
    const { run, context } = this
    if (!run || !context) return {
      playing : false,
      bpm     : this.bpm() ?? DEFAULT_BPM,
      position: null
    }
    const heard            = context.currentTime - (context.outputLatency || 0)
    return {
      playing : true,
      bpm     : run.bpm,
      position: Math.max(0, (heard - run.start) / run.tick)
    }
  }

  dispose(): void {
    this.stop()
    void this.context?.close()
    this.context = null
  }

  /** Schedules the clicks of the steps that start before the lookahead ends. */
  private schedule(): void {
    const { run, context } = this
    const groove           = this.groove()
    if (!run || !context) return
    if (!groove) {
      this.stop()
      return
    }
    const { steps, total } = grooveTimeline(groove)
    if (total <= 0) return
    const until            = context.currentTime + LOOKAHEAD_S
    while (run.start + run.ticks * run.tick < until) {
      const step = steps[run.next % steps.length]
      if (step.ticks > 0) this.click(run.start + run.ticks * run.tick, step.step % 4 === 0)
      run.ticks += step.ticks
      run.next  += 1
    }
  }

  private click(at: number, accent: boolean): void {
    const context = this.context
    if (!context) return
    const tone           = context.createOscillator()
    const gain           = context.createGain()
    tone.type            = 'sine'
    tone.frequency.value = accent ? ACCENT_HZ : CLICK_HZ
    gain.gain.setValueAtTime(accent ? ACCENT_GAIN : CLICK_GAIN, at)
    gain.gain.exponentialRampToValueAtTime(0.001, at + CLICK_S)
    tone.connect(gain).connect(context.destination)
    tone.start(at)
    tone.stop(at + CLICK_S + 0.01)
  }
}
