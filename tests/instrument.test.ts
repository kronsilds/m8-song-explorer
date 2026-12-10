import { describe, expect, test } from 'bun:test'
import { DeviceCursor } from '../src/app/deviceCursor'
import { absorbScreen } from '../src/m8/screen/liveScreen'
import { isPage, readInstrument, readInstrumentMods, viewOf } from '../src/m8/screen/screenReader'
import { describeSelection } from '../src/m8/semantics'
import { exploreSong } from '../src/m8/tasks/explorer'
import { demoSong } from '../src/model/demo'
import { cellAt, instrumentCells, instrumentPage, modCells, modSlots, modTarget } from '../src/model/instrumentPage'
import { modShape } from '../src/model/modShapes'
import { INSTRUMENT_TEMPLATES, instrumentLines, instrumentModsLines, MOD_ROWS, storedScreen } from '../src/model/screens'
import { usedItems } from '../src/model/song'
import { buildSongContext } from '../src/model/songContext'
import { FACE_CHARS, isTitlePlace, layoutInstrumentFace, MOD_CARD_ROWS, MODS_X, placeAt, placeOf } from '../src/scene/instrumentFace'
import { PANEL_ROWS, SongLayout } from '../src/scene/layout'
import { FakeM8 } from './fakeM8'

// Captured on the device (Model:02, fw 6.5, 2026-10-21): stored lines, title row first, no margin.
const FM_SCREEN = [
  'INST. 01',
  '',
  'TYPE    FMSYNTH       LOAD SAVE',
  'NAME    GRAYSATURN--',
  'TRANSP. ON   TBL.TIC 0E   EQ --',
  '',
  'ALGO    02[A>B+C]>D',
  '        A SW4 B W0F C SIN D SIN',
  'RATIO   01.00 01.00 01.00 01.00',
  'LEV/FB  80/00 80/00 80/00 80/00',
  'MOD     1>RAT ----- ----- -----',
  '        ----- ----- ----- -----',
  'MOD1    70        AMP 00',
  'MOD2    00        LIM 00CLIP',
  'MOD3    00        PAN 80',
  'MOD4    00        DRY C0',
  'FILTER  01LOWPASS MFX 00',
  'CUTOFF  8F        DEL C0',
  'RES     B0        REV 00',
]

const MODS_SCREEN = [
  'INST. MODS 04',
  '',
  'MOD1 00AHD ENV  MOD3 03LFO',
  'DEST 02PITCH    DEST 00OFF',
  'AMT  FF         AMT  FF',
  'ATK  00         OSC  00TRI',
  'HOLD 00         TRIG 00FREE',
  'DEC  0D         FREQ 10',
  '',
  '',
  'MOD2 01ADSR ENV MOD4 03LFO',
  'DEST 01VOLUME   DEST 00OFF',
  'AMT  FF         AMT  FF',
  'ATK  00         OSC  00TRI',
  'DEC  80         TRIG 00FREE',
  'SUS  00         FREQ 10',
  'REL  10',
]

/** A screen as the SDK reports it: margin, lower case text, the track panel from column 34. */
function deviceScreen(stored: string[]) {
  const lines = storedScreen(stored).map((line) => line.toLowerCase())
  lines[5]    = `${lines[5].padEnd(34)}t>139`
  return {
    width : 40,
    height: 24,
    lines
  }
}

