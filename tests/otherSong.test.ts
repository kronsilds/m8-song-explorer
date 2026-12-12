import { describe, expect, test } from 'bun:test'
import { absorbEdit, cursorOnProjectName, isOtherSong, nameKeyboardShown } from '../src/m8/screen/liveScreen'
import { demoSong } from '../src/model/demo'
import { projectScreen, songScreen } from '../src/model/screens'

const screen = (lines: string[]) => ({
  width : 40,
  height: 24,
  lines : lines.map((l) => l.toLowerCase())
})

test('the explored song on screen, or a few edits to it, is the same song', () => {
  const model = demoSong()
  expect(isOtherSong(model, screen(songScreen(model, 0)))).toBe(false)
  const edited      = structuredClone(model)
  edited.song[2][0] = 0x40
  edited.song[3][1] = 0x41
  expect(isOtherSong(model, screen(songScreen(edited, 0)))).toBe(false)
})

test('another song: many song cells differ, or another project name', () => {
  const model = demoSong()
  const other = structuredClone(model)
  other.song  = other.song.map((row) => row.map((c) => (c == null ? 0xfe : (c + 0x30) & 0xff)))
  expect(isOtherSong(model, screen(songScreen(other, 0)))).toBe(true)
  expect(isOtherSong(model, screen(projectScreen('SAFETY168_F', 168)))).toBe(true)
  expect(isOtherSong(model, screen(projectScreen('NEON DRIFT', 128)))).toBe(false)
})

describe('edits on the Project view', () => {
  const nameRow = (lines: string[]) => lines.findIndex((line) => /^\s*name\b/i.test(line))

  test('a new tempo is taken; a new name only while it is typed on the NAME row', () => {
    const model = demoSong()
    const tempo = screen(projectScreen('NEON DRIFT', 140))
    expect(absorbEdit(model, tempo)).toEqual({
      kind: 'project',
      id  : null
    })
    expect(model.tempo).toBe(140)
    expect(absorbEdit(model, tempo)).toBeNull()
    const renamed = screen(projectScreen('NEON DRIFT2', 140))
    // Seen elsewhere, another name is another song: it does not rename this one.
    expect(absorbEdit(model, renamed)).toBeNull()
    expect(model.name).toBe('NEON DRIFT')
    expect(absorbEdit(model, renamed, true)?.kind).toBe('project')
    expect(model.name).toBe('NEON DRIFT2')
  })

  test('the cursor on the NAME row, one letter at a time', () => {
    const lines = projectScreen('NEON DRIFT', 128)
    const row   = nameRow(lines)
    expect(row).toBeGreaterThan(0)
    expect(cursorOnProjectName({ cursorPos: {
      x: 16,
      y: row
    } }, screen(lines))).toBe(true)
    expect(cursorOnProjectName({ cursorPos: {
      x: 13,
      y: row - 1
    } }, screen(lines))).toBe(false)
    expect(cursorOnProjectName({ cursorPos: {
      x: 16,
      y: row
    } }, screen(songScreen(demoSong(), 0)))).toBe(false)
  })
})

test("the M8's on-screen keyboard for a name", () => {
  const lines = projectScreen('UNICORN', 160)
  lines[9]    = '         1 2 3 4 5 6 7 8 9 0'
  lines[10]   = '         Q W E R T Y U I O P'
  lines[14]   = '         RANDOM      QWERTY>'
  expect(nameKeyboardShown(screen(lines))).toBe(true)
  expect(nameKeyboardShown(screen(projectScreen('UNICORN', 160)))).toBe(false)
})
