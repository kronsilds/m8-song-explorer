// The director goes where the notes are: not to empty phrases, and onto a track as it comes back
// from a rest.

import { expect, test } from 'bun:test'
import { buildActivity, phraseWeight, upcoming } from '../src/model/director/activity'
import { poseAt } from '../src/model/director/moves'
import { seeded } from '../src/model/director/rng'
import { newMemory, type PlanInput, planShot, type Shot } from '../src/model/director/shots'
import { emptyModel, emptyStep, type Phrase, ROWS_PER_PHRASE, TRACKS } from '../src/model/song'
import { buildSongContext } from '../src/model/songContext'
import { DEFAULT_WALL_DEGREES } from '../src/model/viewOptions'

/** A phrase with a note every `every` steps (0: none). */
const phrase = (id: number, every: number): Phrase => ({
  id,
  steps: Array.from({ length: ROWS_PER_PHRASE }, (_, step) => (every && step % every === 0 ? {
    ...emptyStep(),
    note: 'C-4'
  } : emptyStep()))
})

const BUSY  = 1
const REST  = 0
const QUIET = 2

/** A one-row song: each track's chain plays these phrases (BUSY, QUIET, REST), a bar each. */
function activityOf(...tracks: number[][]) {
  const model          = emptyModel('demo')
  model.phrases[REST]  = phrase(REST, 0)
  model.phrases[BUSY]  = phrase(BUSY, 2)
  model.phrases[QUIET] = phrase(QUIET, 8)
  model.song[0]        = Array.from({ length: TRACKS }, (_, track) => (tracks[track] ? track : null))
  tracks.forEach((phrases, track) => {
    model.chains[track] = {
      id  : track,
      rows: phrases.map((id) => ({
        phrase   : id,
        transpose: 0
      }))
    }
  })
  return buildActivity(buildSongContext(model))
}

const bars = (id: number, count: number): number[] => new Array<number>(count).fill(id)

/** Input with the given tracks playing from timeline row `row`. */
const playing = (activity: PlanInput['activity'], count: number, row = 0, bpm = 120): PlanInput => ({
  activity,
  playing    : Array.from({ length: TRACKS }, (_, track) => (track < count ? row : null)),
  bpm,
  wallDegrees: DEFAULT_WALL_DEGREES
})

const first = (input: PlanInput, seed: number): Shot => planShot(input, seeded(seed), newMemory())
const SEEDS = Array.from({ length: 200 }, (_, seed) => seed + 1)

test('a phrase without a note counts nothing, whatever commands it holds', () => {
  const commands = phrase(3, 0)
  for (const step of commands.steps) step.fx[0] = {
    cmd: 'VOL',
    val: 0
  }
  expect(phraseWeight(commands)).toBe(0)
  const silent = phrase(4, 4)
  for (const step of silent.steps) step.vel = 0
  expect(phraseWeight(silent)).toBe(0)
  expect(phraseWeight(phrase(5, 4))).toBe(4)
})

test('what a track plays next goes along its chain and round to its start', () => {
  const activity = activityOf([BUSY, REST, QUIET])
  expect(upcoming(activity, 0, 0, 5).map((found) => found?.notes)).toEqual([8, 0, 2, 8, 0])
  // At the very end of a phrase the next one counts as now.
  expect(upcoming(activity, 0, 15, 2).map((found) => found?.notes)).toEqual([0, 2])
})

test('a return after two bars of rest or more is an entry, after one it is not', () => {
  const activity = activityOf([BUSY, REST, REST, BUSY, REST, QUIET])
  expect(activity.tracks[0].map((found) => found.entry)).toEqual([false, false, false, true, false, false])
})

test('a playing track with only empty phrases ahead is not filmed', () => {
  const input = playing(activityOf(bars(REST, 8), bars(BUSY, 8), bars(REST, 8), bars(QUIET, 8)), 4)
  for (const seed of SEEDS) {
    const shot = first(input, seed)
    expect([1, 3]).toContain(shot.tracks[0])
    expect(shot.drop).toBeNull()
  }
})

test('while the song plays, two tracks with notes take turns, one alone is kept', () => {
  for (const seed of SEEDS.slice(0, 20)) {
    const rng    = seeded(seed)
    const memory = newMemory()
    const two    = playing(activityOf(bars(BUSY, 8), bars(QUIET, 8)), 2)
    let last     = -1
    for (let i = 0; i < 20; i += 1) {
      const shot = planShot(two, rng, memory)
      if (shot.kind === 'overview') continue
      expect(shot.tracks[0]).not.toBe(last)
      last = shot.tracks[0]
    }
    const one = playing(activityOf(bars(BUSY, 8), bars(REST, 8)), 2)
    for (let i = 0; i < 6; i += 1) expect(planShot(one, rng, memory).tracks).toEqual([0])
  }
})