describe('instrument screens', () => {
  test('Instrument view cells keep their device place', () => {
    const cells = instrumentCells(FM_SCREEN)
    const find  = (label: string, operator?: string) => cells.find((c) => c.label === label && c.operator === operator)
    expect(find('CUTOFF')).toMatchObject({
      line : 17,
      x    : 8,
      shape: 'level',
      value: 0x8f
    })
    expect(find('LIM')).toMatchObject({
      x     : 22,
      shape : 'option',
      option: 'CLIP'
    })
    expect(find('PAN')?.shape).toBe('bipolar')
    expect(find('ALGO')?.option).toBe('[A>B+C]>D')
    expect(find('RATIO', 'D')).toMatchObject({
      x    : 26,
      text : '01',
      part : 'COARSE',
      field: {
        x   : 26,
        text: '01.00'
      }
    })
    expect(find('LEV/FB', 'B')).toMatchObject({
      shape: 'level',
      value: 0x80
    })
    expect(find('SHAPE', 'B')?.text).toBe('W0F')
    expect(cells.filter((c) => c.label === 'LEV/FB' && c.operator === 'B').map((c) => [c.x, c.part, c.text])).toEqual([[14, 'LEV', '80'], [17, 'FB', '00']])
    expect(find('TBL.TIC')).toMatchObject({
      x   : 21,
      text: '0E'
    })
    expect(cells.filter((c) => c.label === 'MOD' && c.line === 11)).toHaveLength(4)
  })

  test('every instrument type parses, the mixer column on the right', () => {
    for (const type of Object.keys(INSTRUMENT_TEMPLATES)) {
      const cells = instrumentCells(instrumentLines(5, type, 'TEST'))
      expect(cells.find((c) => c.label === 'TYPE')?.text).toBe(type)
      if (type !== 'MIDI OUT') expect(cells.find((c) => c.label === 'REV')?.x).toBe(22)
    }
    const midi = instrumentCells(instrumentLines(5, 'MIDI OUT', null))
    expect(midi.find((c) => c.label === 'CCA CC:VAL')?.x).toBe(12)
    expect(midi.find((c) => c.label === 'PORT')?.option).toBe('MIDI+USB')
    const external = instrumentCells(instrumentLines(5, 'EXTERNAL', null))
    expect(external.find((c) => c.label === 'CCA')).toMatchObject({
      x    : 4,
      shape: 'text'
    })
    expect(external.find((c) => c.label === 'INPUT')?.option).toBe('LINE-IN STEREO')
  })

  test('fields of several cursor stops are a cell per stop, found where the M8 cursor stands', () => {
    const page  = instrumentPage({
      id   : 5,
      name : 'PADS',
      type : 'HYPERSYN',
      lines: instrumentLines(5, 'HYPERSYN', 'PADS').map((line) => line.replace('00> 00 00 00 00 00 00', '01> 00 04 07 0B -- --')),
      mods : []
    })
    const chord = page.cells.filter((c) => c.label === 'CHORD')
    expect(chord.map((c) => [c.x, c.part, c.text])).toEqual([
      [8, 'BANK', '01'],
      [12, 'VOICE 1', '00'],
      [15, 'VOICE 2', '04'],
      [18, 'VOICE 3', '07'],
      [21, 'VOICE 4', '0B'],
      [24, 'VOICE 5', '--'],
      [27, 'VOICE 6', '--'],
    ])
    expect(chord.every((c) => c.shape === 'text' && c.field?.text === '01> 00 04 07 0B -- --')).toBe(true)
    // The cursor on the third voice is that voice, not the whole chord.
    expect(cellAt(page, 'inst', chord[0].line, 18)?.part).toBe('VOICE 3')
    // A name moves one letter at a time.
    const name = page.cells.filter((c) => c.label === 'NAME')
    expect(name).toHaveLength(12)
    expect(name.map((c) => c.text).join('')).toBe('PADS--------')
    expect(cellAt(page, 'inst', name[0].line, 10)).toMatchObject({
      text : 'D',
      width: 1,
      part : 'LETTER 3'
    })
  })

  test('the four modulators and their slots', () => {
    const slots = modSlots(modCells(MODS_SCREEN))
    expect(slots.map((s) => [s.slot, s.kind, s.dest])).toEqual([
      [1, 'AHD', 'PITCH'],
      [2, 'ADSR', 'VOLUME'],
      [3, 'LFO', null],
      [4, 'LFO', null],
    ])
    expect(slots[1].cells.REL?.value).toBe(0x10)
    expect(slots[2].cells.OSC?.option).toBe('TRI')
  })

  test('every modulator type has a shape inside its card', () => {
    const types = Object.keys(MOD_ROWS)
    for (const [i, type] of types.entries()) {
      const rows   = MOD_ROWS[type].map((label): [string, string] => [label, label === 'DEST' ? '07CUTOFF' : label === 'OSC' ? '01SIN' : label === 'TRIG' ? '00FREE' : label === 'SRC' ? '00NOTE' : '40'])
      const lines  = instrumentModsLines(9, [{
        type: `0${i}${type}`,
        rows
      }])
      const [slot] = modSlots(modCells(lines))
      expect(slot.type).toBe(type)
      expect(slot.dest).toBe('CUTOFF')
      const points = modShape(slot)
      expect(points.length).toBeGreaterThan(1)
      for (const [t, v] of points) {
        expect(t).toBeGreaterThanOrEqual(0)
        expect(t).toBeLessThanOrEqual(1)
        expect(v).toBeGreaterThanOrEqual(0)
        expect(v).toBeLessThanOrEqual(1)
      }
    }
  })

  test('the Inst. Mods view is told apart from the Instrument view', () => {
    const mods = viewOf(deviceScreen(MODS_SCREEN))
    expect(mods.kind).toBe('instmods')
    expect(mods.id).toBe(4)
    expect(isPage(mods, 'instmods', 4)).toBe(true)
    expect(readInstrumentMods(mods)?.lines).toEqual(MODS_SCREEN.map((line) => line.toLowerCase()))
    const inst = viewOf(deviceScreen(FM_SCREEN))
    expect(inst.kind).toBe('inst')
    // FM operator D (x 26-30) is kept; the track panel is not.
    expect(readInstrument(inst)?.lines[8]).toBe('ratio   01.00 01.00 01.00 01.00')
    expect(readInstrument(inst)?.lines[2]).toBe('type    fmsynth       load save')
  })
})

