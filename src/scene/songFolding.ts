// The song folding like an accordion (see SongFold), for the world: what it folds to (the M8's
// selection mode, else the fold chosen by hand), moving it a frame on while the place followed
// or selected keeps its height on screen, moving what is drawn flat to where the fold puts it,
// and where text blocks are now and how much they show.

import type { Object3D } from 'three'
import type { Selection } from '../model/selection'
import type { SceneContent } from './content'
import type { FoldMode } from './fold'
import type { SongLayout } from './layout'
import type { TextBlock } from './text'
import { FoldGroups } from './track/foldedParts'

/** What the folding asks of the world. */
export interface FoldingHost {
  /** The place followed or selected: it keeps its height on screen while the song folds. */
  anchorPlace(): Selection | null
  /** Height of the view's centre: the row there stays put when nothing is followed or selected. */
  viewCentreY(): number
  /** Moves the view up (dy > 0) or down, where it goes and where it is now alike. */
  shiftView(dy: number): void
  /** The fold moved what is drawn: the world moves what it draws itself (rules between song rows, marks). */
  folded(layout: SongLayout): void
  invalidate(): void
}

export class SongFolding {
  /** The fold the M8's selection mode asks for (see setDeviceGoal), and the one chosen by hand (key G). */
  private deviceGoal: ReadonlyMap<number, FoldMode> = new Map()
  private hand      : FoldMode | null = null
  /** The spine's song row numbers, drawn flat in fold segments. */
  private spineParts: FoldGroups

  constructor(
    private readonly content: Readonly<SceneContent>,
    private readonly spine: Object3D,
    private readonly host: FoldingHost,
  ) {
    this.spineParts = new FoldGroups(spine)
  }

  /**
   * Folds each song row in `goal` (by song row number) to one line ('song') or one line per
   * phrase ('chain'); the others unfold. It moves over a few frames.
   */
  setDeviceGoal(goal: ReadonlyMap<number, FoldMode>): void {
    this.deviceGoal = goal
    this.applyGoal()
  }

  /** Key G: every song row to one line, then every phrase to one line, then unfolded. The M8's selection mode wins while it lasts. */
  cycleHand(): void {
    this.hand = this.hand == null ? 'song' : this.hand === 'song' ? 'chain' : null
    this.applyGoal()
  }

  /** Gives the layout (a new one too) the fold the M8 asks for, else the one chosen by hand. */
  applyGoal(): void {
    const layout = this.content.layout
    if (!layout) return
    const hand = this.hand
    const goal = this.deviceGoal.size > 0 || !hand ? this.deviceGoal : new Map(layout.timeline.bands.map((band) => [band.songRow, hand] as const))
    layout.fold.setGoal(goal)
    this.host.invalidate()
  }

  /** Moves the fold a frame on, keeping the place followed or selected where it is on screen (the rest folds around it); true while it moves. */
  step(dt: number): boolean {
    const layout = this.content.layout
    if (!layout?.fold.active) return false
    const anchor = this.anchor(layout)
    const before = anchor?.()
    if (!layout.fold.step(dt)) return false
    if (anchor && before != null) this.host.shiftView(anchor() - before)
    this.apply(layout)
    return true
  }

  /** Moves everything drawn flat to where the fold puts it (track views, spine), then what the world draws. */
  apply(layout: SongLayout): void {
    for (const view of this.content.trackViews) view.applyFold()
    this.spineParts.apply(layout.fold)
    this.host.folded(layout)
  }

  /** How much a block shows for the fold: its segment's share. */
  alphaOf(block: TextBlock): number {
    const layout = this.content.layout
    if (block.foldRow == null || !layout) return 1
    return layout.fold.frames[layout.fold.segmentOfRow(block.foldRow)].alpha
  }

  /** Where a block is now (see TextPool.extentOf): drawn flat in its segment, moved by the fold. */
  extentOf(block: TextBlock): [number, number] {
    const layout = this.content.layout
    if (block.foldRow == null || !layout) return [block.y, block.y - block.height]
    const index = layout.fold.segmentOfRow(block.foldRow)
    const frame = layout.fold.frames[index]
    const pitch = Math.cos(frame.angle)
    const top   = frame.y - (layout.fold.segments[index].flatTop - block.y) * pitch
    return [top, top - block.height * pitch]
  }

  /** The group of the spine a song row's number is drawn in. */
  spineAt(row: number): Object3D {
    const layout = this.content.layout
    return layout ? this.spineParts.at(layout.fold, row) : this.spine
  }

  /** The spine is drawn again (another layout): its fold groups start over. */
  resetSpine(): void {
    this.spineParts = new FoldGroups(this.spine)
  }

  /** The height that should stay on screen while the song folds: the place followed or selected, else the row at the view's centre. */
  private anchor(layout: SongLayout): (() => number) | null {
    const place = this.host.anchorPlace()
    switch (place?.kind) {
      case 'songCell':
        return () => layout.songRowY(place.songRow)
      case 'chain':
        return () => layout.rowY(place.instance.row)
      case 'step':
        return () => layout.rowY(place.instance.row + place.step)
      default: {
        const row = layout.rowAtY(this.host.viewCentreY())
        return row == null ? null : () => layout.rowY(row)
      }
    }
  }
}
