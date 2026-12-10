// The Scale view's drawing on the screen board: the note played on one keyboard, the note the M8
// plays on the other, and a curve from each played note to where the scale sends it (in place,
// or up to the next scale note, in the quantized colour), over the keys; detunes under the keys
// they apply to.
// Hovering a key follows its curves. Under them, a guitar neck with the scale's notes.

import { Group, type MeshBasicMaterial } from 'three'
import { FRET_INLAYS, fretNotes, GUITAR_STRINGS, keyPlace, type ScaleLanding, scaleClasses, scaleLandings } from '../../model/deviceScreen'
import { hex2 } from '../../model/hex'
import { PITCH_NAMES } from '../../model/music/pitch'
import { mix, type Palette } from '../../model/palette'
import type { Scale } from '../../model/song'
import type { ColoredDisc } from '../shapes'
import { type BoardAction, type BoardDrawing, BoardPaint, type BoardPoint, CELL_H, CELL_W, type ColoredPolygon, closedLine, DRAWING_W, polyline, sCurve, thickLine, wedgedRect } from './boardPaint'

/** Keys: a white key's width (the played keyboard has 7, the one played 8, up to the next C). */
const KEY_W      = 1.7 * CELL_W
const KEY_H      = 2.6 * CELL_H
const BLACK_W    = KEY_W * 0.58
const BLACK_H    = KEY_H * 0.6
/** Room between a key's side and its neighbour's. */
const KEY_GAP    = 0.07
/** The 45 degree cut of a key's bottom corners. */
const WHITE_CUT  = 0.16
const BLACK_CUT  = 0.09
/** The keyboards stand centred in the drawing. */
const KEYS_X     = (DRAWING_W - 8 * KEY_W) / 2
/** A curve ends this far inside its keys. */
const LINK_INSET = 0.16
/** Tops of the two keyboards; the curves run between them. */
const PLAYED_TOP = -1.3 * CELL_H
const PLAYS_TOP  = PLAYED_TOP - KEY_H - 2.8 * CELL_H
const INFO_Y     = PLAYS_TOP - KEY_H - 1.3 * CELL_H
/** The guitar neck. */
const NECK_TOP   = INFO_Y - 3.2 * CELL_H
const STRING_GAP = 0.55 * CELL_H
const OPEN_W     = 1.6 * CELL_W
const FRETS      = 12
/** Text sizes: captions, key names. */
const CAPTION    = 0.62
const SMALL      = 0.5

type Keyboard = 'played' | 'plays'

/** A key under the pointer. */
interface HoveredKey {
  keyboard: Keyboard
  note    : number
}

/** Where a key is on a keyboard whose top is `top`. */
function keyRect(note: number, top: number): { x: number; y: number; w: number; h: number; black: boolean; centre: number } {
  const { at, black } = keyPlace(note)
  return black
    ? {
      x     : KEYS_X + at * KEY_W - BLACK_W / 2,
      y     : top,
      w     : BLACK_W,
      h     : BLACK_H,
      black,
      centre: KEYS_X + at * KEY_W
    }
    : {
      x     : KEYS_X + (at - 0.5) * KEY_W,
      y     : top,
      w     : KEY_W,
      h     : KEY_H,
      black,
      centre: KEYS_X + at * KEY_W
    }
}

/** A key's shape, `grow` larger all round (its gap left out). */
function keyShape(key: { x: number; y: number; w: number; h: number; black: boolean }, grow = 0): BoardPoint[] {
  const gap = key.black ? 0 : KEY_GAP / 2
  return wedgedRect(key.x + gap - grow, key.y + grow, key.w - 2 * gap + 2 * grow, key.h + 2 * grow, (key.black ? BLACK_CUT : WHITE_CUT) + grow * 0.4)
}

const detuneText = (offset: number): string => `${offset > 0 ? '+' : '-'}${Math.abs(offset).toFixed(2)}`

