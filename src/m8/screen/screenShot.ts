// The M8 screen as the screen board shows it (model/deviceScreen), and when it shows: on a view
// the song has no place for, while Follow M8 or Auto select is on. Pure functions of the screen.

import { M8_THEME_ROLES, type M8Screen, type M8ScreenCells, type M8State, parseThemeScreen } from '@yam8d/m8-sdk'
import { type DeviceScreenShot, type ScreenCursor, selectionSize, type ThemeShot } from '../../model/deviceScreen'
import type { ViewKind } from '../../model/live'
import type { ThemeColors } from '../../model/palette'
import { songScreen } from '../../model/screens'
import type { SongModel } from '../../model/song'
import { readGroove, readScale, viewOf } from './screenReader'

/**
 * Whether the board shows: Follow M8 or Auto select on (`on`), and the M8 on a view whose cursor
 * has no place in the song (`places`: how many the scene marks). The Song view always has its
 * place (an empty song cell too), the others have none when they are not explored views (Mixer,
 * Project, Scale, ...) or show an item the song does not use.
 */
export const wantsScreenBoard = (on: boolean, view: ViewKind, places: number): boolean => on && view !== 'song' && places === 0

/**
 * One reading of the screen for the board: its text upper case, its colours when the host
 * reports them, the cursor (or the block selected), and what a Scale, Groove or Theme view holds
 * (a Theme view with `song`'s first rows, to show them in its colours).
 */
export function screenShot(state: M8State, screen: M8Screen, cells: M8ScreenCells | null, song: SongModel | null = null): DeviceScreenShot {
  const view  = viewOf(screen)
  const lines = (cells ?? screen).lines.map((line) => line.toUpperCase())
  return {
    title : view.title,
    lines,
    fg    : cells?.fg ?? null,
    bg    : cells?.bg ?? null,
    cursor: screenCursor(state),
    scale : readScale(view),
    groove: readGroove(view),
    theme : readTheme(screen, song)
  }
}

/** The cursor, or in selection mode the block selected (the SDK reports its rectangle). */
export function screenCursor(state: M8State): ScreenCursor | null {
  const pos = state.cursorPos
  if (!pos) return null
  if (state.selectionMode && state.cursorRect) return {
    x        : pos.x,
    y        : pos.y,
    ...selectionSize(state.cursorRect),
    selection: true
  }
  return {
    x        : pos.x,
    y        : pos.y,
    width    : Math.max(1, state.textUnderCursor?.length ?? 1),
    height   : 1,
    selection: false
  }
}

function readTheme(screen: M8Screen, song: SongModel | null): ThemeShot | null {
  const theme = parseThemeScreen(screen)
  return theme ? {
    swatches: themeSwatches(screen, theme.colors),
    colors  : theme.colors,
    // The M8 pads names with dashes.
    name    : theme.name?.replace(/-+$/, '').toUpperCase() || null,
    song    : song ? songScreen(song, 0) : []
  } : null
}

/** A colour row: its label, then three two-digit values (the SDK's parser reads them the same way). */
const THEME_ROW   = /^\s*([A-Z][A-Z:/. ]*?)\s+([0-9A-F]{2})\s+([0-9A-F]{2})\s+([0-9A-F]{2})(?:\s|$)/i
const roleOfLabel = new Map(M8_THEME_ROLES.map(({ role, label }) => [label.replace(/\s+/g, '').toUpperCase(), role]))

/**
 * Where each colour shows its swatch: under the '<>' of the MODE row (else two columns after
 * the third value), on the colour's own row.
 */
function themeSwatches(screen: M8Screen, colors: ThemeColors): ThemeShot['swatches'] {
  const arrows = screen.lines.map((line) => (/^\s*MODE\s/i.test(line) ? line.indexOf('<>') : -1)).find((x) => x >= 0)
  return screen.lines.flatMap((line, y) => {
    const match = THEME_ROW.exec(line)
    const role  = match ? roleOfLabel.get(match[1].replace(/\s+/g, '').toUpperCase()) : undefined
    if (!match || !role) return []
    return [{
      x    : arrows ?? match.index + match[0].trimEnd().length + 2,
      y,
      color: colors[role]
    }]
  })
}
