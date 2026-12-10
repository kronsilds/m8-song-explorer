// The M8 screen board's data: when it shows, the screen read for it, and the drawings of a
// Scale view (where each note lands, keys, guitar neck) and a Groove view (its timeline).

import { expect, test } from 'bun:test'
import type { M8State } from '@yam8d/m8-sdk'
import { screenCursor, screenShot, wantsScreenBoard } from '../src/m8/screen/screenShot'
import { backgroundRuns, fretNotes, grooveTimeline, keyPlace, scaleLandings, screenBackground, screenRuns, tickSeconds } from '../src/model/deviceScreen'
import { grooveScreen, scaleScreen } from '../src/model/screens'
import type { Scale } from '../src/model/song'

const screen = (lines: string[]) => ({
  width : 40,
  height: 24,
  lines : lines.map((l) => l.toLowerCase())
})

const state = (x: number, y: number, text: string) => ({
  cursorPos      : {
    x,
    y
  },
  textUnderCursor: text
}) as unknown as M8State

/** C major in the key of D: D E F# G A B C#. */
const D_MAJOR: Scale = {
  id   : 3,
  name : 'MAJOR',
  key  : 2,
  notes: [true, false, true, false, true, true, false, true, false, true, false, true].map((enabled) => ({
    enabled,
    offset: 0
  }))
}

test('the board shows on views the song has no place for, while Follow M8 or Auto select is on', () => {
  expect(wantsScreenBoard(true, 'other', 0)).toBe(true)
  expect(wantsScreenBoard(true, 'scale', 0)).toBe(true)
  // An instrument the song does not use has no panel: its screen shows.
  expect(wantsScreenBoard(true, 'inst', 0)).toBe(true)
  expect(wantsScreenBoard(true, 'inst', 2)).toBe(false)
  // The Song view always has its place, an empty cell too.
  expect(wantsScreenBoard(true, 'song', 0)).toBe(false)
  expect(wantsScreenBoard(false, 'other', 0)).toBe(false)
})

test('a Scale view is read for its keyboard, the cursor with its width', () => {
  const shot = screenShot(state(7, 8, 'ON'), screen(scaleScreen(D_MAJOR)), null)
  expect(shot.title).toBe('SCALE 03')
  expect(shot.scale?.key).toBe(2)
  expect(shot.groove).toBeNull()
  expect(shot.cursor).toEqual({
    x        : 7,
    y        : 8,
    width    : 2,
    height   : 1,
    selection: false
  })
  expect(shot.lines[3]).toContain('SCALE 03')
  const groove = screenShot(state(3, 6, '06'), screen(grooveScreen({
    id   : 1,
    ticks: [6, 6, 8, 4, null, ...Array(11).fill(null)],
    ppq  : 24
  })), null)
  expect(groove.groove?.ticks.slice(0, 5)).toEqual([6, 6, 8, 4, null])
})

test('in selection mode the cursor is the block selected, in character cells', () => {
  // A phrase block from the note column over two steps: the SDK's rectangle inside the outline, in pixels.
  const selecting = {
    ...state(3, 7, 'C-4'),
    selectionMode: true,
    cursorRect   : {
      x: 36,
      y: 98,
      w: 96,
      h: 28
    }
  } as M8State
  expect(screenCursor(selecting)).toEqual({
    x        : 3,
    y        : 7,
    width    : 8,
    height   : 2,
    selection: true
  })
  expect(screenCursor({
    ...selecting,
    selectionMode: false
  } as M8State)?.height).toBe(1)
})

test('the screen keeps its device colours, and cells on another background are found', () => {
  const lines = ['', 'AB  C']
  const fg    = [[], ['#ff0000', '#ff0000', null, null, '#00ff00']]
  const bg    = [Array(40).fill('#000000'), ['#000000', '#333333', '#333333', '#000000', ...Array(36).fill('#000000')]]
  const shot  = {
    title : 'MIXER',
    lines,
    fg,
    bg,
    cursor: null,
    scale : null,
    groove: null,
    theme : null
  }
  expect(screenRuns(shot, {
    title: '#ffffff',
    text : '#888888'
  }, 0)[1]).toEqual([['AB', '#ff0000'], ['  ', '#888888'], ['C', '#00ff00']])
  expect(screenBackground(shot, '#123456')).toBe('#000000')
  expect(backgroundRuns(shot, '#000000')).toEqual([[1, 1, 2, '#333333']])
})

