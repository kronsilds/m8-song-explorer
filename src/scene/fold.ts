// The song folded like an accordion, to count song cells or chain rows in the M8's selection
// mode. Each phrase of a song row is cut in two: its first row (the head, with the chain and phrase
// labels) and the other fifteen (the body). Folding a song row by 'song' keeps the head of its
// first phrase facing the viewer and folds everything under it back into the depth, zigzag, each
// phrase turned the other way from the one before, so the song row takes one line. Folding it by
// 'chain' keeps every phrase's head facing and folds each body back under its own head: one line
// a phrase. What folds fades as it goes.
//
// The pieces are the same row ranges on every track (the song rows' bands are shared), so a
// segment is a range of timeline rows; its frame says where its top is, how it is turned and how
// much it shows. Things are drawn flat (unfolded) once and each segment's matrix moves them.

import { Matrix4, type Vector3 } from 'three'
import { EMPTY_BAND_ROWS, type SongBand } from '../model/timeline'
import { BAND_GAP, ROW_H } from './dimensions'
import { easeFactor } from './shapes'

/** How a song row folds: to one line ('song'), or one line per phrase ('chain'). */
export type FoldMode = 'song' | 'chain'

/** Rows of a phrase, and the rows of its body (all but the head). */
const PHRASE_ROWS   = 16
const BODY_ROWS     = PHRASE_ROWS - 1
/** How fast a fold moves toward its goal (per second), and when it is taken as there. */
const FOLD_RATE     = 6
const FOLD_SNAP     = 0.002
/** A segment this near to showing whole (or not at all) counts as settled (see foldedLine). */
const SETTLED_ALPHA = 0.01

export interface FoldSegment {
  index   : number
  /** Index of the song row's band; -1 for the tail (the empty rows past the end of the song). */
  band    : number
  /** Index of the phrase in its song row (its card); 0 for a band with no phrases. */
  card    : number
  kind    : 'head' | 'body' | 'tail'
  firstRow: number
  rows    : number
  /** Top of the segment drawn flat. */
  flatTop : number
}

/** Where a segment is now: its top (y, z), its turn about the x axis (positive: its bottom goes back), how much it shows. */
export interface FoldFrame {
  y    : number
  z    : number
  angle: number
  alpha: number
}

interface BandFold {
  amount  : number
  goal    : number
  mode    : FoldMode
  goalMode: FoldMode
}

export class SongFold {
  readonly segments            : FoldSegment[] = []
  readonly frames              : FoldFrame[] = []
  /** First segment of each band. */
  private readonly firstSegment: number[] = []
  private readonly bandFolds   : BandFold[]
  private readonly matrices    : Matrix4[] = []
  /** Top of the empty rows past the end of the song, drawn flat. */
  readonly flatEnd             : number

  constructor(
    private readonly bands: readonly SongBand[],
    /** Top of each band drawn flat. */
    private readonly bandTop: readonly number[],
  ) {
    bands.forEach((band, b) => {
      this.firstSegment.push(this.segments.length)
      const cards = band.length >= PHRASE_ROWS ? Math.floor(band.length / PHRASE_ROWS) : 0
      if (cards === 0) {
        this.addSegment(b, 0, 'head', band.row, band.length)
        return
      }
      for (let card = 0; card < cards; card += 1) {
        const top = band.row + card * PHRASE_ROWS
        this.addSegment(b, card, 'head', top, 1)
        this.addSegment(b, card, 'body', top + 1, BODY_ROWS)
      }
    })
    const last   = bands.length - 1
    this.flatEnd = last >= 0 ? bandTop[last] - bands[last].length * ROW_H - BAND_GAP : 0
    const rows   = last >= 0 ? bands[last].row + bands[last].length : 0
    this.segments.push({
      index   : this.segments.length,
      band    : -1,
      card    : 0,
      kind    : 'tail',
      firstRow: rows,
      rows    : Number.POSITIVE_INFINITY,
      flatTop : this.flatEnd
    })
    this.bandFolds = bands.map(() => ({
      amount  : 0,
      goal    : 0,
      mode    : 'song',
      goalMode: 'song'
    }))
    for (const segment of this.segments) {
      this.frames.push({
        y    : segment.flatTop,
        z    : 0,
        angle: 0,
        alpha: 1
      })
      this.matrices.push(new Matrix4())
    }
    this.place()
  }

  /** The segment of the tail: the empty rows past the end of the song. */
  get tail(): FoldSegment {
    return this.segments[this.segments.length - 1]
  }

