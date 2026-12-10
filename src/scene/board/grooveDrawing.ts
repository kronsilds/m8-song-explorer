// The Groove view's drawing on the screen board: a phrase's 16 steps as the groove times them,
// each as long as its ticks and numbered above, over a ghost line of straight steps of the same
// total length, a link from each step's start to where it would start straight (in the quantized
// colour when it moves), and the beats under them. A button starts the metronome (the app plays it); while it plays a
// playhead runs over both lines and the step it is in lights up. Hovering a step tells its timing.

import { Group, type MeshBasicMaterial } from 'three'
import { type GrooveTimeline, grooveTimeline, type MetronomeState } from '../../model/deviceScreen'
import { hex2, hexDigit } from '../../model/hex'
import { mix, type Palette } from '../../model/palette'
import type { Groove } from '../../model/song'
import type { ColoredRect } from '../shapes'
import { type BoardAction, type BoardDrawing, BoardPaint, type BoardPoint, CELL_H, CELL_W, DRAWING_W, inRect, outline, polyline, sCurve, thickLine } from './boardPaint'

const CAPTION_Y    = -0.35 * CELL_H
/** The step numbers over the groove's steps. */
const DIGITS_Y     = -1.4 * CELL_H
const GROOVE_TOP   = -2.05 * CELL_H
const GROOVE_H     = 1.2 * CELL_H
/** The links run from the bottom of the groove's steps to the top of the straight ones. */
const LINKS_TOP    = GROOVE_TOP - GROOVE_H
const STRAIGHT_TOP = LINKS_TOP - 2.6 * CELL_H
const STRAIGHT_H   = 0.75 * CELL_H
const BEATS_Y      = STRAIGHT_TOP - STRAIGHT_H - 0.2
const STRAIGHT_Y   = BEATS_Y - 0.9 * CELL_H
const BUTTON       = {
  x: 0,
  y: STRAIGHT_Y - 1.5 * CELL_H,
  w: 9.5 * CELL_W,
  h: 1.3 * CELL_H
}
const INFO_Y       = BUTTON.y - BUTTON.h - 1 * CELL_H
/** The coloured edge along the top of a step. */
const EDGE_H       = 0.12
/** Narrower steps carry no text. */
const MIN_TEXT_W   = 0.62
/** Text sizes: captions, step texts. */
const CAPTION      = 0.62
const SMALL        = 0.5

export class GrooveDrawing implements BoardDrawing {
  readonly group            = new Group()
  readonly width            = DRAWING_W
  readonly height           = -(INFO_Y - CELL_H)
  readonly header           : string
  private readonly timeline : GrooveTimeline
  private readonly base     : BoardPaint
  private readonly glow     : BoardPaint
  private readonly button   : BoardPaint
  private readonly flash    : BoardPaint
  private readonly head     : BoardPaint
  private hovered           : number | 'button' | null = null
  /** What the button shows now ('play' or the BPM it plays at), to draw it again only on a change. */
  private buttonShows       = ''
  private flashStep         = -1

  constructor(
    groove: Groove,
    private readonly palette: Palette,
    material: MeshBasicMaterial,
    onReady: () => void,
    private readonly metronome: () => MetronomeState | null,
  ) {
    this.timeline = grooveTimeline(groove)
    this.header   = `GROOVE ${hex2(groove.id)} · ${this.timeline.ppq} PPQ`
    this.base     = new BoardPaint(material, onReady, 0)
    this.flash    = new BoardPaint(material, onReady, 6)
    this.glow     = new BoardPaint(material, onReady, 10)
    this.button   = new BoardPaint(material, onReady, 10)
    this.head     = new BoardPaint(material, onReady, 16)
    this.group.add(this.base.group, this.flash.group, this.glow.group, this.button.group, this.head.group)
    this.draw()
    this.drawHead()
    this.drawGlow()
    this.update()
  }

  hover(point: BoardPoint | null): boolean {
    const over = point ? (inRect(point, BUTTON.x, BUTTON.y, BUTTON.w, BUTTON.h) ? 'button' : this.stepAt(point)) : null
    if (over === this.hovered) return false
    this.hovered     = over
    this.buttonShows = ''
    this.drawGlow()
    this.update()
    return true
  }

  actionAt(point: BoardPoint): BoardAction | null {
    return inRect(point, BUTTON.x, BUTTON.y, BUTTON.w, BUTTON.h) ? { kind: 'metronome' } : null
  }

