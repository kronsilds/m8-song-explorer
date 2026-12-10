// The Theme view's drawing on the screen board: a small Song view of the song, drawn in the
// theme's 13 colours as the M8 would draw it (title, column headers, row numbers, chains and
// empty cells, a play marker, the cursor, a selection, the scope and the level meters), so a
// theme being edited shows what it does.

import { Group, type MeshBasicMaterial } from 'three'
import type { Text } from 'troika-three-text'
import { COLUMN_X } from '../../model/columns'
import type { ThemeShot } from '../../model/deviceScreen'
import { mix, type Palette } from '../../model/palette'
import { FIRST_CONTENT_ROW, HEADER_ROW, TITLE_ROW } from '../../model/screens'
import { CHAR_W, FONT } from '../dimensions'
import { disposeText, makeText, RichText } from '../text'
import { type BoardAction, type BoardDrawing, BoardPaint, CELL_H, CELL_W, DRAWING_W, outline, polyline } from './boardPaint'

/** The small screen's character cell, as a share of the board's. */
const K          = 0.5
const CW         = CELL_W * K
const CH         = CELL_H * K
const COLUMNS    = 40
/** Screen rows shown: from the top (the scope) down to the last song row. */
const ROWS       = FIRST_CONTENT_ROW + 16
const CAPTION    = 0.62
const CAPTION_Y  = -0.35 * CELL_H
const SCREEN_TOP = -1.6 * CELL_H
const SCREEN_X   = (DRAWING_W - COLUMNS * CW) / 2
const PAD        = 0.3
/** Its text draws over its rectangles (boardPaint's orders start at 40). */
const TEXT_ORDER = 49

/** Screen x (margin included) of a track's chain column. */
const trackX = (track: number): number => 1 + COLUMN_X.song.track(track)

export class ThemeDrawing implements BoardDrawing {
  readonly group        = new Group()
  readonly width        = DRAWING_W
  readonly height       = -(SCREEN_TOP - ROWS * CH - PAD - 1.2 * CELL_H)
  readonly header       : string
  private readonly base : BoardPaint
  private readonly text : Text

  constructor(
    private readonly theme: ThemeShot,
    private readonly palette: Palette,
    material: MeshBasicMaterial,
    onReady: () => void,
  ) {
    this.header             = `THEME${theme.name ? ` · ${theme.name}` : ''}`
    this.base               = new BoardPaint(material, onReady, 0)
    this.text               = makeText(this.screenText(), K)
    this.text.material      = material
    this.text.renderOrder   = TEXT_ORDER
    this.text.letterSpacing = (CELL_W - CHAR_W) / FONT
    this.text.lineHeight    = CELL_H / FONT
    this.text.position.set(SCREEN_X + ((CELL_W - CHAR_W) * K) / 2, SCREEN_TOP, 0.06)
    this.text.sync(onReady)
    this.group.add(this.base.group, this.text)
    this.draw()
  }

  hover(): boolean {
    return false
  }

  actionAt(): BoardAction | null {
    return null
  }

  update(): boolean {
    return false
  }

  setAlpha(alpha: number): void {
    this.base.setAlpha(alpha)
    this.text.fillOpacity = alpha
  }

  dispose(): void {
    this.base.clear()
    disposeText(this.text)
  }

  // ---------------------------------------------------------------------------

  /** Top-left corner of a screen cell. */
  private at(x: number, y: number): { x: number; y: number } {
    return {
      x: SCREEN_X + x * CW,
      y: SCREEN_TOP - y * CH
    }
  }

  /** The song's screen rows in the theme's text colours, a play marker in the margin of the third row. */
  private screenText(): RichText {
    const { song } = this.theme
    const lines    = song.length ? song : ['', '', '', ' SONG']
    const rich     = new RichText()
    for (let row = 0; row < ROWS; row += 1) {
      if (row) rich.newLine()
      const line = (lines[row] ?? '').padEnd(COLUMNS).slice(0, COLUMNS)
      const runs = row === FIRST_CONTENT_ROW + 2 ? `>${line.slice(1)}` : line
      for (let x = 0; x < COLUMNS; x += 1) rich.add(runs[x], this.colorAt(row, x, runs))
    }
    return rich
  }

