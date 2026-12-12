import { describe, expect, test } from 'bun:test'
import type { M8Screen } from '@yam8d/m8-sdk'
import { DeviceCursor } from '../src/app/deviceCursor'
import { type DeviceFocus, deviceFocus } from '../src/m8/screen/liveScreen'
import { readChainMarks, viewChainPosition, viewOf } from '../src/m8/screen/screenReader'
import { phraseScreen } from '../src/model/screens'
import type { Selection } from '../src/model/selection'
import { emptyModel, emptyStep, ROWS_PER_PHRASE } from '../src/model/song'
import { buildSongContext } from '../src/model/songContext'
import { SongLayout } from '../src/scene/layout'
import { FakeM8 } from './fakeM8'

// Track 1 plays chain 00 on song rows 0 and 1: phrases 05, 06, 05, 05 (05 three times), then
// chain 02 on row 2: phrase 06. Track 2 plays chain 01 on song row 0: phrases 06, 05.
const song   = emptyModel('demo')
const phrase = (id: number) => ({
  id,
  steps: Array.from({ length: ROWS_PER_PHRASE }, emptyStep)
})
const chain  = (id: number, phrases: number[]) => ({
  id,
  rows: Array.from({ length: 16 }, (_, row) => ({
    phrase   : phrases[row] ?? null,
    transpose: 0
  }))
})
song.phrases = {
  5: phrase(5),
  6: phrase(6)
}
song.chains  = {
  0: chain(0, [5, 6, 5, 5]),
  1: chain(1, [6, 5]),
  2: chain(2, [6])
}
song.song    = [
  [0, 1, null, null, null, null, null, null],
  [0, null, null, null, null, null, null, null],
  [2, null, null, null, null, null, null, null],
]

const screenOf = (lines: string[]): M8Screen => ({
  width : 40,
  height: 24,
  lines
})
const focus    = (view: DeviceFocus['view'], id: number | null, row: number, column: string, chainMarks: number[] = []): DeviceFocus => ({
  view,
  id,
  row,
  column,
  cursor: null,
  chainMarks,
  block : null
})

describe('the chain position of a Phrase view', () => {
  test("is a row with a '<' in the margin; a song playing adds one on the chain row playing", () => {
    expect(readChainMarks(viewOf(screenOf(phraseScreen(song.phrases[5], 2))))).toEqual([2])
    expect(readChainMarks(viewOf(screenOf(phraseScreen(song.phrases[5]))))).toEqual([])
    expect(readChainMarks(viewOf(screenOf(phraseScreen(song.phrases[5], 2, 7))))).toEqual([2, 7])
  })

  test('of two marks, is the one known, the nearer to it after a key, or the one that stayed', () => {
    expect(viewChainPosition([3], null)).toBe(3)
    expect(viewChainPosition([3, 5], 3)).toBe(3)
    // Option+Down from 3 while row 5 plays.
    expect(viewChainPosition([4, 5], 3, [3, 5])).toBe(4)
    // Option+Down from 3 while row 2 plays: as near as the playing one, but the one that moved.
    expect(viewChainPosition([2, 4], 3, [2, 3])).toBe(4)
    // Not known (a reload while the song plays): the one that stayed as the other moved on.
    expect(viewChainPosition([3, 4], null, [])).toBeNull()
    expect(viewChainPosition([3, 5], null, [3, 4])).toBe(3)
  })

  test('is read with the cursor on the M8, also on the marked row', async () => {
    const fake = new FakeM8(song)
    fake.view  = 'song'
    await fake.press(['shift', 'right'])
    await fake.press(['down'])
    await fake.press(['down'])
    await fake.press(['shift', 'right'])
    const first = deviceFocus(await fake.getState(), await fake.getScreen())
    expect(first).toMatchObject({
      view      : 'phrase',
      id        : 5,
      row       : 0,
      chainMarks: [2]
    })
    await fake.press(['opt', 'down'])
    await fake.press(['down'])
    await fake.press(['down'])
    await fake.press(['down'])
    const next = deviceFocus(await fake.getState(), await fake.getScreen())
    expect(next).toMatchObject({
      view      : 'phrase',
      id        : 5,
      row       : 3,
      column    : 'note',
      chainMarks: [3]
    })
    expect(fake.forbidden).toEqual([])
  })
})