  /** The button follows the metronome; while it plays, the playhead and the step it is in. */
  update(): boolean {
    const state = this.metronome()
    const shows = state?.playing ? `${Math.round(state.bpm)}` : 'play'
    if (shows !== this.buttonShows) {
      this.buttonShows = shows
      this.drawButton(state)
    }
    const { total, steps }  = this.timeline
    const position          = state?.playing && state.position != null && total > 0 ? ((state.position % total) + total) % total : null
    this.head.group.visible = position != null
    if (position == null) {
      if (this.flashStep >= 0) {
        this.flashStep = -1
        this.flash.clear()
      }
      return false
    }
    this.head.group.position.x = this.x(position)
    const step                 = steps.reduce((found, s) => (s.ticks > 0 && s.start <= position ? s.step : found), 0)
    if (step !== this.flashStep) {
      this.flashStep = step
      this.drawFlash(step)
    }
    return true
  }

  setAlpha(alpha: number): void {
    for (const paint of [this.base, this.flash, this.glow, this.button, this.head]) paint.setAlpha(alpha)
  }

  dispose(): void {
    for (const paint of [this.base, this.flash, this.glow, this.button, this.head]) paint.clear()
  }

  // ---------------------------------------------------------------------------

  /** x of a time in ticks: the 16 steps span the drawing. */
  private x(ticks: number): number {
    return this.timeline.total > 0 ? (ticks / this.timeline.total) * DRAWING_W : 0
  }

  private get colors() {
    const { palette } = this
    return {
      beat   : palette.title,
      step   : palette.value,
      edge   : mix(palette.label, palette.panel, 0.35),
      link   : mix(palette.label, palette.panel, 0.4),
      moved  : palette.quantized,
      hover  : palette.hover,
      playing: palette.device
    }
  }

  private draw(): void {
    const { base, palette, timeline }     = this
    const colors                          = this.colors
    const { steps, straight, total, ppq } = timeline
    base.label('AS THE GROOVE PLAYS', palette.label, 0, CAPTION_Y, CAPTION, 'left')
    base.label(`GHOST LINE: STRAIGHT · ${formatTicks(straight)} TICKS A STEP`, palette.label, 0, STRAIGHT_Y, CAPTION, 'left')
    // The groove's steps, as long as their ticks, a coloured edge on top (a beat's first step in the title colour).
    const fills : ColoredRect[] = []
    const tops  : ColoredRect[] = []
    const ghosts: number[] = []
    for (const step of steps) {
      const x     = this.x(step.start)
      const w     = this.x(step.ticks)
      const color = step.step % 4 === 0 ? colors.beat : colors.step
      if (step.ticks > 0) {
        fills.push({
          x    : x + 0.04,
          y    : GROOVE_TOP,
          w    : Math.max(0.04, w - 0.08),
          h    : GROOVE_H,
          z    : 0.02,
          color: mix(palette.panel, color, 0.22)
        })
        tops.push({
          x: x + 0.04,
          y: GROOVE_TOP,
          w: Math.max(0.04, w - 0.08),
          h: EDGE_H,
          z: 0.025,
          color
        })
        if (w >= MIN_TEXT_W) {
          base.label(hex2(step.ticks), color, x + w / 2, GROOVE_TOP - GROOVE_H / 2 + CELL_H * 0.3, SMALL)
          base.label(hexDigit(step.step), palette.label, x + w / 2, DIGITS_Y, SMALL * 0.9)
        }
      } else {
        // A row of 00 skips its step: a thin mark where it would be.
        tops.push({
          x    : x - 0.04,
          y    : GROOVE_TOP + 0.2,
          w    : 0.08,
          h    : GROOVE_H + 0.4,
          z    : 0.03,
          color: colors.moved
        })
      }
      ghosts.push(...outline(this.x(step.step * straight) + 0.04, STRAIGHT_TOP, this.x(straight) - 0.08, STRAIGHT_H))
    }
    base.rects(fills, 1, 1)
    base.rects(tops, 1, 2)
    base.lines(ghosts, colors.edge, 0.7, 1)

    // From each step to where it would start straight.
    const still: number[] = []
    const moved: number[] = []
    for (const step of steps) (Math.abs(step.start - step.step * straight) < 1e-6 ? still : moved).push(...polyline(this.linkOf(step.step)))
    base.lines(still, colors.link, 0.7, 1)
    base.lines(moved, colors.moved, 1, 2)

    // The beats: a quarter note is `ppq` ticks.
    const marks: number[] = []
    for (let beat = 0; beat * ppq <= total + 1e-6; beat += 1) {
      const x = this.x(beat * ppq)
      marks.push(x, BEATS_Y + 0.1, 0.03, x, BEATS_Y - 0.3, 0.03)
      if (beat * ppq < total - 1e-6) base.label(`BEAT ${beat + 1}`, palette.label, x + 0.12, BEATS_Y - 0.06, SMALL, 'left')
    }
    base.lines(marks, palette.label, 0.8, 2)
  }