test('stopped, the view goes to rows with notes and scrolls no further than they reach', () => {
  const activity = activityOf([REST, REST, BUSY, REST, REST, REST], bars(REST, 6))
  const stopped  : PlanInput = playing(activity, 0)
  for (const seed of SEEDS) {
    const shot = first(stopped, seed)
    expect(shot.tracks).toEqual([0])
    expect(shot.row).toBe(2 * ROWS_PER_PHRASE)
    expect(shot.row + shot.drift).toBeLessThanOrEqual(3 * ROWS_PER_PHRASE)
  }
})

test('in a break the view pulls back to the whole song, until the notes return', () => {
  const soon = playing(activityOf([REST, REST, BUSY, BUSY, BUSY, BUSY], bars(REST, 6)), 2, ROWS_PER_PHRASE)
  // The notes a bar off: that is within the lead, so the shot is on them already.
  for (const seed of SEEDS) expect(first(soon, seed).drop).toBe(1)
  const long = playing(activityOf([...bars(REST, 4), ...bars(BUSY, 4)], bars(REST, 8)), 2)
  for (const seed of SEEDS) {
    const shot = first(long, seed)
    expect(shot.kind).toBe('overview')
    expect(shot.bars).toBeLessThanOrEqual(4)
  }
})

test('the FX walls open only where the phrases in view hold commands', () => {
  const plain = activityOf(bars(BUSY, 8))
  for (const seed of SEEDS) expect(first(playing(plain, 1), seed).fx).toBe(false)
  const loaded = {
    ...plain,
    tracks: plain.tracks.map((phrases) => phrases.map((found) => ({
      ...found,
      fx: 6
    })))
  }
  const shots  = SEEDS.map((seed) => first(playing(loaded, 1), seed))
  for (const shot of shots) expect(shot.fx).toBe(shot.open)
  expect(shots.some((shot) => shot.fx)).toBe(true)
})

test('a track about to come back gets the shot, and the push-in arrives on its bar', () => {
  // Track 2 rests two more bars and drops on the third.
  const input = playing(activityOf(bars(BUSY, 8), [REST, REST, REST, BUSY, BUSY, BUSY, BUSY, BUSY]), 2, 2 * ROWS_PER_PHRASE)
  for (const seed of SEEDS) {
    const shot = first(input, seed)
    expect(shot.tracks).toEqual([1])
    expect(shot.drop).toBe(1)
    expect(shot.bars).toBeGreaterThanOrEqual(2)
    expect(shot.kind).not.toBe('overview')
    expect(shot.kind).not.toBe('travel')
    expect(shot.to.zoom).toBeLessThan(shot.from.zoom)
    const arrival = 1 / shot.bars
    expect(poseAt(shot, arrival).zoom).toBeCloseTo(shot.to.zoom, 6)
    expect(poseAt(shot, arrival / 2).zoom).toBeGreaterThan(shot.to.zoom)
  }
})

test('a shot that waited for a return ends once the notes it waited for stop', () => {
  // A bar of rest, one bar of notes, rest again: at 60 BPM a shot may be a single bar, so this one is two.
  const activity = activityOf(bars(BUSY, 8), [REST, REST, BUSY, REST, REST, REST, REST, REST])
  for (const seed of SEEDS) {
    const shot = first(playing(activity, 2, ROWS_PER_PHRASE, 60), seed)
    expect(shot.tracks).toEqual([1])
    expect(shot.drop).toBe(1)
    expect(shot.bars).toBe(2)
  }
})

test('a return further off ends the shot a bar before it, so the next one is there', () => {
  // Track 2 comes back in 5 bars: no shot runs past bar 4, and the shot at bar 4 is on it.
  const activity = activityOf(bars(BUSY, 12), [...bars(REST, 5), ...bars(BUSY, 7)])
  for (const seed of SEEDS) {
    const rng    = seeded(seed)
    const memory = newMemory()
    let bar      = 0
    let shot     = planShot(playing(activity, 2), rng, memory)
    while (shot.drop == null) {
      expect(shot.tracks).not.toContain(1)
      bar  += shot.bars
      expect(bar).toBeLessThanOrEqual(4)
      shot = planShot(playing(activity, 2, bar * ROWS_PER_PHRASE), rng, memory)
    }
    expect(shot.tracks).toEqual([1])
    expect(bar + shot.drop).toBe(5)
  }
})

test('a track that just had a shot is not forced back by its next return', () => {
  const activity = activityOf(bars(BUSY, 8), [REST, REST, BUSY, REST, REST, BUSY, REST, REST])
  const rng      = seeded(1)
  const memory   = newMemory()
  const one      = planShot(playing(activity, 2, ROWS_PER_PHRASE), rng, memory)
  expect(one.drop).toBe(1)
  expect(planShot(playing(activity, 2, 4 * ROWS_PER_PHRASE), rng, memory).drop).toBeNull()
})