  /** How folded the most folded song row is (0..1). */
  get amount(): number {
    return this.bandFolds.reduce((most, fold) => Math.max(most, fold.amount), 0)
  }

  /** Some song row is folded, or folding or unfolding. */
  get active(): boolean {
    return this.bandFolds.some((fold) => fold.amount > 0 || fold.goal > 0)
  }

  /** Takes the folds of an earlier layout of the same song (an edit made on the M8), song row by song row. */
  adopt(previous: SongFold): void {
    this.bandFolds.forEach((fold, b) => {
      const old = previous.bandFolds[b]
      if (old) Object.assign(fold, old)
    })
    this.place()
  }

  /** How each song row should fold (by band index); the others unfold. */
  setGoal(goal: ReadonlyMap<number, FoldMode>): void {
    this.bandFolds.forEach((fold, b) => {
      const mode = goal.get(b)
      fold.goal  = mode ? 1 : 0
      if (mode) fold.goalMode = mode
    })
  }

  /** Moves the folds toward their goals; true when anything moved. With `dt` Infinity they get there at once. */
  step(dt: number): boolean {
    let moved = false
    for (const fold of this.bandFolds) {
      // Another way of folding: unfold first, then fold the new way.
      if (fold.mode !== fold.goalMode && fold.amount === 0) fold.mode = fold.goalMode
      const goal = fold.mode === fold.goalMode ? fold.goal : 0
      if (fold.amount === goal) continue
      const next  = dt === Number.POSITIVE_INFINITY ? goal : fold.amount + (goal - fold.amount) * easeFactor(dt, FOLD_RATE)
      fold.amount = Math.abs(goal - next) < FOLD_SNAP ? goal : next
      if (fold.mode !== fold.goalMode && fold.amount === 0) fold.mode = fold.goalMode
      moved       = true
    }
    if (moved) this.place()
    return moved
  }

  /** The matrix taking a segment's flat drawing to where it is now. */
  matrix(segment: number): Matrix4 {
    return this.matrices[segment]
  }

  /** The segment of a timeline row (the tail past the end). */
  segmentOfRow(row: number): number {
    let low  = 0
    let high = this.segments.length - 1
    while (low < high) {
      const middle = (low + high + 1) >> 1
      if (this.segments[middle].firstRow <= row) low = middle
      else high = middle - 1
    }
    return low
  }

  /** The segment of a height of the flat drawing: the one it is in, or the band below it in a gap between song rows. */
  segmentOfFlatY(y: number): number {
    for (let i = 0; i < this.segments.length; i += 1) {
      const segment = this.segments[i]
      if (y > segment.flatTop - segment.rows * ROW_H) return i
    }
    return this.segments.length - 1
  }

  /** Top of a timeline row now. */
  rowY(row: number): number {
    const index   = this.segmentOfRow(row)
    const segment = this.segments[index]
    const frame   = this.frames[index]
    if (segment.kind === 'tail') return frame.y - (row - segment.firstRow) * ROW_H
    return frame.y - (row - segment.firstRow) * ROW_H * Math.cos(frame.angle)
  }

  /** Bottom of a timeline row now. */
  rowBottomY(row: number): number {
    const frame = this.frames[this.segmentOfRow(row)]
    return this.rowY(row) - ROW_H * Math.cos(frame.angle)
  }

  /** How much a timeline row shows (0..1). */
  rowAlpha(row: number): number {
    return this.frames[this.segmentOfRow(row)].alpha
  }

  /**
   * Top of the line a row is shown on: its own while it faces the viewer; folded away, the last
   * row of the nearest segment before it that shows whole (the song row's line, or its phrase's),
   * eased between the two while the fold moves.
   */
  shownRowY(row: number): number {
    const index = this.segmentOfRow(row)
    const alpha = this.frames[index].alpha
    const own   = this.rowY(row)
    if (alpha >= 1) return own
    let shown = index - 1
    while (shown >= 0 && this.frames[shown].alpha < 1) shown -= 1
    if (shown < 0) return own
    const segment = this.segments[shown]
    const line    = this.rowY(segment.firstRow + segment.rows - 1)
    return line + (own - line) * alpha
  }