test('a note out of the scale lands on the next scale note up', () => {
  const landings = scaleLandings(D_MAJOR)
  // D major from D: C# D E F# G A B. C goes up to C#, D# to E, F to F#, G# to A, A# to B.
  expect(landings.filter((landing) => landing.moved).map((landing) => [landing.from, landing.to])).toEqual([[0, 1], [3, 4], [5, 6], [8, 9], [10, 11]])
  // B is in the scale; with only C on, B goes up to the next C.
  const onlyC = {
    ...D_MAJOR,
    key  : 0,
    notes: D_MAJOR.notes.map((note, interval) => ({
      ...note,
      enabled: interval === 0,
      offset : interval === 0 ? 0.5 : 0
    }))
  }
  expect(scaleLandings(onlyC)[11]).toEqual({
    from  : 11,
    to    : 12,
    moved : true,
    offset: 0.5
  })
})

test('keys sit at half white-key widths, black keys between', () => {
  expect([0, 1, 2, 4, 5, 11, 12].map((note) => [keyPlace(note).at, keyPlace(note).black])).toEqual([[0.5, false], [1, true], [1.5, false], [2.5, false], [3.5, false], [6.5, false], [7.5, false]])
})

test('the guitar neck holds the scale on every string, the high E first', () => {
  const notes = fretNotes(D_MAJOR, 12)
  // High E string: E F# G A B C# D E (frets 0 2 3 5 7 9 10 12).
  expect(notes.filter((note) => note.string === 0).map((note) => note.fret)).toEqual([0, 2, 3, 5, 7, 9, 10, 12])
  // The D string's open note is the root.
  expect(notes.find((note) => note.string === 3 && note.fret === 0)?.root).toBe(true)
})

test('a groove times 16 steps, its rows looping where it ends', () => {
  const timeline = grooveTimeline({
    id   : 0,
    ticks: [8, 4, 0, 6, null, 6],
    ppq  : 24
  })
  expect(timeline.steps.slice(0, 5).map((step) => [step.row, step.start, step.ticks])).toEqual([[0, 0, 8], [1, 8, 4], [2, 12, 0], [3, 12, 6], [0, 18, 8]])
  expect(timeline.total).toBe(72)
  expect(timeline.straight).toBe(4.5)
  expect(timeline.ppq).toBe(24)
  // A straight groove of 6 ticks: 16 steps are 4 beats.
  expect(grooveTimeline({
    id   : 1,
    ticks: [6, 6, null],
    ppq  : 24
  }).total).toBe(96)
  expect(tickSeconds(120, 24)).toBeCloseTo(1 / 48)
})

test('a Theme view gives a swatch of each colour under its <>, and the song to show in it', () => {
  // As the device draws it (Model:02, firmware 6.5): the margin, then the label, the values and '<>' over them.
  const rows  : [string, string][] = [
    ['BACKGROUND', '00 0D 1A'],
    ['TEXT:EMPTY', '00 26 31'],
    ['TEXT:INFO', '49 61 7C'],
    ['TEXT:DEFAULT', '80 9B AA'],
    ['TEXT:VALUE', 'E2 EB F1'],
    ['TEXT:TITLES', 'FF E1 00'],
    ['PLAY MARKERS', 'A1 FF 00'],
    ['CURSOR', '7D DC FF'],
    ['SELECTION', 'FF 00 A5'],
    ['SCOPE/SLIDER', 'A5 D5 E6'],
    ['METER LOW', '70 FF 5F'],
    ['METER MID', 'FF D0 00'],
    ['METER PEAK', 'FF 00 20']
  ]
  const lines = Array(24).fill('')
  lines[3]    = ' THEME SETTINGS'
  lines[5]    = ' MODE          R  G  B  <>        T>168'
  rows.forEach(([label, values], i) => {
    lines[6 + i] = ` ${label.padEnd(14)}${values}`
  })
  lines[20]  = ' THEME NAME    SOLARIZED---'
  const shot = screenShot(state(15, 14, 'FF'), screen(lines), null)
  expect(shot.theme?.name).toBe('SOLARIZED')
  expect(shot.theme?.swatches.length).toBe(13)
  expect(shot.theme?.swatches[0]).toEqual({
    x    : 24,
    y    : 6,
    color: '#000d1a'
  })
  expect(shot.theme?.swatches.at(-1)).toEqual({
    x    : 24,
    y    : 18,
    color: '#ff0020'
  })
  expect(shot.theme?.song).toEqual([])
})
