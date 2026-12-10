// The screensaver: full screen, no menus, and the camera picks tracks, cuts and moves by itself
// in time with the music, whether the song plays or not. It counts beats from the tempo (the M8's
// clock while it plays, the song's own when stopped) and, while the song plays, keeps that count
// on the music's bar, so every cut lands on a bar line. The director plans the shots (model/director)
// and reads the pulse from the notes (the view kicks on its accents and the background takes a drifting
// hue); the 3D view plays them. It moves the camera and the walls only: it presses no key on the M8.
// Any key, click, wheel or a real move of the mouse ends it, and that input does nothing else.

import { debugLog } from '../model/debugLog'
import { type Activity, buildActivity } from '../model/director/activity'
import { Director } from '../model/director/director'
import { moving } from '../model/director/moves'
import type { TrackPlayhead } from '../model/live'
import type { SongContext } from '../model/songContext'
import type { World } from '../scene/world'
import type { Hud } from '../ui/hud'

/** What the screensaver reads from the app. */
export interface ScreensaverSources {
  song(): SongContext
  /** Where each track plays now (null: it does not). */
  playheads(): (TrackPlayhead | null)[]
  /** The tempo: the M8's clock while the song plays, the song's own otherwise. */
  bpm(): number
  /** How far the walls are turned from the front, in degrees. */
  wallDegrees(): number
  /** Whether the theme's colours turn with the show. */
  colours(): boolean
  /** How hard the accents kick: 1 is the usual kick, 0 none, 2 double. */
  pulse(): number
  /** False while something else needs the screen (a task on the M8): the screensaver does not start by itself. */
  canStart(): boolean
}

/** Input this soon after the start is the press that started it. */
const IGNORE_INPUT_MS = 600
/** The pointer must travel this far (pixels, all moves added) to end the screensaver. */
const WAKE_MOVE_PX    = 40
const IDLE_CHECK_MS   = 5000
const TEMPO_RANGE     = [40, 220] as const
const WAKE_EVENTS     = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'contextmenu'] as const
const IDLE_EVENTS     = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const

export class Screensaver {
  private active           = false
  private director         : Director | null = null
  private activity         : { song: SongContext; value: Activity } | null = null
  private startedAt        = 0
  private moved            = 0
  private idleMinutes      = 0
  private lastInput        = performance.now()
  private fullscreenWanted = false
  private wakeLock         : WakeLockSentinel | null = null
  private readonly onWake  = (event: Event) => this.wake(event)

  constructor(
    private readonly world: World,
    private readonly hud: Hud,
    private readonly sources: ScreensaverSources,
  ) {
    for (const type of IDLE_EVENTS) window.addEventListener(type, () => {
      this.lastInput = performance.now()
    }, { passive: true })
    window.setInterval(() => this.checkIdle(), IDLE_CHECK_MS)
    document.addEventListener('fullscreenchange', () => {
      if (this.active && this.fullscreenWanted && !document.fullscreenElement) this.stop('left full screen')
    })
    document.addEventListener('visibilitychange', () => {
      if (this.active && !document.hidden) void this.lockScreen()
    })
  }

  get running(): boolean {
    return this.active
  }

  /** Minutes without input after which it starts by itself (0: never). */
  setIdleMinutes(minutes: number): void {
    this.idleMinutes = minutes
    this.lastInput   = performance.now()
  }

  private checkIdle(): void {
    if (this.active || this.idleMinutes <= 0 || document.hidden || !this.sources.canStart()) return
    if (performance.now() - this.lastInput >= this.idleMinutes * 60000) this.start(false)
  }

  /** Starts the show; `fullScreen` asks the browser for the whole screen (it only agrees inside a key press or a click). */
  start(fullScreen: boolean): void {
    if (this.active) return
    this.active          = true
    this.startedAt       = performance.now()
    this.moved           = 0
    this.director        = new Director(Date.now())
    const { world, hud } = this
    world.startShow()
    hud.setCalm(true)
    hud.setActive('screensaver', true)
    world.beforeFrame = (ms) => this.frame(ms)
    for (const type of WAKE_EVENTS) window.addEventListener(type, this.onWake, { capture: true })
    if (fullScreen) void this.goFullScreen()
    void this.lockScreen()
    debugLog.event('screensaver', {
      on  : true,
      fullScreen,
      song: this.sources.song().model.name
    })
  }

