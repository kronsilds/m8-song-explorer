// Song cells no phrase plays from, while a place is on one (the M8 cursor on an empty Song view
// cell, as in a new song): song rows past the end of the song drawn as empty rows down to it,
// their numbers down the spine greyed like a blank song row and '--' in every track, and what a
// marked cell in the song holds written in it: '--', or a chain with no phrases yet. They are
// text blocks of the pool, so they show and hide with the rest of the song's text.

import type { Object3D } from 'three'
import { hex2 } from '../../model/hex'
import type { Palette } from '../../model/palette'
import type { Selection } from '../../model/selection'
import { CHAIN_COL, CHAR_W, PHRASE_COL, ROW_H, type SongLayout, SPINE_X } from '../layout'
import { RichText, type TextBlock } from '../text'
import type { TrackView } from '../track/trackView'

type SongCell = Extract<Selection, { kind: 'songCell' }>

export class EmptySongRows {
  /** What the blocks show, to tell when they change. */
  private shown          = ''
  private current        : TextBlock[] = []
  /** Blocks by key: one passed again as the same object keeps its text (see TextPool.setBlocks). */
  private readonly byKey = new Map<string, TextBlock>()

  constructor(
    /** The spine's group a song row's number is drawn in (it moves with the song's fold). */
    private readonly spineAt: (row: number) => Object3D,
    /** The colours now (a theme read or the screensaver's tint changes them without a new layout). */
    private readonly palette: () => Palette,
  ) {}

  /** The blocks drawn now. */
  get blocks(): readonly TextBlock[] {
    return this.current
  }

  /**
   * Draws the empty rows down to the lowest of `places` that is a song cell past the end of the
   * song, and the content of the song cells in the song; true when the blocks changed (the pool
   * then takes them, and the view's limits move).
   */
  update(layout: SongLayout, places: readonly Selection[], trackViews: readonly TrackView[]): boolean {
    const cells  = places.filter((place): place is SongCell => place.kind === 'songCell')
    layout.showEmptyRowsTo(cells.reduce((low, cell) => Math.max(low, cell.songRow), -1))
    // Past the end of the song every cell shows '--' already.
    const inSong = cells.filter((cell) => cell.songRow < layout.timeline.bands.length)
    const rows   = layout.emptyRows
    const key    = `${rows ? `${rows.from}-${rows.to}` : ''}|${inSong.map((cell) => `${cell.songRow}:${cell.track}:${cell.chain ?? ''}`).join(',')}`
    if (key === this.shown) return false
    this.shown   = key
    const blocks : TextBlock[] = []
    if (rows) {
      // Past the end of the song: drawn flat in the fold's tail, which moves up as the song folds.
      const tail = layout.fold.tail.firstRow
      for (let row = rows.from; row <= rows.to; row += 1) {
        const y = layout.flatSongRowY(row)
        blocks.push(this.block(`e:${row}`, () => ({
          key    : `e:${row}`,
          parent : this.spineAt(tail),
          foldRow: tail,
          x      : SPINE_X,
          y,
          height : ROW_H,
          layer  : 'static',
          track  : -1,
          build  : () => new RichText().add(hex2(row), this.palette().empty)
        })))
        for (const view of trackViews) {
          blocks.push(this.block(`e:${row}:${view.track.track}`, () => ({
            key    : `e:${row}:${view.track.track}`,
            parent : view.frontAt(tail),
            foldRow: tail,
            x      : CHAIN_COL * CHAR_W,
            y,
            height : ROW_H,
            layer  : 'front',
            track  : view.track.track,
            build  : () => new RichText().add('--', this.palette().empty)
          })))
        }
      }
    }
    for (const cell of inSong) {
      const view = trackViews[cell.track]
      if (!view) continue
      const id  = `c:${cell.songRow}:${cell.track}:${cell.chain ?? ''}`
      const row = layout.timeline.bands[cell.songRow]?.row ?? 0
      blocks.push(this.block(id, () => ({
        key    : id,
        parent : view.frontAt(row),
        foldRow: row,
        x      : CHAIN_COL * CHAR_W,
        y      : layout.flatSongRowY(cell.songRow),
        height : ROW_H,
        layer  : 'front',
        track  : cell.track,
        // As the Song view shows it: the chain, or '--'; a chain with no phrases has its phrase label empty.
        build  : () => {
          const { empty, chainLabel } = this.palette()
          const rich                  = new RichText().add(hex2(cell.chain), cell.chain == null ? empty : chainLabel)
          return cell.chain == null ? rich : rich.add(' '.repeat(PHRASE_COL - CHAIN_COL - 2), empty).add('--', empty)
        }
      })))
    }
    this.current = blocks
    return true
  }

  /** Forgets the blocks (a new layout or new track views come). */
  clear(): void {
    this.shown   = ''
    this.current = []
    this.byKey.clear()
  }

  private block(key: string, make: () => TextBlock): TextBlock {
    let block = this.byKey.get(key)
    if (!block) {
      block = make()
      this.byKey.set(key, block)
    }
    return block
  }
}