describe('instrument face', () => {
  test('every parameter has a place; modulator values sit on their card', () => {
    const instrument = {
      id   : 4,
      name : 'TEST',
      type : 'FMSYNTH',
      lines: FM_SCREEN,
      mods : MODS_SCREEN
    }
    const face       = layoutInstrumentFace(instrument)
    const page       = instrumentPage(instrument)
    for (const cell of page.cells) expect(placeOf(face, 'inst', cell.line, cell.x)).not.toBeNull()
    // Every modulator value is on its own card: MOD2 under MOD1 on the left, MOD3 / MOD4 on the right.
    for (const cell of page.mods) {
      const place = placeOf(face, 'mods', cell.line, cell.x)
      const card  = face.cards.find((c) => c.slot.slot === cell.slot)
      expect(place?.cell).toBe(cell)
      expect(card && place && place.row >= card.row && place.row < card.row + MOD_CARD_ROWS).toBe(true)
      expect(card && place && place.col >= card.col).toBe(true)
    }
    expect(face.cards.map((card) => [card.col > MODS_X, card.row > 0])).toEqual([[false, false], [false, true], [true, false], [true, true]])
    // MOD1's title is a value of the card, not the instrument's title.
    const mod1 = face.places.find((p) => p.cell.label === 'MOD1')
    expect(mod1 && isTitlePlace(mod1)).toBe(false)
    // The CUTOFF value is under its own characters.
    const cutoff = face.places.find((p) => p.cell.label === 'CUTOFF')
    expect(cutoff && placeAt(face, cutoff.col + 0.5, cutoff.row)?.cell.label).toBe('CUTOFF')
    expect(face.cards.map((card) => card.active)).toEqual([true, true, false, false])
  })

  test('every type fits a face as tall as a table panel', () => {
    const mods = instrumentModsLines(1, Object.keys(MOD_ROWS).slice(0, 4).map((type) => ({
      type: `00${type}`,
      rows: MOD_ROWS[type].map((label): [string, string] => [label, label === 'DEST' ? '01VOLUME' : '40'])
    })))
    for (const type of Object.keys(INSTRUMENT_TEMPLATES)) {
      const instrument = {
        id   : 1,
        name : null,
        type,
        lines: instrumentLines(1, type, null),
        mods
      }
      const face       = layoutInstrumentFace(instrument)
      const page       = instrumentPage(instrument)
      expect(face.rows).toBe(PANEL_ROWS)
      expect(face.lines.length).toBe(PANEL_ROWS)
      for (const line of face.lines) expect(line.reduce((n, [text]) => n + text.length, 0)).toBeLessThanOrEqual(FACE_CHARS)
      for (const cell of [...page.cells, ...page.mods]) expect(placeOf(face, cell.screen, cell.line, cell.x)).not.toBeNull()
      for (const place of face.places) expect(place.row + place.height).toBeLessThanOrEqual(PANEL_ROWS)
    }
  })

  test('the LEV/FB of an FM operator has a meter under each number', () => {
    const face = layoutInstrumentFace({
      id   : 4,
      name : 'TEST',
      type : 'FMSYNTH',
      lines: FM_SCREEN.map((line) => line.replace('LEV/FB  80/00 80/00 80/00 80/00', 'LEV/FB  FF/40 80/00 80/00 80/00')),
      mods : MODS_SCREEN
    })
    const row  = face.places.find((p) => p.cell.label === 'LEV/FB')?.row
    const bars = face.bars.filter((bar) => bar.row === row && bar.under)
    expect(bars).toHaveLength(8)
    const [level, feedback] = bars
    expect(level).toMatchObject({
      col   : 8,
      width : 2,
      level : 1,
      second: false
    })
    expect(feedback).toMatchObject({
      col   : 11,
      width : 2,
      second: true
    })
    expect(feedback.level).toBeCloseTo(0x40 / 0xff)
  })

  test('a parameter a modulator drives is marked with its slot', () => {
    const face = layoutInstrumentFace(demoSong().instruments[5])
    expect(face.bars.find((bar) => bar.slots.includes(3))).toBeDefined()
  })

  test('the face marks a name letter, a chord voice and a ratio number as their own places', () => {
    const face  = layoutInstrumentFace({
      id   : 4,
      name : 'GRAYSATURN',
      type : 'FMSYNTH',
      lines: FM_SCREEN,
      mods : MODS_SCREEN
    })
    const page  = instrumentPage({
      id   : 4,
      name : 'GRAYSATURN',
      type : 'FMSYNTH',
      lines: FM_SCREEN,
      mods : MODS_SCREEN
    })
    const third = page.cells.filter((c) => c.label === 'NAME')[2]
    expect(placeOf(face, 'inst', third.line, third.x)).toMatchObject({
      col  : 6,
      row  : 0,
      width: 1
    })
    const fine  = page.cells.find((c) => c.label === 'RATIO' && c.operator === 'B' && c.part === 'FINE')
    expect(fine && placeOf(face, 'inst', fine.line, fine.x)).toMatchObject({
      col  : 17,
      width: 2
    })
  })

  test("FM MOD1-4 and a modulator's AMT are marked when a modulator drives them", () => {
    const mods = instrumentModsLines(4, [{
      type: '00AHD ENV',
      rows: [['DEST', '03MOD 1'], ['AMT', 'FF'], ['ATK', '00'], ['HOLD', '00'], ['DEC', '80']]
    }, {
      type: '00AHD ENV',
      rows: [['DEST', '0EMOD AMT'], ['AMT', 'FF'], ['ATK', '00'], ['HOLD', '00'], ['DEC', '80']]
    }, {
      type: '03LFO',
      rows: [['DEST', '00OFF'], ['AMT', 'FF'], ['OSC', '00TRI'], ['TRIG', '00FREE'], ['FREQ', '10']]
    }])
    const face = layoutInstrumentFace({
      id   : 4,
      name : 'TEST',
      type : 'FMSYNTH',
      lines: FM_SCREEN,
      mods
    })
    // MOD1 (row 'MOD1    70') carries slot 1's mark on its bar.
    const mod1 = face.places.find((p) => p.cell.label === 'MOD1' && p.cell.screen === 'inst')
    expect(face.bars.find((bar) => bar.row === mod1?.row && !bar.under)?.slots).toEqual([1])
    // Slot 2 drives MOD AMT of slot 3: its AMT is underlined in slot 2's colour.
    const amt3 = face.places.find((p) => p.cell.screen === 'mods' && p.cell.slot === 3 && p.cell.label === 'AMT')
    expect(face.marks.find((mark) => mark.row === amt3?.row && mark.col === amt3?.col)?.slots).toEqual([2])
    expect(face.marks.some((mark) => mark.slots.includes(1) && mark.row !== mod1?.row)).toBe(false)
    // MOD BINV (seen on the device, not in the manual) drives the next slot like MOD BOTH.
    expect(modTarget({
      slot : 3,
      kind : 'LFO',
      type : 'LFO',
      dest : 'MOD BINV',
      cells: {}
    })).toMatchObject({
      screen: 'mods',
      slot  : 4,
      labels: ['AMT', 'ATK', 'HOLD', 'DEC', 'REL', 'BODY', 'FREQ']
    })
  })
})