  private colorAt(row: number, x: number, line: string): string {
    const { colors } = this.theme
    if (row === TITLE_ROW) return colors.textTitles
    if (row === HEADER_ROW) return colors.textInfo
    if (row < FIRST_CONTENT_ROW) return colors.textDefault
    if (x === 0) return colors.playMarkers
    if (x <= 2) return colors.textDefault
    // A chain cell: its two characters.
    const start = x - ((x - trackX(0)) % 3)
    return line.slice(start, start + 2).includes('-') ? colors.textEmpty : colors.textValue
  }

  private draw(): void {
    const { base, palette } = this
    const { colors }        = this.theme
    base.label('YOUR SONG IN THIS THEME', palette.label, 0, CAPTION_Y, CAPTION, 'left')
    const top = this.at(0, 0)
    const w   = COLUMNS * CW
    const h   = ROWS * CH
    base.rects([{
      x    : top.x - PAD,
      y    : top.y + PAD,
      w    : w + 2 * PAD,
      h    : h + 2 * PAD,
      z    : 0.01,
      color: colors.background
    }], 1, 0)
    base.lines(outline(top.x - PAD, top.y + PAD, w + 2 * PAD, h + 2 * PAD, 0.015), palette.rule, 1, 1)

    // A selection over two tracks and three rows, and the cursor on a chain.
    const selection  = this.at(trackX(3) - 0.25, FIRST_CONTENT_ROW + 4)
    const selectionW = (trackX(4) + 2.25 - trackX(3) + 0.25) * CW
    base.rects([{
      x    : selection.x,
      y    : selection.y,
      w    : selectionW,
      h    : 3 * CH,
      z    : 0.02,
      color: colors.selection
    }], 0.22, 2)
    base.lines(outline(selection.x, selection.y, selectionW, 3 * CH, 0.03), colors.selection, 1, 3)
    const cursor = this.at(trackX(1) - 0.25, FIRST_CONTENT_ROW + 1)
    base.lines(outline(cursor.x, cursor.y, 2.5 * CW, CH, 0.03), colors.cursor, 1, 3)

    // The scope over the right of the screen, the level meters under it.
    const scopeLeft  = this.at(27, 0.4)
    const scopeRight = this.at(39.5, 0)
    const middle     = scopeLeft.y - CH * 0.9
    const wave       = Array.from({ length: 49 }, (_, i) => {
      const t = i / 48
      return {
        x: scopeLeft.x + t * (scopeRight.x - scopeLeft.x),
        y: middle + CH * 0.75 * Math.sin(t * Math.PI * 6) * Math.sin(t * Math.PI)
      }
    })
    base.lines(polyline(wave, 0.03), colors.scopeSlider, 1, 2)
    const meterX   = this.at(27, 0).x
    const meterW   = scopeRight.x - meterX
    const meters   : { level: number; y: number }[] = [{
      level: 0.95,
      y    : this.at(0, 2.3).y
    }, {
      level: 0.7,
      y    : this.at(0, 2.8).y
    }]
    const segments = [[0, 0.6, colors.meterLow], [0.6, 0.85, colors.meterMid], [0.85, 1, colors.meterPeak]] as const
    base.rects(meters.flatMap(({ level, y }) => segments.flatMap(([from, to, color]) => {
      const end = Math.min(to, level)
      return end > from ? [{
        x: meterX + from * meterW,
        y,
        w: (end - from) * meterW - 0.03,
        h: CH * 0.32,
        z: 0.02,
        color
      }] : []
    })), 1, 2)
    base.rects([{
      x    : meterX,
      y    : meters[0].y + 0.05,
      w    : meterW,
      h    : meters[0].y - meters[1].y + CH * 0.42,
      z    : 0.015,
      color: mix(colors.background, colors.textEmpty, 0.5)
    }], 1, 1)
  }
}
