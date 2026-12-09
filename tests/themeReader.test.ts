// Read theme walks Project > SYSTEM SETTINGS > THEME. The entries are found by their label (firmware
// updates shift the rows), and Edit is pressed only once the line under the cursor says the entry:
// right after the cursor moved across rows that line can still be the old one.

import { expect, test } from 'bun:test'
import { M8_THEME_VIEW, type M8KeyName, type M8Screen, type M8State } from '@yam8d/m8-sdk'
import type { M8Port } from '../src/m8/port'
import { readDeviceTheme } from '../src/m8/tasks/themeReader'

const screenOf = (rows: Record<number, string>): M8Screen => ({
  width : 40,
  height: 24,
  lines : Array.from({ length: 24 }, (_, y) => rows[y] ?? '')
})

const PROJECT = screenOf({
  0 : 'PROJECT',
  20: ' TIME STATS    VIEW TIME STATS',
  21: ' SYSTEM SETTINGS  OPEN'
})

const SYSTEM = screenOf({
  0: 'SYSTEM SETTINGS',
  6: ' BACKLIGHT      30',
  7: ' FONT OPTIONS   BOLD UPPERCASE',
  8: ' THEME          EDIT THEME'
})

const THEME = screenOf({
  3 : ' THEME SETTINGS',
  5 : ' MODE          R  G  B',
  6 : ' BACKGROUND    14 13 11',
  7 : ' TEXT:EMPTY    00 00 00',
  8 : ' TEXT:INFO     89 89 89',
  9 : ' TEXT:DEFAULT  9F 9F 9F',
  10: ' TEXT:VALUE    E9 E9 E9',
  11: ' TEXT:TITLES   EA BE 88',
  12: ' PLAY MARKERS  5F FF 84',
  13: ' CURSOR        D9 FF D5',
  14: ' SELECTION     FF C0 FF',
  15: ' SCOPE/SLIDER  FF CA 8C',
  16: ' METER LOW     00 FF 50',
  17: ' METER MID     FF E0 00',
  18: ' METER PEAK    FF 00 70',
  20: ' THEME NAME    BUSINESSCORE'
})

const VIEWS: Record<string, M8Screen> = {
  project        : PROJECT,
  systemsettings : SYSTEM,
  [M8_THEME_VIEW]: THEME
}

/** A device that opens the view of the entry the cursor is on; its line under the cursor lags `lag` reads behind a move. */
function scriptedM8(lag: number): { port: M8Port; edits: string[] } {
  const edits  : string[] = []
  let view     = 'song'
  let at       = {
    x: 4,
    y: 6
  }
  let stale    = 0
  let before   = ''
  const lineAt = (): string => (VIEWS[view]?.lines[at.y] ?? '').trim()
  const port   : M8Port = {
    getScreen     : async () => VIEWS[view] ?? screenOf({ 0: 'SONG' }),
    getScreenCells: async () => null,
    getState      : async () => {
      const line = stale > 0 ? before : lineAt()
      if (stale > 0) stale -= 1
      return {
        viewName       : view,
        cursorPos      : at,
        currentLine    : line || null,
        textUnderCursor: null
      } as unknown as M8State
    },
    press         : async (keys: M8KeyName[]) => {
      if (keys.join('+') === 'opt') view = view === M8_THEME_VIEW ? 'systemsettings' : 'project'
      if (keys.join('+') !== 'edit') return
      const line = lineAt()
      edits.push(`${view}: ${line}`)
      if (view === 'project' && /SYSTEM SETTINGS/.test(line)) {
        view = 'systemsettings'
        at   = {
          x: 16,
          y: 6
        }
      } else if (view === 'systemsettings' && /THEME/.test(line)) view = M8_THEME_VIEW
    },
    keyDown       : async () => {},
    keyUp         : async () => {},
    navigateTo    : async (x: number, y: number) => {
      before = lineAt()
      at     = { x, y }
      stale  = lag
      return true
    },
    navigateToView: async (name: string) => {
      view = name
      at   = {
        x: 14,
        y: 6
      }
      return true
    }
  }
  return {
    port,
    edits
  }
}

test('the theme is read, pressing Edit on the two entries only', async () => {
  const { port, edits } = scriptedM8(0)
  const theme           = await readDeviceTheme(port, { pollMs: 0 })
  expect(theme.name).toBe('BUSINESSCORE')
  expect(edits).toEqual(['project: SYSTEM SETTINGS  OPEN', 'systemsettings: THEME          EDIT THEME'])
})

test('a line under the cursor that is still the old one right after a move is waited for', async () => {
  const { port, edits } = scriptedM8(3)
  const theme           = await readDeviceTheme(port, { pollMs: 0 })
  expect(theme.name).toBe('BUSINESSCORE')
  // Never pressed on the row above.
  expect(edits.every((edit) => /SYSTEM SETTINGS|THEME/.test(edit))).toBe(true)
  expect(edits).toHaveLength(2)
})

test('a cursor that never reaches the entry presses nothing, and the M8 is left out of the sub-view', async () => {
  const { port, edits } = scriptedM8(1000)
  await expect(readDeviceTheme(port, { pollMs: 0 })).rejects.toThrow(/not SYSTEM SETTINGS/)
  expect(edits).toEqual([])
})
