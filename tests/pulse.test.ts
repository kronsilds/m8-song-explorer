// The screensaver's pulse: read from the notes, the kicks on the accents, the tinted background,
// and the director's frames carrying them.

import { expect, test } from 'bun:test'
import { demoSong } from '../src/model/demo'
import { type Activity, buildActivity } from '../src/model/director/activity'
import { BEATS_PER_BAR } from '../src/model/director/beatClock'
import { Director } from '../src/model/director/director'
import { accentsOf, inferPulse, Pump, pulseProfile, STEPS_PER_BAR } from '../src/model/director/pulse'
import { hueAt, showBackground } from '../src/model/director/tint'
import { luminance } from '../src/model/palette'
import { buildSongContext } from '../src/model/songContext'
import { DEFAULT_WALL_DEGREES } from '../src/model/viewOptions'

/** An activity of one track whose phrases have these hits (one array per phrase, at rows 0, 16, ...). */
function activityOf(...phrases: number[][][]): Activity {
  const tracks = phrases.map((track, index) => track.map((hits, at) => ({
    track : index,
    row   : at * STEPS_PER_BAR,
    weight: hits.reduce((sum, hit) => sum + hit, 0),
    hits,
    notes : hits.filter((hit) => hit >= 1).length,
    fx    : 0,
    next  : null,
    entry : false
  })))
  return {
    tracks,
    busy     : tracks.map((track) => track.reduce((sum, phrase) => sum + phrase.weight, 0)),
    totalRows: STEPS_PER_BAR * 2
  }
}

const steps = (...on: number[]): number[] => Array.from({ length: STEPS_PER_BAR }, (_, step) => (on.includes(step) ? 1 : 0))

test('the profile counts the hits of every step, the most being 1', () => {
  const activity = activityOf([steps(0, 4, 8, 12)], [steps(0, 8)])
  const profile  = pulseProfile(activity, [null, null])
  expect(profile[0]).toBe(1)
  expect(profile[8]).toBe(1)
  expect(profile[4]).toBeCloseTo(0.5, 6)
  expect(profile[1]).toBe(0)
})

test('while the song plays, the profile is that of the phrases playing', () => {
  const activity = activityOf([steps(0, 4, 8, 12), steps(2, 6, 10, 14)], [steps(1)])
  const first    = pulseProfile(activity, [0, null])
  expect(first[0]).toBe(1)
  expect(first[2]).toBe(0)
  const second = pulseProfile(activity, [STEPS_PER_BAR + 3, null])
  expect(second[2]).toBe(1)
  expect(second[0]).toBe(0)
  // The second track does not play, so its hit does not count.
  expect(second[1]).toBe(0)
})

test('the pulse is the beat grid the hits fall on', () => {
  expect(inferPulse(steps(0, 4, 8, 12))).toMatchObject({
    period: 4,
    offset: 0
  })
  expect(inferPulse(steps(2, 6, 10, 14))).toMatchObject({
    period: 4,
    offset: 2
  })
  expect(inferPulse(steps(0, 2, 4, 6, 8, 10, 12, 14))).toMatchObject({
    period: 2,
    offset: 0
  })
  expect(inferPulse(steps(0, 8)).period).toBe(8)
  expect(inferPulse(steps(0, 4, 8, 12)).strength).toBeGreaterThan(0.5)
})

test('with nothing played the pulse is a beat from the downbeat, weakly', () => {
  const pulse = inferPulse(new Array(STEPS_PER_BAR).fill(0))
  expect(pulse).toEqual({
    period  : 4,
    offset  : 0,
    strength: 0
  })
  const accents = accentsOf(new Array(STEPS_PER_BAR).fill(0), pulse)
  expect(accents[0]).toBeGreaterThan(accents[4])
  expect(accents[4]).toBeGreaterThan(0)
  expect(accents[1]).toBe(0)
})

test('the accents follow the hits, and the downbeat kicks hardest of equals', () => {
  const profile = steps(0, 4, 8, 12).map((hit) => hit)
  const pulse   = inferPulse(profile)
  const accents = accentsOf(profile, pulse)
  expect(accents[0]).toBe(1)
  expect(accents[4]).toBeGreaterThan(0.9)
  expect(accents[1]).toBe(0)
  for (const accent of accents) {
    expect(accent).toBeGreaterThanOrEqual(0)
    expect(accent).toBeLessThanOrEqual(1)
  }
})

test('the pump kicks as each accent step is reached and dies away', () => {
  const accents = new Array<number>(STEPS_PER_BAR).fill(0)
  accents[4]    = 0.8
  const pump    = new Pump()
  // 60 fps at 120 BPM: a beat lasts 30 frames.
  const per     = 1 / 30
  const seen    : number[] = []
  for (let beat = 0; beat < 3; beat += per) seen.push(pump.frame(beat, accents))
  // Nothing until step 4 (beat 1), where the kick is its accent, then it falls.
  expect(Math.max(...seen.slice(0, 29))).toBe(0)
  const at = seen.findIndex((level) => level > 0)
  expect(at).toBeGreaterThanOrEqual(29)
  expect(at).toBeLessThanOrEqual(31)
  expect(seen[at]).toBeCloseTo(0.8, 6)
  expect(seen[at + 10]).toBeLessThan(seen[at])
  expect(seen[at + 29]).toBeLessThan(0.1)
})

