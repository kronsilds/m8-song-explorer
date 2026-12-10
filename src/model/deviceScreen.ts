// An M8 view the explorer has no place for in its song (Mixer, Effects, Project, System, Scale,
// Groove, a table or instrument the song does not use, ...), as the screen board shows it: the
// screen's text in the device's own colours, and for some views a drawing of what they hold (a
// piano keyboard and a guitar neck for a scale, the steps of a groove, the song in a theme's
// colours). Pure data and layout;
// app/ reads the screen, scene/ draws it.

import { grooveLoop } from './music/groove'
import { PITCH_NAMES } from './music/pitch'
import type { ThemeColors } from './palette'
import type { Groove, Scale } from './song'

/** One reading of the M8 screen. */
export interface DeviceScreenShot {
  /** The view's title, as on the screen ('MIXER', 'SCALE 03'). */
  title : string
  /** Screen rows as the SDK reports them (the margin in column 0), upper case. */
  lines : string[]
  /** Foreground and background colour of each character cell ('#rrggbb'), null when the host cannot tell. */
  fg    : (string | null)[][] | null
  bg    : (string | null)[][] | null
  /**
   * The cursor: screen column (margin included), row, width and height in characters. In the
   * M8's selection mode (Shift+Option) it is the block selected, its top-left cell at x, y.
   */
  cursor: ScreenCursor | null
  /** The Scale view, read. */
  scale : Scale | null
  /** The Groove view, read. */
  groove: Groove | null
  /** The Theme view, read. */
  theme : ThemeShot | null
}

export interface ScreenCursor {
  x        : number
  y        : number
  width    : number
  height   : number
  selection: boolean
}

/** The Theme view, read: its colours and name, and the song's Song view (its screen rows) to show in them. */
export interface ThemeShot {
  /** One swatch per colour row, at the screen column of the '<>' over them (margin included) and the row's screen row. */
  swatches: { x: number; y: number; color: string }[]
  colors  : ThemeColors
  name    : string | null
  song    : string[]
}

/** A character cell of the M8 screen in pixels (Model:02, small font). */
export const M8_CELL_PX = {
  w: 12,
  h: 14
}

/** How many character cells a selection rectangle (in pixels, inside its outline) covers. */
export const selectionSize = (rect: { w: number; h: number }): { width: number; height: number } => ({
  width : Math.max(1, Math.round(rect.w / M8_CELL_PX.w)),
  height: Math.max(1, Math.round(rect.h / M8_CELL_PX.h))
})

/** A run of characters drawn in one colour. */
export type ColorRun = [text: string, color: string]

/** Screen columns the board shows (Model:02, small font). */
export const SCREEN_COLUMNS = 40

/** Two readings that would draw the same board. */
export function sameShot(a: DeviceScreenShot | null, b: DeviceScreenShot | null): boolean {
  if (a === b) return true
  if (!a || !b) return false
  const sameCursor = JSON.stringify(a.cursor) === JSON.stringify(b.cursor)
  const sameTheme  = JSON.stringify(a.theme) === JSON.stringify(b.theme)
  return sameCursor && sameTheme && a.lines.join('\n') === b.lines.join('\n') && JSON.stringify(a.fg) === JSON.stringify(b.fg) && JSON.stringify(a.bg) === JSON.stringify(b.bg)
}

/** The colour most cells have behind them: the screen's background. */
export function screenBackground(shot: DeviceScreenShot, fallback: string): string {
  const counts = new Map<string, number>()
  for (const row of shot.bg ?? []) for (const color of row) if (color) counts.set(color, (counts.get(color) ?? 0) + 1)
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? fallback
}

/**
 * The screen's rows as coloured runs: each character in its device colour, or without colours
 * the title row in `colors.title` and the rest in `colors.text`.
 */
export function screenRuns(shot: DeviceScreenShot, colors: { title: string; text: string }, titleRow: number): ColorRun[][] {
  return shot.lines.map((line, row) => {
    const runs : ColorRun[] = []
    const text = line.slice(0, SCREEN_COLUMNS)
    for (let x = 0; x < text.length; x += 1) {
      const color = shot.fg?.[row]?.[x] ?? (row === titleRow ? colors.title : colors.text)
      const last  = runs[runs.length - 1]
      if (last && last[1] === color) last[0] += text[x]
      else runs.push([text[x], color])
    }
    return runs
  })
}

/** Runs of cells whose background differs from the screen's: [row, first column, columns, colour]. */
export function backgroundRuns(shot: DeviceScreenShot, background: string): [row: number, x: number, width: number, color: string][] {
  const runs: [number, number, number, string][] = []
  ;(shot.bg ?? []).forEach((cells, row) => {
    let start = -1
    for (let x = 0; x <= Math.min(cells.length, SCREEN_COLUMNS); x += 1) {
      const color = x < SCREEN_COLUMNS ? cells[x] : null
      const own   = color != null && color !== background
      if (start >= 0 && (!own || color !== cells[start])) {
        runs.push([row, start, x - start, cells[start] as string])
        start = -1
      }
      if (own && start < 0) start = x
    }
  })
  return runs
}

const BLACK_KEYS = new Set([1, 3, 6, 8, 10])