describe('instrument on the device', () => {
  test('the exploration reads each instrument and its modulators, without editing', async () => {
    const device = demoSong()
    const fake   = new FakeM8(device)
    const model  = await exploreSong(fake, {
      pollMs         : 0,
      settleTimeoutMs: 400
    })
    expect(fake.forbidden).toEqual([])
    for (const id of usedItems(device).instruments) {
      expect(model.instruments[id].lines).toEqual(device.instruments[id].lines.map((line) => line.toLowerCase()))
      expect(model.instruments[id].mods?.filter(Boolean)).toEqual(device.instruments[id].mods?.map((line) => line.toLowerCase()).filter(Boolean))
    }
  })

  test('the M8 cursor on a value selects it on every panel of that instrument', () => {
    const model  = demoSong()
    const layout = new SongLayout(buildSongContext(model))
    const cursor = new DeviceCursor()
    // CUTOFF of instrument 05 (FM): line 17, x 8.
    const places = cursor.placesOf(layout.song, layout.tracks, {
      view      : 'inst',
      id        : 5,
      row       : null,
      column    : null,
      cursor    : {
        x: 8,
        y: 3 + 17
      },
      chainMarks: [],
      block     : null
    })
    expect(places.length).toBeGreaterThan(0)
    for (const place of places) expect(place).toMatchObject({
      kind  : 'instParam',
      screen: 'inst',
      line  : 17,
      x     : 8
    })
  })

  test('the Selection panel explains a value and what modulates it', () => {
    const model  = demoSong()
    const cutoff = describeSelection(buildSongContext(model), {
      kind      : 'instParam',
      instrument: 5,
      screen    : 'inst',
      line      : 17,
      x         : 8,
      table     : 5,
      track     : 0
    })
    expect(cutoff.title).toBe('CUTOFF · B0')
    expect(cutoff.parts.map((p) => p.text).join(' ')).toMatch(/Filter Cutoff/)
    expect(cutoff.facts.find(([label]) => label === 'Modulators')?.[1]).toMatch(/^MOD3 · ADSR ENV to CUTOFF/)
    const page    = instrumentPage(model.instruments[5])
    const attack  = page.slots[2].cells.ATK
    const modCell = describeSelection(buildSongContext(model), {
      kind      : 'instParam',
      instrument: 5,
      screen    : 'mods',
      line      : attack.line,
      x         : attack.x,
      table     : 5,
      track     : 0
    })
    expect(modCell.path).toContain('MOD3')
    expect(modCell.parts.map((p) => p.text).join(' ')).toMatch(/Attack/)
  })

  test('values edited on the device are folded in, modulators too', () => {
    const model  = demoSong()
    const before = model.instruments[1].lines
    const edited = before.map((line) => (line.startsWith('START') ? line.replace('START   08', 'START   40') : line))
    expect(absorbScreen(model, deviceScreen(edited))).toBe(true)
    expect(cellAt(instrumentPage(model.instruments[1]), 'inst', 10, 8)?.value).toBe(0x40)
    expect(model.instruments[1].mods).toBeDefined()
    const mods = instrumentModsLines(1, [{
      type: '03LFO',
      rows: [['DEST', '07CUTOFF'], ['AMT', '80'], ['OSC', '01SIN'], ['TRIG', '00FREE'], ['FREQ', '10']]
    }])
    expect(absorbScreen(model, deviceScreen(mods))).toBe(true)
    expect(instrumentPage(model.instruments[1]).slots[0].kind).toBe('LFO')
  })
})