test('the camera takes at most one soft kick a beat, however fast the pulse', () => {
  // A kick on every other step (8th notes): 5 a second at 160 BPM.
  const accents = Array.from({ length: STEPS_PER_BAR }, (_, step) => (step % 2 === 0 ? 1 : 0))
  const pump    = new Pump()
  const per     = 1 / 60
  const sharp   : number[] = []
  const soft    : number[] = []
  for (let beat = 0; beat < 8; beat += per) {
    sharp.push(pump.frame(beat, accents))
    soft.push(pump.camera)
  }
  const peaks = (series: number[]): number => series.filter((value, i) => i > 0 && i < series.length - 1 && value > 0.2 && value >= series[i - 1] && value > series[i + 1]).length
  // The sharp kick peaks on each accent (16 in 8 beats), the camera's about once a beat.
  expect(peaks(sharp)).toBeGreaterThanOrEqual(14)
  expect(peaks(soft)).toBeLessThanOrEqual(9)
  // Its attack is not a jump: no frame moves it by more than a fifth.
  const steps = soft.slice(1).map((value, i) => Math.abs(value - soft[i]))
  expect(Math.max(...steps)).toBeLessThan(0.2)
  expect(Math.max(...soft)).toBeLessThanOrEqual(1)
})

test('the pump does not kick when the clock is moved back onto the music', () => {
  const accents = new Array<number>(STEPS_PER_BAR).fill(1)
  const pump    = new Pump()
  pump.frame(3.9, accents)
  pump.frame(4.05, accents)
  // Slewed back by half a beat: the steps it passes again make no new kick.
  const after = pump.frame(3.6, accents)
  expect(after).toBeLessThanOrEqual(1)
  const before = pump.frame(3.6, accents)
  expect(before).toBe(after)
})

test('the tinted background keeps the lightness of the theme, near enough, and moves with the hue', () => {
  for (const base of ['#000000', '#0b0b12', '#f4f7f6']) {
    const baseLuminance = luminance(base)
    for (let hue = 0; hue < 360; hue += 45) {
      const calm = showBackground(base, hue, 0)
      const kick = showBackground(base, hue, 1)
      // A dark background gets lighter and stays dark; a light one gets darker and stays light.
      expect(Math.abs(luminance(calm) - baseLuminance)).toBeLessThan(0.12)
      expect(Math.abs(luminance(kick) - baseLuminance)).toBeLessThan(0.3)
      // The dark ones stay dark, the light one stays light: text keeps its contrast.
      if (baseLuminance < 0.5) expect(luminance(kick)).toBeLessThan(0.15)
      else expect(luminance(kick)).toBeGreaterThan(0.5)
      expect(Math.sign(luminance(kick) - luminance(calm)) * (baseLuminance > 0.5 ? -1 : 1)).toBeGreaterThanOrEqual(0)
    }
  }
  expect(showBackground('#000000', 0, 0)).not.toBe(showBackground('#000000', 180, 0))
  expect(hueAt(256, 10)).toBeCloseTo(10, 6)
  expect(hueAt(0, 300)).toBe(300)
})

// ---------------------------------------------------------------------------
// The director's frames

const song     = buildSongContext(demoSong())
const activity = buildActivity(song)
const MS       = 1000 / 60

function run(seconds: number, bpm: number, playing: (number | null)[]) {
  const director = new Director(5)
  const frames   = []
  for (let t = 0; t < seconds * 1000; t += MS) {
    frames.push(director.frame({
      ms         : MS,
      bpm,
      playheads  : playing.map((row) => (row == null ? null : {
        row,
        exact: true,
        step : 0,
        phase: 0
      })),
      activity,
      wallDegrees: DEFAULT_WALL_DEGREES
    }))
  }
  return frames
}

test('a stopped song still kicks on the beat and its hue drifts', () => {
  const frames = run(20, 120, [null, null, null, null, null, null, null, null])
  expect(Math.max(...frames.map((frame) => frame.pump))).toBeGreaterThan(0.5)
  // The kick comes beat by beat: at 120 BPM there are about 40 in 20 seconds, so many rises.
  const rises = frames.filter((frame, i) => i > 0 && frame.pump > frames[i - 1].pump + 0.2).length
  expect(rises).toBeGreaterThan(20)
  const hues = frames.map((frame) => frame.hue)
  expect(Math.max(...hues) - Math.min(...hues)).toBeGreaterThan(10)
  for (const frame of frames) {
    expect(frame.pump).toBeGreaterThanOrEqual(0)
    expect(frame.pump).toBeLessThanOrEqual(1)
    expect(frame.hue).toBeGreaterThanOrEqual(0)
    expect(frame.hue).toBeLessThan(360)
  }
})

test('the pulse is read again each bar', () => {
  const frames = run(10, 120, [0, null, null, null, null, null, null, null])
  const pulse  = frames.at(-1)?.pulse
  expect(pulse).toBeDefined()
  expect([2, 4, 8]).toContain(pulse?.period ?? 0)
  expect(frames[0]?.beat ?? Number.NaN).toBeLessThan(BEATS_PER_BAR)
})
