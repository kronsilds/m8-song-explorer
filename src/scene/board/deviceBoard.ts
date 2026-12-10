// The M8 screen board: when the M8 shows a view the song has no place for (Mixer, Effects,
// Project, System, Scale, Groove, an item the song does not use), its screen stands in the 3D
// view in front of the camera, styled like the song's panels: a header band, the screen in the
// device's colours with its cursor (or the block selected, in the theme's selection colour),
// laid on the M8's own character grid, and for a Scale, Groove or Theme view a drawing of it on
// the right (scaleDrawing, grooveDrawing, themeDrawing) that answers the pointer. It is placed once where the camera looks when it opens, parallel to the tracks (as
// their front faces), so the camera can turn, zoom and pan around it; it is drawn over the song
// and fades in and out. A cursor move redraws only the cursor and the screen's text, the text in
// place (its spacing set before it is laid out), so the screen does not flicker.

import { Group, type PerspectiveCamera, Vector3 } from 'three'
import type { Text } from 'troika-three-text'
import { backgroundRuns, type DeviceScreenShot, type MetronomeState, SCREEN_COLUMNS, sameShot, screenBackground, screenRuns } from '../../model/deviceScreen'
import { mix, type Palette } from '../../model/palette'
import { TITLE_ROW } from '../../model/screens'
import type { Groove } from '../../model/song'
import type { RigPose } from '../camera/rig'
import { CHAR_W, FONT } from '../dimensions'
import { disposeText, makeText, RichText } from '../text'
import { BOARD_H, type BoardAction, type BoardDrawing, BoardPaint, type BoardPoint, boardTextMaterial, CELL_H, CELL_W, outline } from './boardPaint'
import { GrooveDrawing } from './grooveDrawing'
import { ScaleDrawing } from './scaleDrawing'
import { ThemeDrawing } from './themeDrawing'

const PAD               = 1.1
/** The header band over the screen and the drawing. */
const HEADER_H          = 2 * CELL_H
/** Between the screen and a drawing. */
const DRAWING_GAP       = 2.5 * CELL_W
/** How much of the view the board takes when it opens. */
const FILL_HEIGHT       = 0.74
const FILL_WIDTH        = 0.92
/** It stands this share of the camera distance in front of what the camera looks at. */
const FORWARD           = 0.1
/** Opacity eases toward its goal at this rate (per second). */
const FADE_RATE         = 9
const CURSOR_ALPHA      = 0.4
const SELECTION_ALPHA   = 0.25
/** The screen's text draws over its background and cursor (boardPaint's orders start at 40). */
const SCREEN_TEXT_ORDER = 52

/** The board's size, in its own units (y up). */
interface Extent {
  left  : number
  right : number
  top   : number
  bottom: number
}

export class DeviceBoard {
  readonly group                = new Group()
  /** The plane the board is drawn on: pointer positions are read in its units. */
  readonly content              = new Group()
  /** Called when a text of the board is laid out (the view draws again). */
  onReady                       : () => void = () => {}
  private readonly textMaterial = boardTextMaterial()
  /** The panel and its header: drawn again only when they change. */
  private readonly frame        : BoardPaint
  /** The screen's background runs and the cursor: drawn again for each reading. */
  private readonly screen       : BoardPaint
  /** The screen's characters, one text changed in place. */
  private readonly screenText   : Text
  private framed                = ''
  private drawing               : BoardDrawing | null = null
  /** What the drawing shows, to keep it (and what is hovered) while only the screen changes. */
  private drawn                 = ''
  private shot                  : DeviceScreenShot | null = null
  private alpha                 = 0
  private goal                  = 0
  private extent                : Extent = {
    left  : 0,
    right : 0,
    top   : 0,
    bottom: 0
  }

  constructor(
    private palette: Palette,
    /** The groove metronome, as the Groove drawing shows it. */
    private readonly metronome: () => MetronomeState | null,
  ) {
    this.frame                    = new BoardPaint(this.textMaterial, () => this.onReady(), 0)
    this.screen                   = new BoardPaint(this.textMaterial, () => this.onReady(), 1)
    this.screenText               = makeText(new RichText())
    this.screenText.material      = this.textMaterial
    this.screenText.renderOrder   = SCREEN_TEXT_ORDER
    this.screenText.letterSpacing = (CELL_W - CHAR_W) / FONT
    this.screenText.position.set((CELL_W - CHAR_W) / 2, 0, 0.06)
    this.content.add(this.frame.group, this.screen.group, this.screenText)
    this.group.add(this.content)
    this.group.visible = false
  }

  /** The board shows this reading of the screen (drawn again only when it changed); true when it did change. */
  show(shot: DeviceScreenShot): boolean {
    this.goal = 1
    if (sameShot(shot, this.shot) && this.drawnKey(shot) === this.drawn) return false
    this.shot = shot
    this.build()
    return true
  }