/** Pitch classes a scale lets through, from its key; all twelve when it is not read. */
export function scaleClasses(scale: Scale): { root: number; classes: Set<number>; offsets: number[] } {
  const root    = scale.key ?? 0
  const classes = new Set<number>()
  const offsets = Array<number>(12).fill(0)
  scale.notes.forEach((note, interval) => {
    const pitch = (root + interval) % 12
    if (note.enabled !== false) classes.add(pitch)
    offsets[pitch] = note.offset ?? 0
  })
  if (!scale.notes.length) for (let pitch = 0; pitch < 12; pitch += 1) classes.add(pitch)
  return {
    root,
    classes,
    offsets
  }
}

/** Standard guitar tuning, the high string first as tablature draws it: E4 B3 G3 D3 A2 E2 (pitch classes). */
export const GUITAR_STRINGS = [4, 11, 7, 2, 9, 4]
/** Frets with a dot inlay (12 has two). */
export const FRET_INLAYS    = [3, 5, 7, 9, 12]

/** A note of the scale on the guitar neck. */
export interface FretNote {
  /** String from the top (0 is the high E). */
  string: number
  /** 0 for the open string. */
  fret  : number
  name  : string
  root  : boolean
}

/** Where the scale's notes are on a guitar neck from the open strings to fret `frets`. */
export function fretNotes(scale: Scale, frets = 12): FretNote[] {
  const { root, classes } = scaleClasses(scale)
  const notes             : FretNote[] = []
  GUITAR_STRINGS.forEach((open, string) => {
    for (let fret = 0; fret <= frets; fret += 1) {
      const pitch = (open + fret) % 12
      if (classes.has(pitch)) notes.push({
        string,
        fret,
        name: PITCH_NAMES[pitch],
        root: pitch === root
      })
    }
  })
  return notes
}

/** Where a played note lands through a scale. */
export interface ScaleLanding {
  /** Pitch class played (0 = C). */
  from  : number
  /** The note it plays, in semitones from the C below `from` (12 is the next C). */
  to    : number
  /** The scale moved it. */
  moved : boolean
  /** Detune of the note it plays, in semitones. */
  offset: number
}

/**
 * Where each of the twelve notes lands: a note the scale lets through plays as is, another plays as
 * the next scale note above it (measured on the device, see harmony.quantize). A scale with no
 * note on lets every note through.
 */
export function scaleLandings(scale: Scale): ScaleLanding[] {
  const { classes, offsets } = scaleClasses(scale)
  return Array.from({ length: 12 }, (_, from) => {
    let to = from
    if (classes.size) while (!classes.has(to % 12)) to += 1
    return {
      from,
      to,
      moved : to !== from,
      offset: offsets[to % 12]
    }
  })
}

/** A key of a one-octave keyboard: x of its centre in white-key widths from the left, and its colour. */
export const keyPlace = (note: number): { at: number; black: boolean } => {
  const pitch  = note % 12
  const whites = Math.floor(note / 12) * 7 + [0, 1, 1, 2, 2, 3, 4, 4, 5, 5, 6, 6][pitch]
  const black  = BLACK_KEYS.has(pitch)
  return {
    at: black ? whites : whites + 0.5,
    black
  }
}

/** A step of a groove timeline, in ticks. */
export interface GrooveStep {
  /** Phrase step (0-F). */
  step : number
  /** Groove row it takes its ticks from. */
  row  : number
  start: number
  ticks: number
}

/** The steps of a phrase as a groove plays them, and as straight steps of the same total length. */
export interface GrooveTimeline {
  steps   : GrooveStep[]
  /** Ticks of each straight step: the groove's average. */
  straight: number
  total   : number
  /** Ticks per quarter note (the groove's PPQ, 24 when unknown). */
  ppq     : number
}

/** Phrase steps a timeline shows. */
export const TIMELINE_STEPS = 16

/**
 * A phrase's 16 steps through a groove: each takes the ticks of the groove row it reaches, the
 * rows looping where the groove ends ('--'); a row of 00 skips its step (no time). The rule is
 * music/groove's (step s takes row s modulo the loop). The straight line splits the same time
 * evenly. Ticks are the groove's own (`ppq` a quarter note).
 */
export function grooveTimeline(groove: Groove, steps = TIMELINE_STEPS): GrooveTimeline {
  const rows = grooveLoop(groove)
  const out  : GrooveStep[] = []
  let start  = 0
  for (let step = 0; step < steps; step += 1) {
    const row   = step % rows.length
    const ticks = rows[row]
    out.push({
      step,
      row,
      start,
      ticks
    })
    start += ticks
  }
  return {
    steps   : out,
    straight: start / steps,
    total   : start,
    ppq     : groove.ppq ?? 24
  }
}

/** Seconds a tick lasts at `bpm` (a quarter note is `ppq` ticks). */
export const tickSeconds = (bpm: number, ppq: number): number => 60 / (bpm * ppq)

/** The groove metronome, as the board shows it. */
export interface MetronomeState {
  playing : boolean
  bpm     : number
  /** Ticks since it started (the board wraps them over the timeline), null while stopped. */
  position: number | null
}
