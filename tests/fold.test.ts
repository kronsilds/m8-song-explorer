import { describe, expect, test } from 'bun:test'
import { foldForSelection } from '../src/app/liveSync'
import type { DeviceFocus } from '../src/m8/screen/liveScreen'
import { demoSong } from '../src/model/demo'
import { buildSongContext } from '../src/model/songContext'
import { BAND_GAP, ROW_H, SongLayout } from '../src/scene/layout'
import { PlayheadView } from '../src/scene/markers/playheadView'
import { RichText } from '../src/scene/text'
import { phraseOffset } from '../src/scene/track/foldTicker'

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

describe('a folded line', () => {
  test("by 'song', stands for every row of its song row; by 'chain', for its phrase", () => {
    const layout = layoutOf()
    const bands  = layout.timeline.bands
    expect(layout.fold.foldedLine(bands[1].row + 5)).toBeNull()
    layout.fold.setGoal(new Map(bands.map((band) => [band.songRow, 'song'] as const)))
    layout.fold.step(0.05)
    // Still moving: no line yet.
    expect(layout.fold.foldedLine(bands[1].row + 5)).toBeNull()
    layout.fold.step(Number.POSITIVE_INFINITY)
    const whole = {
      firstRow: bands[1].row,
      lastRow : bands[2].row - 1
    }
    for (const row of [bands[1].row, bands[1].row + 5, bands[2].row - 1]) expect(layout.fold.foldedLine(row)).toMatchObject(whole)
    // From 'song' to 'chain' the song row opens, then folds again.
    layout.fold.setGoal(new Map([[1, 'chain']]))
    layout.fold.step(Number.POSITIVE_INFINITY)
    layout.fold.step(Number.POSITIVE_INFINITY)
    expect(layout.fold.foldedLine(bands[1].row + 16 + 9)).toMatchObject({
      firstRow: bands[1].row + 16,
      lastRow : bands[1].row + 31
    })
    expect(layout.fold.foldedLine(bands[2].row + 3)).toBeNull()
  })

  test('the panels its rows use stay on the wall, placed by the heights the rows are shown at', () => {
    const layout = layoutOf()
    const bands  = layout.timeline.bands
    layout.fold.setGoal(new Map(bands.map((band) => [band.songRow, 'song'] as const)))
    layout.fold.step(Number.POSITIVE_INFINITY)
    // A use that starts on a row folded away: it counts from its song row's line.
    const found  = layout.tracks
      .flatMap((track) => track.panels.flatMap((panel) => panel.spans.map((span) => ({
        panel,
        span
      }))))
      .find(({ span }) => bands.some((band, b) => b > 0 && span[0] > band.row && span[0] < band.row + band.length))
    expect(found).toBeDefined()
    if (!found) return
    const line   = layout.shownRowY(found.span[0])
    expect(layout.flatRowY(found.span[0])).toBeLessThan(line - 4 * ROW_H)
    const useY   = layout.nearestUseY(found.panel, line + ROW_H, line - ROW_H)
    expect(useY).toBeLessThanOrEqual(line + ROW_H)
    expect(useY).toBeGreaterThanOrEqual(line - ROW_H)
  })
})

describe('rich text', () => {
  test('appended text keeps its colours', () => {
    const rich = new RichText().add('AB', '#ff0000').append(new RichText().add('C', '#00ff00').add('D', '#0000ff'))
    expect(rich.text).toBe('ABCD')
    expect(Object.keys(rich.colorRanges).map(Number)).toEqual([0, 2, 3])
    rich.add('E', '#0000ff')
    expect(Object.keys(rich.colorRanges).map(Number)).toEqual([0, 2, 3, 4])
  })
})

describe("a folded line's phrase number", () => {
  const instance = (row: number, phrase: number) => ({
    key     : `0:1:${row}`,
    track   : 0,
    songRow : 1,
    chain   : 1,
    chainRow: (row - 64) / 16,
    phrase,
    row
  })
  const chain    = [instance(64, 5), instance(80, 6), instance(96, 7)]

  test('stands still through a phrase, and moves to the next only through its last step', () => {
    expect(phraseOffset(chain, 64)).toBe(0)
    expect(phraseOffset(chain, 70.5)).toBe(0)
    expect(phraseOffset(chain, 79)).toBe(0)
    expect(phraseOffset(chain, 79.25)).toBeCloseTo(0.25)
    expect(phraseOffset(chain, 80)).toBe(1)
    expect(phraseOffset(chain, 90)).toBe(1)
    // The last phrase of the line: nothing to move to.
    expect(phraseOffset(chain, 111.5)).toBe(2)
  })
})