  /**
   * Under a fold that has settled, the line a row is shown on (its segment) and the rows that line
   * stands for, first to last: a song row folded by 'song' is one line for all its rows, by
   * 'chain' one line per phrase. Null when the row is not under a fold or the fold still moves.
   */
  foldedLine(row: number): { segment: number; firstRow: number; lastRow: number } | null {
    const shown  = (index: number) => this.frames[index].alpha >= 1 - SETTLED_ALPHA
    const hidden = (index: number) => this.frames[index].alpha <= SETTLED_ALPHA
    let line     = this.segmentOfRow(row)
    if (this.segments[line].kind === 'tail') return null
    while (line >= 0 && !shown(line)) line -= 1
    if (line < 0) return null
    let end = line + 1
    while (this.segments[end].kind !== 'tail' && !shown(end)) {
      if (!hidden(end)) return null
      end += 1
    }
    if (end === line + 1) return null
    return {
      segment : line,
      firstRow: this.segments[line].firstRow,
      lastRow : this.segments[end].firstRow - 1
    }
  }

  /** Top of a song row now (its first line); past the end of the song, an empty row of the tail. */
  songRowY(songRow: number): number {
    if (songRow < this.bands.length) return this.frames[this.firstSegment[songRow]].y
    return this.frames[this.tail.index].y - (songRow - this.bands.length) * (EMPTY_BAND_ROWS * ROW_H + BAND_GAP)
  }

  /** The timeline row shown at height y, among the rows that face the viewer enough to be pointed at; null in a gap. */
  rowAtY(y: number): number | null {
    for (let i = 0; i < this.segments.length - 1; i += 1) {
      const segment = this.segments[i]
      const frame   = this.frames[i]
      const pitch   = ROW_H * Math.cos(frame.angle)
      if (pitch < ROW_H * 0.3 || frame.alpha < 0.3) continue
      if (y <= frame.y && y > frame.y - segment.rows * pitch) return segment.firstRow + Math.floor((frame.y - y) / pitch)
    }
    return null
  }

  /** A point of the flat drawing in segment `segment`, where it is now. */
  place3(segment: number, point: Vector3): Vector3 {
    return point.applyMatrix4(this.matrices[segment])
  }

  private addSegment(band: number, card: number, kind: 'head' | 'body', firstRow: number, rows: number): void {
    this.segments.push({
      index  : this.segments.length,
      band,
      card,
      kind,
      firstRow,
      rows,
      flatTop: this.bandTop[band] - (firstRow - this.bands[band].row) * ROW_H
    })
  }

  /** Works out every segment's frame and matrix from the folds, top to bottom. */
  private place(): void {
    let y = this.bands.length > 0 ? this.bandTop[0] : 0
    this.bands.forEach((band, b) => {
      const fold  = this.bandFolds[b]
      const theta = (fold.amount * Math.PI) / 2
      const fade  = 1 - fold.amount
      const first = this.firstSegment[b]
      const end   = b + 1 < this.bands.length ? this.firstSegment[b + 1] : this.segments.length - 1
      if (end - first === 1) {
        this.setFrame(first, y, 0, 0, 1)
        y -= band.length * ROW_H
      } else if (fold.mode === 'chain') {
        // Every phrase: its head facing, its body folded back under it.
        for (let i = first; i < end; i += 1) {
          const segment = this.segments[i]
          if (segment.kind === 'head') {
            this.setFrame(i, y, 0, 0, 1)
            y -= ROW_H
          } else {
            this.setFrame(i, y, 0, theta, fade)
            y -= segment.rows * ROW_H * Math.cos(theta)
          }
        }
      } else {
        // The first head facing; under it, the first body, then each whole phrase, turned one way then the other.
        this.setFrame(first, y, 0, 0, 1)
        let hingeY = y - ROW_H
        let hingeZ = 0
        let piece  = 0
        for (let i = first + 1; i < end; i += 1) {
          const segment = this.segments[i]
          if (segment.kind === 'head') piece += 1
          const angle   = piece % 2 === 0 ? theta : -theta
          this.setFrame(i, hingeY, hingeZ, angle, fade)
          hingeY -= segment.rows * ROW_H * Math.cos(angle)
          hingeZ -= segment.rows * ROW_H * Math.sin(angle)
        }
        y = hingeY
      }
      y -= BAND_GAP
    })
    this.setFrame(this.tail.index, this.bands.length > 0 ? y : this.flatEnd, 0, 0, 1)
  }

  private setFrame(index: number, y: number, z: number, angle: number, alpha: number): void {
    const frame = this.frames[index]
    frame.y     = y
    frame.z     = z
    frame.angle = angle
    frame.alpha = alpha
    this.matrices[index].makeTranslation(0, y, z).multiply(ROTATION.makeRotationX(angle)).multiply(SHIFT.makeTranslation(0, -this.segments[index].flatTop, 0))
  }
}

const ROTATION = new Matrix4()
const SHIFT    = new Matrix4()
