// A folded line's mini scroll: while the song is folded (the M8's selection mode, or key G) and a
// track plays rows that a line stands for, that line shows the row playing instead of its first
// row, scrolling up a row at each step as the playhead goes. The line's rows are text strips,
// built once, drawn in the line's fold segment and cut to one row (troika's clipRect); the line's
// own text block hides meanwhile (see covers). The chain number stands still, and the phrase
// number moves only as the next phrase comes; the notes and the wall's steps scroll.

import type { Object3D } from 'three'
import type { Text } from 'troika-three-text'
import { repeatLanes } from '../../model/music/repeats'
import { ROWS_PER_PHRASE } from '../../model/song'
import type { PhraseInstance } from '../../model/timeline'
import { CHAR_W, NOTE_COL, PHRASE_COL, ROW_H, type SongLayout, type TrackLayout } from '../layout'
import { makeText, RichText } from '../text'
import type { TrackTextBuilder } from './trackText'

/** Where the strip's text sits in front of its segment, as the text blocks do. */
const TEXT_Z      = 0.01
/** Wide enough for every column of a strip (local x): the clip only cuts rows. */
const CLIP_WIDTH  = 200
/** Below this a strip is not drawn. */
const MIN_OPACITY = 0.01

/** What the ticker needs of its track view. */
export interface TickerHost {
  layout(): SongLayout
  track(): TrackLayout
  text(): TrackTextBuilder
  /** The fold groups a timeline row's front and wall text are drawn in. */
  frontAt(row: number): Object3D
  sideAt(row: number): Object3D
  /** x of the wall's text in its group (the front's is 0). */
  sideX: number
  /** A strip finished laying out (to redraw). */
  onReady(): void
}

/** One strip of text: a line's rows, front or wall. */
class Strip {
  private text   : Text | null = null
  private key    = ''
  private ready  = false
  private parent : Object3D | null = null

  constructor(private readonly onReady: () => void) {}

  /** Shows the strip `key` (built by `build` when new) at the line's top `y`, scrolled `offset` rows. */
  show(key: string, parent: Object3D, x: number, y: number, offset: number, opacity: number, build: () => RichText): void {
    if (key !== this.key || parent !== this.parent) {
      this.dispose()
      const text       = makeText(build())
      text.renderOrder = 2
      text.visible     = false
      parent.add(text)
      this.text   = text
      this.key    = key
      this.parent = parent
      text.sync(() => {
        if (this.text !== text) return
        this.ready = true
        this.onReady()
      })
    }
    const text = this.text
    if (!text) return
    const scroll     = offset * ROW_H
    text.position.set(x, y + scroll, TEXT_Z)
    text.clipRect    = [-1, -scroll - ROW_H, CLIP_WIDTH, -scroll]
    text.fillOpacity = opacity
    text.visible     = this.ready && opacity > MIN_OPACITY
  }

  /** True while the strip is drawn (its line's own text should hide). */
  get shown(): boolean {
    return this.text?.visible ?? false
  }

  hide(): void {
    if (this.text) this.text.visible = false
  }

  dispose(): void {
    if (this.text) {
      this.text.removeFromParent()
      this.text.dispose()
    }
    this.text   = null
    this.key    = ''
    this.ready  = false
    this.parent = null
  }
}

export class FoldTicker {
  /** The front: the chain number, the phrase numbers (a row each), the notes; and the wall's steps. */
  private readonly chain   : Strip
  private readonly phrases : Strip
  private readonly front   : Strip
  private readonly side    : Strip
  /** The keys of the text blocks of the line scrolling (its first row), front and wall. */
  private covered          : [string, string] | null = null
  /** Bumped when the track is drawn from another layout, so the strips are built again. */
  private generation       = 0

  constructor(private readonly host: TickerHost) {
    this.chain   = new Strip(() => host.onReady())
    this.phrases = new Strip(() => host.onReady())
    this.front   = new Strip(() => host.onReady())
    this.side    = new Strip(() => host.onReady())
  }