  /** True when the whole board is inside the view of `camera` (its matrices up to date), with `margin` of NDC to spare. */
  fitsIn(camera: PerspectiveCamera, margin = 0.04): boolean {
    this.group.updateMatrixWorld(true)
    const { left, right, top, bottom } = this.extent
    const corner                       = new Vector3()
    for (const [x, y] of [[left, top], [right, top], [left, bottom], [right, bottom]]) {
      corner.set(x, y, 0)
      this.content.localToWorld(corner)
      corner.project(camera)
      if (corner.z > 1 || corner.z < -1 || Math.abs(corner.x) > 1 - margin || Math.abs(corner.y) > 1 - margin) return false
    }
    return true
  }

  /** Fades out; `gone` turns true once it has. */
  hide(): void {
    this.goal = 0
  }

  get gone(): boolean {
    return this.goal === 0 && this.alpha === 0
  }

  get shown(): boolean {
    return this.goal === 1
  }

  /** The groove the board shows, null when it shows none. */
  get groove(): Groove | null {
    return this.shot?.groove ?? null
  }

  setPalette(palette: Palette): void {
    this.palette = palette
    this.drawn   = ''
    this.framed  = ''
    if (this.shot) this.build()
  }

  /**
   * Stands the board where a camera at `pose` looks, parallel to the tracks' front (the plane
   * z = 0, facing +z) and a little in front of it, as large as FILL_HEIGHT of the view
   * (`halfHeight`: half the height the camera sees at the pose's distance; `aspect`: width over
   * height). A camera turned away from the front sees it at that angle.
   */
  anchor(pose: RigPose, halfHeight: number, aspect: number): void {
    this.group.quaternion.identity()
    this.group.position.set(pose.target.x, pose.target.y, pose.target.z + pose.distance * FORWARD)
    const half   = halfHeight * (1 - FORWARD)
    const width  = this.extent.right - this.extent.left
    const height = this.extent.top - this.extent.bottom
    this.group.scale.setScalar(Math.min((2 * half * FILL_HEIGHT) / height, (2 * half * aspect * FILL_WIDTH) / width))
  }

  /** True when a point of the board's plane is on it. */
  contains(point: BoardPoint): boolean {
    const { left, right, top, bottom } = this.extent
    return this.shown && point.x >= left && point.x <= right && point.y <= top && point.y >= bottom
  }

  /** The pointer is at `point` (null: away); true when what is highlighted changed. */
  hoverAt(point: BoardPoint | null): boolean {
    return this.drawing?.hover(point && this.contains(point) ? this.inDrawing(point) : null) ?? false
  }

  /** What a click at `point` does. */
  actionAt(point: BoardPoint): BoardAction | null {
    return this.drawing && this.contains(point) ? this.drawing.actionAt(this.inDrawing(point)) : null
  }

  /** Eases its opacity and runs the drawing's animation; true while anything changes. */
  update(dt: number): boolean {
    const before = this.alpha
    this.alpha   += (this.goal - this.alpha) * Math.min(1, dt * FADE_RATE)
    if (Math.abs(this.goal - this.alpha) < 0.01) this.alpha = this.goal
    this.group.visible = this.alpha > 0.005
    this.frame.setAlpha(this.alpha)
    this.screen.setAlpha(this.alpha)
    this.screenText.fillOpacity = this.alpha
    this.drawing?.setAlpha(this.alpha)
    const animating    = this.group.visible && (this.drawing?.update() ?? false)
    return this.alpha !== before || animating
  }

  dispose(): void {
    this.frame.clear()
    this.screen.clear()
    disposeText(this.screenText)
    this.drawing?.dispose()
    this.textMaterial.dispose()
    this.group.removeFromParent()
  }

  // ---------------------------------------------------------------------------
  // Drawing

  private get screenW(): number {
    return SCREEN_COLUMNS * CELL_W
  }

  private inDrawing(point: BoardPoint): BoardPoint {
    const at = this.drawing?.group.position
    return {
      x: point.x - (at?.x ?? 0),
      y: point.y - (at?.y ?? 0)
    }
  }

  /** What a shot's drawing shows: the scale, groove or theme it holds. */
  private drawnKey(shot: DeviceScreenShot): string {
    return JSON.stringify(shot.scale ?? shot.groove ?? shot.theme ?? null)
  }

  private build(): void {
    const shot = this.shot
    if (!shot) return
    const key = this.drawnKey(shot)
    if (key !== this.drawn) {
      this.drawn = key
      this.drawing?.dispose()
      if (this.drawing) this.content.remove(this.drawing.group)
      this.drawing = this.makeDrawing(shot)
      if (this.drawing) {
        this.drawing.group.position.set(this.screenW + DRAWING_GAP, -Math.max(0, (BOARD_H - this.drawing.height) / 2), 0)
        this.content.add(this.drawing.group)
      }
    }
    const background = screenBackground(shot, this.palette.background)
    const framed     = JSON.stringify([shot.title, this.drawing?.header ?? null, background])
    if (framed !== this.framed) {
      this.framed = framed
      this.drawFrame(shot, background)
    }
    this.drawScreen(shot, background)
    this.update(0)
  }