export class ScaleDrawing implements BoardDrawing {
  readonly group            = new Group()
  readonly width            = DRAWING_W
  readonly height           = -(NECK_TOP - (GUITAR_STRINGS.length - 1) * STRING_GAP - CELL_H)
  readonly header           : string
  private readonly base     : BoardPaint
  private readonly glow     : BoardPaint
  private readonly landings : ScaleLanding[]
  private readonly classes  : Set<number>
  private readonly root     : number
  private hovered           : HoveredKey | null = null

  constructor(
    private readonly scale: Scale,
    private readonly palette: Palette,
    material: MeshBasicMaterial,
    onReady: () => void,
  ) {
    const { root, classes } = scaleClasses(scale)
    this.root               = root
    this.classes            = classes
    this.landings           = scaleLandings(scale)
    this.header             = `SCALE ${hex2(scale.id)} · KEY ${PITCH_NAMES[root]}${scale.name ? ` · ${scale.name}` : ''}`
    this.base               = new BoardPaint(material, onReady, 0)
    this.glow               = new BoardPaint(material, onReady, 10)
    this.group.add(this.base.group, this.glow.group)
    this.draw()
    this.drawGlow()
  }

  hover(point: BoardPoint | null): boolean {
    const key     = point ? this.keyAt(point) : null
    const changed = key?.keyboard !== this.hovered?.keyboard || key?.note !== this.hovered?.note
    if (!changed) return false
    this.hovered = key
    this.drawGlow()
    return true
  }

  actionAt(): BoardAction | null {
    return null
  }

  update(): boolean {
    return false
  }

  setAlpha(alpha: number): void {
    this.base.setAlpha(alpha)
    this.glow.setAlpha(alpha)
  }

  dispose(): void {
    this.base.clear()
    this.glow.clear()
  }

  // ---------------------------------------------------------------------------

  private get colors() {
    const { palette } = this
    return {
      key  : mix(palette.panel, palette.value, 0.42),
      off  : mix(palette.panel, palette.label, 0.06),
      on   : mix(palette.panel, palette.value, 0.72),
      black: palette.background,
      edge : palette.rule,
      root : palette.title,
      moved: palette.quantized,
      link : mix(palette.label, palette.panel, 0.4),
      hover: palette.hover
    }
  }

  private inScale(note: number): boolean {
    return this.classes.size === 0 || this.classes.has(note % 12)
  }

  /** The fill of a key of the keyboard whose top is `top`. */
  private fillOf(note: number, top: number): string {
    const colors = this.colors
    if (top === PLAYED_TOP) return colors.key
    if (!this.inScale(note)) return colors.off
    return note % 12 === this.root ? colors.root : colors.on
  }

  private draw(): void {
    const { base, palette } = this
    const colors            = this.colors
    base.label('PLAYED', palette.label, KEYS_X, PLAYED_TOP + CELL_H * 0.95, CAPTION, 'left')
    base.label('THE M8 PLAYS', palette.label, KEYS_X, PLAYS_TOP + CELL_H * 0.95, CAPTION, 'left')

    const whites: ColoredPolygon[] = []
    const edges : number[] = []
    const marks : ColoredDisc[] = []
    for (const [top, last] of [[PLAYED_TOP, 11], [PLAYS_TOP, 12]] as const) {
      for (let note = 0; note <= last; note += 1) {
        const key = keyRect(note, top)
        if (key.black) continue
        const shape = keyShape(key)
        whites.push({
          points: shape,
          z     : 0.02,
          color : this.fillOf(note, top)
        })
        edges.push(...closedLine(shape, 0.025))
        const lit  = top === PLAYED_TOP || this.inScale(note)
        base.label(PITCH_NAMES[note % 12], lit ? palette.panel : palette.label, key.centre, key.y - key.h + CELL_H * 0.78, SMALL)
      }
    }
    for (const landing of this.landings) {
      if (!landing.moved) continue
      const key = keyRect(landing.from, PLAYED_TOP)
      marks.push({
        x     : key.centre,
        y     : key.y - key.h - 0.32,
        radius: 0.1,
        z     : 0.04,
        color : colors.moved
      })
    }
    base.polygons(whites, 1, 1)
    base.lines(edges, colors.edge, 0.8, 2)
    base.polygons(this.blackKeys(), 1, 3)
    base.discs(marks, 1, 4)

    // Detunes, under the keys the M8 plays.
    for (let note = 0; note < 12; note += 1) {
      const offset = this.landings.find((landing) => landing.to % 12 === note)?.offset ?? 0
      if (offset && this.inScale(note)) base.label(detuneText(offset), palette.transpose, keyRect(note, PLAYS_TOP).centre, PLAYS_TOP - KEY_H - 0.12, SMALL)
    }

    // A curve from each played note to the note the M8 plays, over the keys, a dot at each end.
    const still: number[] = []
    const moved: number[] = []
    const ends : ColoredDisc[] = []
    for (const landing of this.landings) {
      const curve = this.curveOf(landing)
      ;(landing.moved ? moved : still).push(...polyline(curve, 0.06))
      for (const end of [curve[0], curve[curve.length - 1]]) ends.push({
        x     : end.x,
        y     : end.y,
        radius: 0.07,
        z     : 0.07,
        color : landing.moved ? colors.moved : colors.link
      })
    }
    base.lines(still, colors.link, 0.85, 5)
    base.lines(moved, colors.moved, 1, 6)
    base.discs(ends, 1, 7)

    this.drawNeck()
  }

