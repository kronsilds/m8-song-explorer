import { describe, expect, test } from 'bun:test'
import { foldForSelection } from '../src/app/liveSync'
import type { DeviceFocus } from '../src/m8/screen/liveScreen'
import { demoSong } from '../src/model/demo'
import { buildSongContext } from '../src/model/songContext'
import { BAND_GAP, ROW_H, SongLayout } from '../src/scene/layout'
import { PlayheadView } from '../src/scene/markers/playheadView'

const layoutOf = () => new SongLayout(buildSongContext(demoSong()))

describe('the song folded like an accordion', () => {
  test('unfolded, every row is where it is drawn flat', () => {
    const layout = layoutOf()
    for (const row of [0, 1, 15, 16, 17, 63, 64, 100]) expect(layout.rowY(row)).toBeCloseTo(layout.flatRowY(row))
    expect(layout.fold.active).toBe(false)
  })

  test("by 'song', each song row takes one line: the first phrase's head row", () => {
    const layout = layoutOf()
    const bands  = layout.timeline.bands
    layout.fold.setGoal(new Map(bands.map((band) => [band.songRow, 'song'] as const)))
    layout.fold.step(Number.POSITIVE_INFINITY)
    expect(layout.fold.amount).toBe(1)
    for (let b = 1; b < bands.length; b += 1) expect(layout.songRowY(b - 1) - layout.songRowY(b)).toBeCloseTo((bands[b - 1].length >= 16 ? ROW_H : bands[b - 1].length * ROW_H) + BAND_GAP)
    // The head of the first phrase faces the viewer; the rest of the song row is folded away.
    expect(layout.rowAtY(layout.songRowY(1) - ROW_H / 2)).toBe(bands[1].row)
    expect(layout.fold.rowAlpha(bands[1].row)).toBe(1)
    expect(layout.fold.rowAlpha(bands[1].row + 1)).toBe(0)
    expect(layout.fold.rowAlpha(bands[1].row + 16)).toBe(0)
  })

  test("by 'chain', each phrase of the song row takes one line; the other song rows stay open", () => {
    const layout = layoutOf()
    const band   = layout.timeline.bands[1]
    layout.fold.setGoal(new Map([[1, 'chain']]))
    layout.fold.step(Number.POSITIVE_INFINITY)
    for (let card = 1; card < band.length / 16; card += 1) expect(layout.rowY(band.row + (card - 1) * 16) - layout.rowY(band.row + card * 16)).toBeCloseTo(ROW_H)
    const next = layout.timeline.bands[2]
    expect(layout.rowY(next.row) - layout.rowY(next.row + 16)).toBeCloseTo(16 * ROW_H)
  })

  test('another way of folding unfolds first, and an edit keeps the fold', () => {
    const layout = layoutOf()
    layout.fold.setGoal(new Map([[0, 'song']]))
    layout.fold.step(Number.POSITIVE_INFINITY)
    layout.fold.setGoal(new Map([[0, 'chain']]))
    layout.fold.step(0.05)
    // Still folding by 'song', on its way back.
    expect(layout.songRowY(1)).toBeLessThan(layout.fold.frames[0].y)
    expect(layout.fold.amount).toBeLessThan(1)
    layout.fold.step(Number.POSITIVE_INFINITY)
    layout.fold.step(Number.POSITIVE_INFINITY)
    const next = layoutOf()
    next.fold.adopt(layout.fold)
    expect(next.rowY(16)).toBeCloseTo(layout.rowY(16))
  })
})

describe('the fold for the M8 selection mode', () => {
  const focus = (view: DeviceFocus['view'], selecting: boolean): DeviceFocus => ({
    view,
    id        : 0,
    row       : 0,
    column    : null,
    cursor    : null,
    chainMarks: [],
    block     : selecting ? {
      left : 0,
      right: 3,
      rows : 2
    } : null
  })

  test('folds every song row on the Song view, the chain entered on the Chain view, nothing otherwise', () => {
    expect([...foldForSelection(focus('song', true), null, 3)]).toEqual([[0, 'song'], [1, 'song'], [2, 'song']])
    expect([...foldForSelection(focus('chain', true), { songRow: 1 }, 3)]).toEqual([[1, 'chain']])
    expect(foldForSelection(focus('song', false), null, 3).size).toBe(0)
    expect(foldForSelection(focus('phrase', true), { songRow: 1 }, 3).size).toBe(0)
  })
})

describe('the playhead in a folded song', () => {
  test("stays on its song row's line, then jumps to the next song row's", () => {
    const layout = layoutOf()
    const bands  = layout.timeline.bands
    layout.fold.setGoal(new Map(bands.map((band) => [band.songRow, 'song'] as const)))
    layout.fold.step(Number.POSITIVE_INFINITY)
    const line = layout.songRowY(1)
    for (const row of [bands[1].row, bands[1].row + 5, bands[1].row + 20, bands[1].row + bands[1].length - 1]) {
      expect(PlayheadView.rowY(layout, row, 0)).toBeCloseTo(line)
      expect(PlayheadView.rowY(layout, row, 0.7)).toBeCloseTo(line)
    }
    expect(PlayheadView.rowY(layout, bands[2].row, 0)).toBeCloseTo(layout.songRowY(2))
  })

  test("by 'chain', on its phrase's line", () => {
    const layout = layoutOf()
    const band   = layout.timeline.bands[1]
    layout.fold.setGoal(new Map([[1, 'chain']]))
    layout.fold.step(Number.POSITIVE_INFINITY)
    expect(PlayheadView.rowY(layout, band.row + 16 + 9, 0.5)).toBeCloseTo(layout.rowY(band.row + 16))
    // Unfolded rows glide as before.
    const next = layout.timeline.bands[2].row
    expect(PlayheadView.rowY(layout, next + 3, 0.5)).toBeCloseTo((layout.rowY(next + 3) + layout.rowY(next + 4)) / 2)
  })
})