  /**
   * Scrolls the folded line the playhead is on to the row playing (`position` in timeline rows,
   * null when the track does not play); `front` and `side` are how much the front and the wall
   * show (0 hides that strip). Returns true when what it covers changed.
   */
  update(position: number | null, front: number, side: number): boolean {
    const before = this.covered?.[0] ?? null
    const line   = position == null ? null : this.host.layout().fold.foldedLine(Math.floor(position))
    const on     = line ? this.instancesOn(line.firstRow, line.lastRow) : []
    const first  = on[0]
    if (!line || position == null || !first) {
      this.hide()
      return before !== null
    }
    const layout = this.host.layout()
    const offset = Math.min(Math.max(position - line.firstRow, 0), line.lastRow - line.firstRow)
    const y      = layout.flatRowY(line.firstRow)
    const key    = `${this.generation}:${line.firstRow}:${line.lastRow}`
    const parent = this.host.frontAt(line.firstRow)
    this.chain.show(`c:${key}`, parent, 0, y, 0, front, () => this.host.text().chainLabel(first.chain))
    this.phrases.show(`p:${key}`, parent, PHRASE_COL * CHAR_W, y, phraseOffset(on, position), front, () => this.host.text().phraseLabels(on))
    this.front.show(`f:${key}`, parent, NOTE_COL * CHAR_W, y, offset, front, () => this.frontStrip(line.firstRow, line.lastRow))
    this.side.show(`w:${key}`, this.host.sideAt(line.firstRow), this.host.sideX, y, offset, side, () => this.sideStrip(line.firstRow, line.lastRow))
    this.covered = [`f:${first.key}:0`, `w:${first.key}:0`]
    return before !== this.covered[0]
  }

  /** True when a text block is the first row of the line scrolling, drawn by the strip instead. */
  covers(key: string): boolean {
    if (!this.covered) return false
    return (key === this.covered[0] && this.chain.shown && this.phrases.shown && this.front.shown) || (key === this.covered[1] && this.side.shown)
  }

  /** The track is drawn from another layout: its strips are built again. */
  relink(): void {
    this.generation += 1
  }

  dispose(): void {
    this.chain.dispose()
    this.phrases.dispose()
    this.front.dispose()
    this.side.dispose()
    this.covered = null
  }

  private hide(): void {
    this.chain.hide()
    this.phrases.hide()
    this.front.hide()
    this.side.hide()
    this.covered = null
  }

  /** The track's phrase instances on timeline rows first to last, in order. */
  private instancesOn(first: number, last: number): PhraseInstance[] {
    return this.host.track().instances.filter((instance) => instance.row >= first && instance.row <= last).sort((a, b) => a.row - b.row)
  }

  /** The line's notes and instruments, a row per timeline row from `first` (empty where no phrase plays). */
  private frontStrip(first: number, last: number): RichText {
    return this.strip(first, last, (instance) => this.host.text().frontText(instance, 0, undefined, true))
  }

  /** The line's rows for the wall: velocity, instrument and FX. */
  private sideStrip(first: number, last: number): RichText {
    const layout = this.host.layout()
    const lanes  = repeatLanes(layout.song)
    return this.strip(first, last, (instance) => this.host.text().sideText(layout.model.phrases[instance.phrase]?.steps, lanes.get(instance.key)))
  }

  private strip(first: number, last: number, rows: (instance: PhraseInstance) => RichText): RichText {
    const rich = new RichText()
    let row    = first
    for (const instance of this.instancesOn(first, last)) {
      for (; row < instance.row; row += 1) rich.newLine()
      rich.append(rows(instance))
      row = instance.row + ROWS_PER_PHRASE - 1
      if (row < last) {
        rich.newLine()
        row += 1
      }
    }
    return rich
  }
}

/**
 * Rows the phrase numbers (one row per instance on the line, see phraseLabels) are scrolled at
 * `position`: still on the phrase playing, moving to the next one only through the last step of
 * a phrase that the next follows straight on.
 */
export function phraseOffset(instances: readonly PhraseInstance[], position: number): number {
  let index = 0
  while (index + 1 < instances.length && instances[index + 1].row <= Math.floor(position)) index += 1
  const instance = instances[index]
  const next     = instances[index + 1]
  const last     = instance.row + ROWS_PER_PHRASE - 1
  if (next && next.row === last + 1 && position >= last) return index + Math.min(position - last, 1)
  return index
}