  /**
   * The black keys of both keyboards (drawn again over a hovered white key), those the M8
   * plays filled inside a dark edge.
   */
  private blackKeys(): ColoredPolygon[] {
    const colors = this.colors
    const out    : ColoredPolygon[] = []
    for (const [top, last] of [[PLAYED_TOP, 11], [PLAYS_TOP, 12]] as const) {
      for (let note = 0; note <= last; note += 1) {
        const key = keyRect(note, top)
        if (!key.black) continue
        out.push({
          points: keyShape(key, 0.04),
          z     : 0.03,
          color : colors.edge
        }, {
          points: keyShape(key),
          z     : 0.032,
          color : colors.black
        })
        if (top === PLAYS_TOP && this.inScale(note)) out.push({
          points: keyShape(key, -0.1),
          z     : 0.035,
          color : this.fillOf(note, top)
        })
      }
    }
    return out
  }

  /** From near the bottom of the key played to near the top of the key the M8 plays. */
  private curveOf(landing: ScaleLanding): BoardPoint[] {
    const from = keyRect(landing.from, PLAYED_TOP)
    const to   = keyRect(landing.to, PLAYS_TOP)
    return sCurve(from.centre, from.y - from.h + LINK_INSET, to.centre, to.y - LINK_INSET)
  }

  /** A guitar neck to fret 12, the high string on top as tablature draws it, the scale's notes on it. */
  private drawNeck(): void {
    const { base, palette } = this
    const colors            = this.colors
    const neckX             = OPEN_W
    const neckW             = DRAWING_W - OPEN_W
    const fretW             = neckW / FRETS
    const bottom            = NECK_TOP - (GUITAR_STRINGS.length - 1) * STRING_GAP
    const xOfFret           = (fret: number) => (fret === 0 ? OPEN_W * 0.62 : neckX + (fret - 0.5) * fretW)
    const yOfString         = (string: number) => NECK_TOP - string * STRING_GAP
    base.label('ON A GUITAR', palette.label, 0, NECK_TOP + CELL_H * 1.25, CAPTION, 'left')
    base.rects([{
      x    : neckX - 0.06,
      y    : NECK_TOP + 0.25,
      w    : 0.12,
      h    : NECK_TOP - bottom + 0.5,
      z    : 0.02,
      color: palette.label
    }], 1, 1)
    const frets: number[] = []
    for (let fret = 1; fret <= FRETS; fret += 1) frets.push(neckX + fret * fretW, NECK_TOP + 0.25, 0.03, neckX + fret * fretW, bottom - 0.25, 0.03)
    const strings: number[] = []
    for (let string = 0; string < GUITAR_STRINGS.length; string += 1) strings.push(OPEN_W * 0.4, yOfString(string), 0.03, neckX + neckW, yOfString(string), 0.03)
    base.lines(frets, colors.edge, 0.9, 1)
    base.lines(strings, colors.link, 0.9, 2)
    for (const fret of FRET_INLAYS) base.label(fret === 12 ? '12' : String(fret), palette.empty, xOfFret(fret), bottom - 0.3, SMALL)
    GUITAR_STRINGS.forEach((pitch, string) => {
      base.label(PITCH_NAMES[pitch], palette.label, 0, yOfString(string) + CELL_H * 0.24, SMALL * 0.9, 'left')
    })
    const radius = Math.min(fretW, STRING_GAP) * 0.3
    base.discs(fretNotes(this.scale, FRETS).map((note) => ({
      x    : xOfFret(note.fret),
      y    : yOfString(note.string),
      radius,
      z    : 0.05,
      color: note.root ? colors.root : colors.on
    })), 1, 3)
  }