  stop(why = 'input'): void {
    if (!this.active) return
    this.active          = false
    this.director        = null
    const { world, hud } = this
    world.beforeFrame    = null
    for (const type of WAKE_EVENTS) window.removeEventListener(type, this.onWake, { capture: true })
    world.endShow()
    hud.setCalm(false)
    hud.setActive('screensaver', false)
    void this.wakeLock?.release().catch(() => {})
    this.wakeLock = null
    if (this.fullscreenWanted && document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    this.fullscreenWanted = false
    this.lastInput        = performance.now()
    debugLog.event('screensaver', {
      on: false,
      why,
      ms: Math.round(performance.now() - this.startedAt)
    })
  }

  private async goFullScreen(): Promise<void> {
    try {
      await document.documentElement.requestFullscreen()
      this.fullscreenWanted = true
    } catch {
      // The browser said no (no key press or click behind it): the show runs in the window.
    }
  }

  /** Keeps the screen on while the show runs, where the browser allows. */
  private async lockScreen(): Promise<void> {
    try {
      if (this.wakeLock && !this.wakeLock.released) return
      this.wakeLock = (await navigator.wakeLock?.request('screen')) ?? null
    } catch {
      this.wakeLock = null
    }
  }

  /** Input while the show runs ends it, and goes no further. */
  private wake(event: Event): void {
    if (!this.active) return
    // The press that started the show (and a key held down) does not end it.
    if (performance.now() - this.startedAt < IGNORE_INPUT_MS) {
      if (event.type === 'keydown') event.preventDefault()
      return
    }
    if (event.type === 'pointermove') {
      const { movementX, movementY } = event as PointerEvent
      this.moved                     += Math.hypot(movementX, movementY)
      if (this.moved < WAKE_MOVE_PX) return
    }
    event.preventDefault()
    event.stopImmediatePropagation()
    this.stop(event.type)
  }

  // ---------------------------------------------------------------------------
  // Frames

  /** Each frame: the director counts the beat and says when to cut to the next shot (on a bar line), and the view goes its share of the shot. */
  private frame(ms: number): void {
    const { director, world, sources } = this
    if (!director) return
    const song = sources.song()
    if (this.activity?.song !== song) {
      this.activity = {
        song,
        value: buildActivity(song)
      }
    }
    const playheads = sources.playheads()
    const bpm       = Math.min(TEMPO_RANGE[1], Math.max(TEMPO_RANGE[0], sources.bpm()))
    const frame     = director.frame({
      ms,
      bpm,
      playheads,
      activity   : this.activity.value,
      wallDegrees: sources.wallDegrees()
    })
    if (frame.cut) {
      world.beginShot(frame.shot)
      debugLog.event('shot', {
        kind   : frame.shot.kind,
        bars   : frame.shot.bars,
        drop   : frame.shot.drop,
        tracks : frame.shot.tracks.map((track) => track + 1),
        open   : frame.shot.open,
        fx     : frame.shot.fx,
        face   : frame.shot.face,
        moves  : moving(frame.shot.to, frame.shot.from).join('+'),
        via    : frame.shot.via ? frame.shot.viaAt * frame.shot.bars : null,
        playing: playheads.some((head) => head?.row != null),
        bpm    : Math.round(bpm * 10) / 10,
        beat   : Math.round(frame.beat * 100) / 100,
        start  : Math.round(frame.start * 100) / 100,
        end    : frame.end,
        rows   : playheads.map((head) => head?.row ?? null),
        pulse  : `${frame.pulse.period}/${frame.pulse.offset}`,
        fit    : Math.round(frame.pulse.strength * 100) / 100
      })
    }
    world.frameShot(frame.progress, frame.pump * sources.pulse(), sources.colours() ? frame.hue : null, frame.kick * sources.pulse())
  }
}