  private makeDrawing({ scale, groove, theme }: DeviceScreenShot): BoardDrawing | null {
    const ready = () => this.onReady()
    if (scale) return new ScaleDrawing(scale, this.palette, this.textMaterial, ready)
    if (groove) return new GrooveDrawing(groove, this.palette, this.textMaterial, ready, this.metronome)
    if (theme) return new ThemeDrawing(theme, this.palette, this.textMaterial, ready)
    return null
  }

  /** The panel, its header band, and the screen's area. */
  private drawFrame(shot: DeviceScreenShot, background: string): void {
    const { frame, palette, screenW } = this
    frame.clear()
    const drawingW                     = this.drawing ? DRAWING_GAP + this.drawing.width : 0
    this.extent                        = {
      left  : -PAD,
      right : screenW + drawingW + PAD,
      top   : PAD + HEADER_H,
      bottom: -BOARD_H - PAD
    }
    const { left, right, top, bottom } = this.extent
    this.content.position.set(-(left + right) / 2, -(top + bottom) / 2, 0)
    frame.rects([{
      x    : left,
      y    : top,
      w    : right - left,
      h    : top - bottom,
      z    : 0,
      color: palette.panel
    }, {
      x    : left,
      y    : top,
      w    : right - left,
      h    : HEADER_H + 0.35,
      z    : 0.005,
      color: palette.panelHeader
    }, {
      x    : -0.3,
      y    : 0.3,
      w    : screenW + 0.6,
      h    : BOARD_H + 0.6,
      z    : 0.01,
      color: background
    }], 1, 0)
    frame.lines([...outline(left, top, right - left, top - bottom, 0.012), ...outline(-0.3, 0.3, screenW + 0.6, BOARD_H + 0.6, 0.015)], palette.rule, 1, 1)

    // The header: what the M8 shows, and the drawing's title over it.
    const headerY = top - HEADER_H / 2 + CELL_H * 0.45
    frame.text(new RichText().add('M8 · ', palette.label).add(shot.title || 'NO TITLE', palette.title), 0, headerY, 1.05)
    if (this.drawing) frame.label(this.drawing.header, palette.title, screenW + DRAWING_GAP, headerY, 1.05, 'left')
    frame.label('FOLLOWING THE M8', mix(palette.label, palette.panelHeader, 0.3), right - PAD, headerY - 0.05, 0.7, 'right')
  }

  /** The screen's background runs, the cursor, and its characters on the device's 12 x 14 pixel grid. */
  private drawScreen(shot: DeviceScreenShot, background: string): void {
    const { screen, palette } = this
    screen.clear()
    screen.rects(backgroundRuns(shot, background).map(([row, x, width, color]) => ({
      x: x * CELL_W,
      y: -row * CELL_H,
      w: width * CELL_W,
      h: CELL_H,
      z: 0.02,
      color
    })), 1, 0)
    // The Theme view: each colour as a swatch under the '<>'.
    if (shot.theme) {
      screen.rects(shot.theme.swatches.map(({ x, y, color }) => ({
        x: x * CELL_W + 0.06,
        y: -y * CELL_H - 0.12,
        w: 2 * CELL_W - 0.12,
        h: CELL_H - 0.24,
        z: 0.025,
        color
      })), 1, 0)
      screen.lines(shot.theme.swatches.flatMap(({ x, y }) => outline(x * CELL_W + 0.06, -y * CELL_H - 0.12, 2 * CELL_W - 0.12, CELL_H - 0.24, 0.028)), palette.rule, 1, 1)
    }
    if (shot.cursor) {
      // The cursor in the explorer's cursor colour; a block selected in the theme's selection colour, outlined.
      const { x, y, width, height, selection } = shot.cursor
      const rect                               = {
        x    : x * CELL_W - 0.08,
        y    : -y * CELL_H + 0.05,
        w    : width * CELL_W + 0.16,
        h    : height * CELL_H,
        z    : 0.03,
        color: selection ? palette.theme.selection : palette.hot
      }
      screen.rects([rect], selection ? SELECTION_ALPHA : CURSOR_ALPHA, 1)
      if (selection) screen.lines(outline(rect.x, rect.y, rect.w, rect.h, 0.035), rect.color, 1, 2)
    }
    const rich = new RichText()
    screenRuns(shot, {
      title: palette.title,
      text : palette.value
    }, TITLE_ROW).forEach((runs, row) => {
      if (row) rich.newLine()
      for (const [text, color] of runs) rich.add(text, color)
      if (!runs.length) rich.add(' ', background)
    })
    // Changed in place: troika keeps showing the old glyphs until the new ones are laid out.
    this.screenText.text        = rich.text
    this.screenText.colorRanges = rich.colorRanges
    this.screenText.sync(() => this.onReady())
  }
}