describe('instrument cell descriptions', () => {
  const describe = (lines: string[], label: string, operator?: string, nth = 0) => {
    const instrument = {
      id  : 4,
      name: 'TEST',
      type: 'FMSYNTH',
      lines,
      mods: MODS_SCREEN
    }
    const model      = {
      ...demoSong(),
      instruments: { 4: instrument }
    }
    const cell       = instrumentPage(instrument).cells.filter((c) => c.label === label && c.operator === operator)[nth]
    return describeSelection(buildSongContext(model), {
      kind      : 'instParam',
      instrument: 4,
      screen    : 'inst',
      line      : cell.line,
      x         : cell.x,
      table     : 0,
      track     : 0
    }).parts.map((p) => p.text).join(' | ')
  }

  test('the four FM operators of a row are described alike, each with its own value', () => {
    for (const label of ['SHAPE', 'RATIO', 'LEV/FB']) {
      const texts = ['A', 'B', 'C', 'D'].map((operator) => describe(FM_SCREEN, label, operator).replace(`operator ${operator}`, 'operator X'))
      // Only the first sentence: the SDK words the info of shape A longer than B-D (fixed after 0.5.3).
      const head  = (text: string) => text.replace(/: \S+/, ': V').split(' | ')[0]
      for (const text of texts) expect(head(text)).toBe(head(texts[0]))
    }
    expect(describe(FM_SCREEN, 'SHAPE', 'D')).toContain('operator D: SIN')
    expect(describe(FM_SCREEN, 'SHAPE', 'B')).toContain('operator B: W0F')
    expect(describe(FM_SCREEN, 'LEV/FB', 'C')).toContain('80/00 (level 80, feedback 00)')
    expect(describe(FM_SCREEN, 'MOD', 'A')).toMatch(/Slot 1 .* operator A: 1>RAT \| MOD1 RAT: adds/)
    expect(describe(FM_SCREEN, 'MOD', 'A', 1)).toMatch(/Slot 2 .*operator A: \(empty\)/)
  })

  test('a Hypersynth chord is explained: intervals, chord names, notes over C-4', () => {
    const lines      = instrumentLines(5, 'HYPERSYN', 'T').map((line) => line.replace('00> 00 00 00 00 00 00', '00> 00 04 07 0B 0E 11'))
    const instrument = {
      id  : 5,
      name: 'T',
      type: 'HYPERSYN',
      lines,
      mods: MODS_SCREEN
    }
    const cell       = instrumentPage(instrument).cells.find((c) => c.label === 'CHORD')
    const facts      = Object.fromEntries(describeSelection(buildSongContext({
      ...demoSong(),
      instruments: { 5: instrument }
    }), {
      kind      : 'instParam',
      instrument: 5,
      screen    : 'inst',
      line      : cell?.line ?? 0,
      x         : cell?.x ?? 0,
      table     : 0,
      track     : 0
    }).facts)
    expect(facts.Chord).toContain('0 +4 +7 +11 +14 +17 semitones above the played note')
    expect(facts['Voices 1–3']).toBe('0 +4 +7: major chord')
    expect(facts['Voices 4–6']).toBe('+11 +14 +17: diminished chord')
    expect(facts.Bank).toMatch(/^00 of 00–0F/)
  })

  test('rows the SDK does not know are described', () => {
    const lines = (type: string) => instrumentLines(5, type, 'T')
    const at    = (type: string, label: string) => {
      const instrument = {
        id   : 5,
        name : 'T',
        type,
        lines: lines(type),
        mods : MODS_SCREEN
      }
      const cell       = instrumentPage(instrument).cells.find((c) => c.label === label)
      if (!cell) throw new Error(label)
      return describeSelection(buildSongContext({
        ...demoSong(),
        instruments: { 5: instrument }
      }), {
        kind      : 'instParam',
        instrument: 5,
        screen    : 'inst',
        line      : cell.line,
        x         : cell.x,
        table     : 0,
        track     : 0
      }).parts.map((p) => p.text).join(' | ')
    }
    expect(at('SAMPLER', 'LOOP ST')).toMatch(/Loop Start/)
    expect(at('SAMPLER', 'LENGTH')).toMatch(/Sample length/)
    expect(at('HYPERSYN', 'SHAPE')).toMatch(/\(SHAPE\): 00 SAW/)
    expect(at('HYPERSYN', 'CHORD')).toContain('00 > 00 00 00 00 00 00')
    expect(at('MIDI OUT', 'CCA CC:VAL')).toMatch(/Custom CC \(CC:VAL\): ---:--/)
    expect(at('EXTERNAL', 'CCA')).toMatch(/Custom CC \(CC:VAL\): 001:--/)
  })
})