  private linkOf(index: number): BoardPoint[] {
    const step = this.timeline.steps[index]
    return sCurve(this.x(step.start), LINKS_TOP, this.x(index * this.timeline.straight), STRAIGHT_TOP)
  }

  /** The playhead: a line across both timelines, moved along them as the metronome plays. */
  private drawHead(): void {
    this.head.rects([{
      x    : -0.04,
      y    : GROOVE_TOP + 0.3,
      w    : 0.08,
      h    : GROOVE_TOP - STRAIGHT_TOP + STRAIGHT_H + 0.6,
      z    : 0.06,
      color: this.colors.playing
    }], 1, 0)
    this.head.group.visible = false
  }

  /** The step the metronome is in, lit. */
  private drawFlash(index: number): void {
    this.flash.clear()
    const step = this.timeline.steps[index]
    this.flash.rects([{
      x    : this.x(step.start) + 0.04,
      y    : GROOVE_TOP,
      w    : Math.max(0.04, this.x(step.ticks) - 0.08),
      h    : GROOVE_H,
      z    : 0.04,
      color: this.colors.playing
    }], 0.45, 0)
  }

  private drawButton(state: MetronomeState | null): void {
    const { button, palette } = this
    button.clear()
    const playing = state?.playing ?? false
    const over    = this.hovered === 'button'
    const color   = playing ? this.colors.playing : over ? palette.hover : palette.title
    button.rects([{
      x    : BUTTON.x,
      y    : BUTTON.y,
      w    : BUTTON.w,
      h    : BUTTON.h,
      z    : 0.02,
      color: mix(palette.panel, color, over || playing ? 0.18 : 0.08)
    }], 1, 0)
    button.lines(outline(BUTTON.x, BUTTON.y, BUTTON.w, BUTTON.h), color, 0.9, 1)
    const label = playing ? `■ STOP · ${Math.round(state?.bpm ?? 0)} BPM` : '▶ METRONOME'
    button.label(label, color, BUTTON.x + BUTTON.w / 2, BUTTON.y - BUTTON.h / 2, CAPTION, 'center', true)
  }

  /** The hover layer: the step under the pointer, its link and straight place, and its timing. */
  private drawGlow(): void {
    const { glow, palette, hovered, timeline } = this
    glow.clear()
    if (typeof hovered !== 'number') {
      const beats = timeline.total / timeline.ppq
      glow.label(
        `16 STEPS = ${timeline.total} TICKS = ${formatTicks(beats)} BEATS · HOVER A STEP`,
        palette.empty,
        0,
        INFO_Y,
        CAPTION,
        'left',
      )
      return
    }
    const step   = timeline.steps[hovered]
    const offset = step.start - hovered * timeline.straight
    glow.rects([{
      x    : this.x(step.start) + 0.04,
      y    : GROOVE_TOP,
      w    : Math.max(0.08, this.x(step.ticks) - 0.08),
      h    : GROOVE_H,
      z    : 0.05,
      color: palette.hover
    }, {
      x    : this.x(hovered * timeline.straight) + 0.04,
      y    : STRAIGHT_TOP,
      w    : this.x(timeline.straight) - 0.08,
      h    : STRAIGHT_H,
      z    : 0.05,
      color: palette.hover
    }], 0.4, 0)
    glow.discs(thickLine(this.linkOf(hovered), 0.07, palette.hover), 1, 1)
    const when   = Math.abs(offset) < 1e-6 ? 'ON TIME' : `${formatTicks(Math.abs(offset))} TICKS ${offset > 0 ? 'LATE' : 'EARLY'}`
    const length = step.ticks > 0 ? `${step.ticks} TICKS LONG` : 'SKIPPED (00)'
    glow.label(`STEP ${hexDigit(hovered)} · ROW ${hexDigit(step.row)} · ${length} · ${when}`, palette.hover, 0, INFO_Y, CAPTION, 'left')
  }

  /** The step whose groove block or straight block is under a point. */
  private stepAt(point: BoardPoint): number | null {
    const { steps, straight } = this.timeline
    if (point.y <= GROOVE_TOP && point.y >= GROOVE_TOP - GROOVE_H) {
      const found = steps.find((step) => step.ticks > 0 && point.x >= this.x(step.start) && point.x <= this.x(step.start + step.ticks))
      return found?.step ?? null
    }
    if (point.y <= STRAIGHT_TOP && point.y >= STRAIGHT_TOP - STRAIGHT_H) {
      const index = Math.floor(point.x / this.x(straight))
      return index >= 0 && index < steps.length ? index : null
    }
    return null
  }
}

/** Ticks as the board writes them: whole, or with one decimal. */
const formatTicks = (ticks: number): string => (Number.isInteger(ticks) ? String(ticks) : ticks.toFixed(1))