  /** The hover layer: the keys and curves of the key under the pointer, and what it means. */
  private drawGlow(): void {
    const { glow, palette, hovered } = this
    glow.clear()
    const colors                     = this.colors
    if (!hovered) {
      glow.label('HOVER A KEY TO FOLLOW IT', palette.empty, 0, INFO_Y, CAPTION, 'left')
      return
    }
    const landings = hovered.keyboard === 'played' ? [this.landings[hovered.note]] : this.landings.filter((landing) => landing.to === hovered.note)
    const marks    : ColoredPolygon[] = []
    const onBlack  : ColoredPolygon[] = []
    const mark     = (note: number, top: number) => {
      const key = keyRect(note, top)
      ;(key.black ? onBlack : marks).push({
        points: keyShape(key),
        z     : 0.05,
        color : colors.hover
      })
    }
    if (hovered.keyboard === 'plays') mark(hovered.note, PLAYS_TOP)
    const discs = landings.flatMap((landing) => {
      mark(landing.from, PLAYED_TOP)
      if (hovered.keyboard === 'played') mark(landing.to, PLAYS_TOP)
      return thickLine(this.curveOf(landing), 0.07, colors.hover)
    })
    // White keys lit under the black keys, the black keys lit over them.
    glow.polygons(marks, 0.5, 4)
    if (marks.length) glow.polygons(this.blackKeys(), 1, 5)
    glow.polygons(onBlack, 0.65, 6)
    glow.discs(discs, 1, 7)
    glow.label(this.describe(hovered, landings), palette.hover, 0, INFO_Y, CAPTION, 'left')
  }

  private describe(hovered: HoveredKey, landings: ScaleLanding[]): string {
    const name = (note: number) => `${PITCH_NAMES[note % 12]}${note >= 12 ? ' ABOVE' : ''}`
    if (hovered.keyboard === 'played') {
      const [landing] = landings
      const detune    = landing.offset ? `, DETUNED ${detuneText(landing.offset)}` : ''
      return landing.moved ? `${name(landing.from)} IS OUT OF THE SCALE: IT PLAYS ${name(landing.to)}${detune}` : `${name(landing.from)} PLAYS AS IS${detune}`
    }
    if (!landings.length) return `${name(hovered.note)} IS NOT IN THE SCALE: NOTHING PLAYS IT`
    return `${name(hovered.note)} IS PLAYED BY ${landings.map((landing) => PITCH_NAMES[landing.from]).join(' ')}`
  }

  /** The key under a point: a black key over the white ones. */
  private keyAt(point: BoardPoint): HoveredKey | null {
    for (const [keyboard, top, last] of [['played', PLAYED_TOP, 11], ['plays', PLAYS_TOP, 12]] as const) {
      if (point.y > top || point.y < top - KEY_H) continue
      const notes = Array.from({ length: last + 1 }, (_, note) => note)
      for (const black of [true, false]) {
        for (const note of notes) {
          const key = keyRect(note, top)
          if (key.black === black && point.x >= key.x && point.x <= key.x + key.w && point.y >= key.y - key.h) return {
            keyboard,
            note
          }
        }
      }
    }
    return null
  }
}