describe('the M8 cursor on a phrase played more than once in its chain', () => {
  const layout = new SongLayout(buildSongContext(song))
  const placed = (cursor: DeviceCursor, at: DeviceFocus) => cursor.preferred(cursor.placesOf(layout.song, layout.tracks, at))

  test('before any Song view, a chain in one song cell gives the song row and track', () => {
    const cursor = new DeviceCursor()
    placed(cursor, focus('chain', 1, 1, 'phrase'))
    expect(cursor.songContext).toEqual({
      songRow: 0,
      track  : 1
    })
    // Chain 00 is on two song rows: no telling which.
    const other = new DeviceCursor()
    placed(other, focus('chain', 0, 0, 'phrase'))
    expect(other.songContext).toBeNull()
  })

  test('before any Song view, stays near the place followed last rather than jumping to the first use', () => {
    // Track 1 plays chain 0D (phrase 03) on song rows 1 and 2; track 2 plays phrase 02 on song rows 0 and 1.
    const other   = emptyModel('demo')
    other.phrases = {
      2: phrase(2),
      3: phrase(3)
    }
    other.chains  = {
      11: chain(0x0b, [2]),
      12: chain(0x0c, [2]),
      13: chain(0x0d, [3])
    }
    other.song    = [
      [null, 0x0b, null, null, null, null, null, null],
      [0x0d, 0x0c, null, null, null, null, null, null],
      [0x0d, null, null, null, null, null, null, null],
    ]
    const layout  = new SongLayout(buildSongContext(other))
    const at      = (cursor: DeviceCursor, where: DeviceFocus) => cursor.preferred(cursor.placesOf(layout.song, layout.tracks, where))
    // Alone, phrase 02 is shown at its first use, song row 0.
    expect(at(new DeviceCursor(), focus('phrase', 2, 0, 'note', [0]))).toMatchObject({ instance: { songRow: 0 } })
    // Chain 0D is on two song rows: no context, the first (row 1) is shown and kept as a guess.
    const cursor  = new DeviceCursor()
    expect(at(cursor, focus('chain', 0x0d, 0, 'phrase'))).toMatchObject({ instance: { songRow: 1 } })
    expect(cursor.songContext).toBeNull()
    // Option+Right on the Phrase view: track 2 beside it on song row 1, not the first use on row 0.
    expect(at(cursor, focus('phrase', 2, 0, 'note', [0]))).toMatchObject({
      instance: {
        songRow: 1,
        track  : 1
      }
    })
  })

  test("follows the repeat the '<' marks, in the song cell the M8 came from", () => {
    const cursor = new DeviceCursor()
    placed(cursor, focus('song', null, 1, 'track1'))
    for (const chainRow of [3, 2, 0]) {
      expect(placed(cursor, focus('phrase', 5, 7, 'note', [chainRow]))).toMatchObject({
        kind    : 'step',
        step    : 7,
        instance: {
          songRow: 1,
          track  : 0,
          chainRow
        }
      })
    }
  })

  test('follows the M8 to another track, and keeps that track', () => {
    const cursor = new DeviceCursor()
    placed(cursor, focus('song', null, 0, 'track1'))
    // Option+Right on the Phrase view: track 2's chain 01, phrase 05 at its row 1.
    expect(placed(cursor, focus('phrase', 5, 4, 'note', [1]))).toMatchObject({
      instance: {
        songRow : 0,
        track   : 1,
        chainRow: 1
      }
    })
    expect(cursor.songContext).toEqual({
      songRow: 0,
      track  : 1
    })
    // Option+Left back to track 1, its Chain view on row 2, then a Phrase view without a '<'.
    expect(placed(cursor, focus('chain', 0, 2, 'phrase'))).toMatchObject({
      instance: {
        songRow : 0,
        track   : 0,
        chainRow: 2
      }
    })
    expect(placed(cursor, focus('phrase', 5, 9, 'note'))).toMatchObject({
      step    : 9,
      instance: {
        songRow : 0,
        track   : 0,
        chainRow: 2
      }
    })
  })

  test('follows a table or an instrument on the track the M8 came from, else the nearest', () => {
    const cursor = new DeviceCursor()
    const panel  = (track: number): Selection => ({
      kind      : 'instrument',
      instrument: 3,
      table     : 3,
      track
    })
    const places = [panel(0), panel(2), panel(5)]
    // No Song view seen yet: the first.
    expect(cursor.preferred(places)).toBe(places[0])
    placed(cursor, focus('song', null, 0, 'track6'))
    expect(cursor.preferred(places)).toBe(places[2])
    placed(cursor, focus('song', null, 0, 'track2'))
    expect(cursor.preferred(places)).toBe(places[0])
    placed(cursor, focus('song', null, 0, 'track4'))
    expect(cursor.preferred(places)).toBe(places[1])
    // Following an instrument leaves the song context alone.
    expect(cursor.songContext).toEqual({
      songRow: 0,
      track  : 3
    })
  })

  test("follows the M8 down the song from a Chain view (Option+Down), and keeps that row", () => {
    const cursor = new DeviceCursor()
    placed(cursor, focus('song', null, 0, 'track1'))
    expect(placed(cursor, focus('chain', 2, 0, 'phrase'))).toMatchObject({
      instance: {
        songRow: 2,
        track  : 0
      }
    })
    // Phrase 06 at chain row 0 is also track 2's on song row 0: the context says row 2.
    expect(placed(cursor, focus('phrase', 6, 0, 'note', [0]))).toMatchObject({
      instance: {
        songRow : 2,
        track   : 0,
        chainRow: 0
      }
    })
  })
})

