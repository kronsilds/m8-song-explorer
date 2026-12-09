// Reads the device theme: opens System Settings > EDIT THEME from the Project view, reads the
// 13 colours and goes back to the view it started from.

import { M8_THEME_VIEW, type M8State, type M8Theme, parseThemeScreen } from '@yam8d/m8-sdk'
import { type DriverOptions, GRAPH_VIEWS, M8Driver, M8MoveError } from '../driver'
import type { M8Port } from '../port'
import { waitForCursor } from './midiSync'

/** Project row 20 holds SYSTEM SETTINGS, its row 7 EDIT THEME (measured on a Model:02, firmware 6.5). */
const SYSTEM_SETTINGS_CELL     = {
  x: 14,
  y: 20
}
const EDIT_THEME_CELL          = {
  x: 16,
  y: 7
}
const THEME_COLOURS_TIMEOUT_MS = 3000

/**
 * Edit is only pressed after checking the cursor row says what it should, so a moved layout
 * stops the walk instead of changing a setting.
 */
export async function readDeviceTheme(port: M8Port, options: DriverOptions = {}): Promise<M8Theme> {
  const driver      = new M8Driver(port, options)
  const startView   = (await port.getState()).viewName
  const onThemeView = startView === M8_THEME_VIEW
  let theme         : M8Theme
  try {
    if (!onThemeView) await openThemeView(port, driver, options.log ?? (() => {}))
    const view = await driver.settle((v) => parseThemeScreen(v.screen) != null, 'the theme colours', THEME_COLOURS_TIMEOUT_MS)
    theme      = parseThemeScreen(view.screen) as M8Theme
  } catch (error) {
    // Never leave the M8 in a sub-view it was taken into.
    if (!onThemeView) await driver.leaveSubViews().catch(() => {})
    throw error
  }
  if (!onThemeView) {
    await driver.leaveSubViews()
    if (startView && GRAPH_VIEWS.has(startView)) await port.navigateToView(startView).catch(() => false)
  }
  return theme
}

async function openThemeView(port: M8Port, driver: M8Driver, log: (message: string) => void): Promise<void> {
  await driver.leaveSubViews()
  await port.navigateToView('project')
  await driver.waitForViewName('project')
  await editEntryAt(driver, log, SYSTEM_SETTINGS_CELL, /SYSTEM/i, 'the Project row', 'SYSTEM SETTINGS')
  await driver.waitForViewName('systemsettings')
  await editEntryAt(driver, log, EDIT_THEME_CELL, /THEME/i, 'the System Settings row', 'THEME')
  await driver.waitForViewName(M8_THEME_VIEW)
}

/**
 * Moves the cursor to the entry whose row says `expected` (its row is found on the screen, since
 * firmware updates add entries and shift the rows; `cell.y` is only where it was measured) and
 * presses Edit there, once the cursor row reads `expected`.
 */
async function editEntryAt(driver: M8Driver, log: (message: string) => void, cell: { x: number; y: number }, expected: RegExp, where: string, entry: string): Promise<void> {
  const screen = await driver.port.getScreen()
  const rows   = screen.lines.flatMap((line, y) => (expected.test(line) ? [y] : []))
  const y      = rows.includes(cell.y) ? cell.y : (rows[0] ?? cell.y)
  const dump   = (): string => screen.lines.map((line, row) => `${String(row).padStart(2, '0')}|${line}|`).join('\n')
  if (rows.length === 0) log(`${entry} is not on the screen:\n${dump()}`)
  await driver.moveCursor(cell.x, y)
  // Right after a move across rows the line under the cursor can still be the old one: wait for it.
  const onEntry = (state: M8State): boolean => expected.test(state.currentLine ?? '')
  const state   = await waitForCursor(driver.port, driver, onEntry, entry, log)
  if (!onEntry(state)) throw new M8MoveError(`${where} under the cursor reads "${state.currentLine ?? ''}", not ${entry}`)
  await driver.press(['edit'])
}