describe('the block the M8 selects (Shift+Option)', () => {
  const layout = new SongLayout(buildSongContext(song))
  const block  = (at: DeviceFocus, left: number, right: number, rows: number): Selection[] => {
    const cursor = new DeviceCursor()
    const within = {
      ...at,
      block: {
        left,
        right,
        rows
      }
    }
    return cursor.blockOf(layout.song, cursor.placesOf(layout.song, layout.tracks, within), within)
  }

  test('on a Phrase view, covers its steps and columns in every place the phrase plays', () => {
    // Phrase 06 plays four times (chain 00 on two song rows, chains 01 and 02). Notes and velocities (x 2 and 6) of steps 4 to 6.
    const cells = block(focus('phrase', 6, 4, 'note'), 2, 8, 3)
    expect(cells.length).toBe(4 * 3 * 2)
    const first = cells.filter((cell) => cell.kind === 'step' && cell.instance.key === (cells[0] as { instance: { key: string } }).instance.key)
    expect(first.map((cell) => (cell.kind === 'step' ? `${cell.step}${cell.column}` : ''))).toEqual(['4note', '4vel', '5note', '5vel', '6note', '6vel'])
    // It stops at the phrase's last step.
    expect(block(focus('phrase', 6, 14, 'note'), 2, 5, 4).length).toBe(4 * 2)
  })

  test('on a Song view, covers the cells of the tracks and rows it spans, the empty ones too', () => {
    // Tracks 1 and 2 (x 3 and 6), song rows 0 and 1: track 2 has no chain on row 1.
    const cells = block(focus('song', null, 0, 'track1'), 3, 8, 2)
    expect(cells.map((cell) => (cell.kind === 'chain' ? [cell.instance.songRow, cell.instance.track, cell.view] : cell.kind === 'songCell' ? [cell.songRow, cell.track, 'empty'] : null))).toEqual([
      [0, 0, 'song'],
      [0, 1, 'song'],
      [1, 0, 'song'],
      [1, 1, 'empty']
    ])
  })

  test('on a Chain view, covers its rows in the song cell; out of selection mode, nothing', () => {
    const cursor = new DeviceCursor()
    cursor.placesOf(layout.song, layout.tracks, focus('song', null, 0, 'track1'))
    const cells  = block(focus('chain', 0, 1, 'phrase'), 2, 7, 2)
    expect(cells.every((cell) => cell.kind === 'chain' && cell.view === 'chain')).toBe(true)
    expect(new Set(cells.map((cell) => (cell.kind === 'chain' ? cell.instance.chainRow : -1)))).toEqual(new Set([1, 2]))
    expect(cursor.blockOf(layout.song, [], focus('chain', 0, 1, 'phrase'))).toEqual([])
  })
})

describe('the M8 cursor on an empty song cell', () => {
  const layout = new SongLayout(buildSongContext(song))

  test('is a place: a cell with no chain, in the song or past its end', () => {
    const cursor = new DeviceCursor()
    expect(cursor.placesOf(layout.song, layout.tracks, focus('song', null, 1, 'track2'))).toEqual([{
      kind   : 'songCell',
      songRow: 1,
      track  : 1,
      chain  : null
    }])
    expect(cursor.placesOf(layout.song, layout.tracks, focus('song', null, 0x12, 'track8'))).toEqual([{
      kind   : 'songCell',
      songRow: 0x12,
      track  : 7,
      chain  : null
    }])
    expect(cursor.songContext).toEqual({
      songRow: 0x12,
      track  : 7
    })
  })

  test('in a new song, and on a new chain entered there: the song cell', () => {
    const fresh  = emptyModel('device')
    const empty  = buildSongContext(fresh)
    const cursor = new DeviceCursor()
    expect(cursor.placesOf(empty, [], focus('song', null, 3, 'track1'))).toEqual([{
      kind   : 'songCell',
      songRow: 3,
      track  : 0,
      chain  : null
    }])
    // Chain 00 typed in that cell, still with no phrases: the Song view and its Chain view mark the cell.
    fresh.song[3]   = [0, null, null, null, null, null, null, null]
    fresh.chains[0] = chain(0, [])
    const typed     = buildSongContext(fresh)
    const cell      : Selection = {
      kind   : 'songCell',
      songRow: 3,
      track  : 0,
      chain  : 0
    }
    expect(cursor.placesOf(typed, [], focus('song', null, 3, 'track1'))).toEqual([cell])
    expect(cursor.placesOf(typed, [], focus('chain', 0, 0, 'phrase'))).toEqual([cell])
    expect(cursor.preferred([cell])).toEqual(cell)
  })
})
