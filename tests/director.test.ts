// The screensaver's director: musical time, what is worth filming, and the shots it plans.

import { expect, test } from 'bun:test'
import { demoSong } from '../src/model/demo'
import { buildActivity, phraseAt, weightAt } from '../src/model/director/activity'
import { BEATS_PER_BAR, BeatClock, beatInBarOf } from '../src/model/director/beatClock'
import { Director, type DirectorFrame, type PlayheadReading } from '../src/model/director/director'
import { between, pickWeighted, seeded } from '../src/model/director/rng'
import { newMemory, type PlanInput, planShot, type Shot } from '../src/model/director/shots'
import { TRACKS } from '../src/model/song'
import { buildSongContext } from '../src/model/songContext'
import { DEFAULT_WALL_DEGREES } from '../src/model/viewOptions'

const activity = buildActivity(buildSongContext(demoSong()))

const input = (overrides: Partial<PlanInput> = {}): PlanInput => ({
  activity,
  playing    : Array.from({ length: TRACKS }, () => null),
  bpm        : 120,
  wallDegrees: DEFAULT_WALL_DEGREES,
  ...overrides
})

/** Plans many shots in a row, the way the screensaver does. */
function planMany(count: number, seed: number, planInput: PlanInput = input()): Shot[] {
  const rng    = seeded(seed)
  const memory = newMemory()
  return Array.from({ length: count }, () => planShot(planInput, rng, memory))
}

test('the same seed gives the same numbers, another seed other ones', () => {
  const draw = (seed: number) => Array.from({ length: 5 }, ((rng) => () => rng())(seeded(seed)))
  expect(draw(7)).toEqual(draw(7))
  expect(draw(7)).not.toEqual(draw(8))
  for (const value of draw(3)) expect(value >= 0 && value < 1).toBe(true)
  expect(between(seeded(1), 5, 6)).toBeGreaterThanOrEqual(5)
})

test('a weighted choice never takes an item without weight', () => {
  const rng = seeded(11)
  for (let i = 0; i < 200; i += 1) {
    expect(pickWeighted(rng, [{
      item  : 'a',
      weight: 0
    }, {
      item  : 'b',
      weight: 3
    }, {
      item  : 'c',
      weight: -1
    }])).toBe('b')
  }
  expect(pickWeighted(rng, [{
    item  : 'a',
    weight: 0
  }])).toBeUndefined()
})

test('the clock counts beats from the tempo', () => {
  const clock = new BeatClock()
  clock.advance(500, 120)
  expect(clock.beat).toBeCloseTo(1, 6)
  clock.advance(250, 60)
  expect(clock.beat).toBeCloseTo(1.25, 6)
  expect(BeatClock.barLineAtOrAfter(0)).toBe(0)
  expect(BeatClock.barLineAtOrAfter(0.01)).toBe(BEATS_PER_BAR)
  expect(BeatClock.barLineAtOrAfter(8)).toBe(8)
})

test('the clock eases toward where the music is, the short way round, and jumps when far', () => {
  const clock = new BeatClock()
  clock.beat  = 3.9
  clock.lock(0.1)
  // 0.2 beats ahead, across the bar line: it moves forward, not back through the bar.
  expect(clock.beat).toBeGreaterThan(3.9)
  expect(clock.beat).toBeLessThan(4.1)
  clock.beat = 8.2
  clock.lock(2)
  // Far from it: onto it at once.
  expect(clock.beat % BEATS_PER_BAR).toBeCloseTo(2, 6)
  for (let i = 0; i < 60; i += 1) clock.lock(1)
  expect(clock.beat % BEATS_PER_BAR).toBeCloseTo(1, 2)
})

test('close-ups push in tight, lean, and go where a track is busiest, walls shut unless a face is shown', () => {
  const shots = planMany(600, 7).filter((shot) => shot.kind === 'close')
  expect(shots.length).toBeGreaterThan(40)
  const rows: number[] = []
  for (const shot of shots) {
    expect(shot.to.zoom).toBeLessThan(0.55)
    expect(shot.open).toBe(shot.face)
    expect(Math.abs(shot.from.roll)).toBeGreaterThanOrEqual(5)
    expect(Math.abs(shot.from.pitch)).toBeGreaterThanOrEqual(14)
    // The stopped song's close-up row is a phrase with notes or FX in it.
    const phrase = phraseAt(activity, shot.tracks[0], shot.row)
    expect(phrase?.hits[shot.row - phrase.row]).toBeGreaterThanOrEqual(1)
    rows.push(phrase?.weight ?? 0)
  }
  const average    = rows.reduce((sum, weight) => sum + weight, 0) / rows.length
  const allPhrases = activity.tracks.flat().filter((phrase) => phrase.weight > 0)
  const overall    = allPhrases.reduce((sum, phrase) => sum + phrase.weight, 0) / allPhrases.length
  expect(average).toBeGreaterThan(overall)
})

test('the angles are dramatic: leans and tips are common', () => {
  const shots   = planMany(600, 11).filter((shot) => shot.kind !== 'overview')
  const leaning = shots.filter((shot) => Math.abs(shot.from.roll) >= 4)
  expect(leaning.length / shots.length).toBeGreaterThan(0.3)
  expect(shots.filter((shot) => shot.to.zoom < 0.7).length / shots.length).toBeGreaterThan(0.3)
})

test('some shots turn an instrument panel over, only with the wall open and never on the whole-song or travel shots', () => {
  const shots = planMany(900, 21)
  const faced = shots.filter((shot) => shot.face)
  for (const shot of faced) {
    expect(shot.open).toBe(true)
    expect(shot.kind).not.toBe('overview')
    expect(shot.kind).not.toBe('travel')
  }
  // Sometimes: a fifth to a half of the shots that could (a close-up's walls open only for a face, so it is not counted).
  const could = shots.filter((shot) => shot.open && !['overview', 'travel', 'close'].includes(shot.kind))
  const rate  = faced.filter((shot) => shot.kind !== 'close').length / could.length
  expect(rate).toBeGreaterThan(0.2)
  expect(rate).toBeLessThan(0.55)
  expect(shots.filter((shot) => shot.kind === 'close' && shot.face).length).toBeGreaterThan(10)
})

test('a playing track says where it is in its bar', () => {
  expect(beatInBarOf(0, 0)).toBe(0)
  expect(beatInBarOf(6, 0.5)).toBeCloseTo(1.625, 6)
  expect(beatInBarOf(16, 0)).toBe(0)
  expect(beatInBarOf(31, 0.5)).toBeCloseTo(3.875, 6)
})

test('the activity of the demo song says which tracks and phrases have something', () => {
  expect(activity.busy).toHaveLength(TRACKS)
  expect(activity.busy.some((busy) => busy > 0)).toBe(true)
  const first = activity.tracks.flat().find((phrase) => phrase.weight > 0)
  expect(first).toBeDefined()
  expect(weightAt(activity, first?.track ?? 0, first?.row ?? 0)).toBe(first?.weight ?? -1)
  expect(weightAt(activity, 0, 1_000_000)).toBe(0)
})

test('planned shots follow the rules of the grammar', () => {
  const shots = planMany(300, 42)
  shots.forEach((shot, i) => {
    // A shot is another kind than the one before it.
    if (i > 0) expect(shot.kind).not.toBe(shots[i - 1].kind)
    expect(shot.bars).toBeGreaterThanOrEqual(1)
    expect(Number.isInteger(shot.bars)).toBe(true)
    expect(shot.tracks.length).toBeGreaterThanOrEqual(1)
    for (const track of shot.tracks) expect(track >= 0 && track < TRACKS).toBe(true)
    for (const view of [shot.from, shot.to]) {
      expect(view.yaw).toBeGreaterThanOrEqual(-20)
      expect(view.yaw).toBeLessThanOrEqual(74)
      expect(Math.abs(view.pitch)).toBeLessThanOrEqual(28)
    }
    expect(shot.to.zoom).toBeGreaterThan(0.3)
    expect(shot.to.zoom).toBeLessThanOrEqual(1)
    expect(shot.drift).toBeGreaterThanOrEqual(0)
    expect(shot.row).toBeGreaterThanOrEqual(0)
    if (shot.kind === 'travel') {
      expect(shot.tracks.length).toBeGreaterThanOrEqual(3)
      expect(shot.open).toBe(true)
      // Consecutive tracks, one way along the song.
      const step = shot.tracks[1] - shot.tracks[0]
      expect(Math.abs(step)).toBe(1)
      shot.tracks.forEach((track, at) => {
        expect(track).toBe(shot.tracks[0] + step * at)
      })
      expect(shot.drift).toBe(0)
    } else {
      expect(shot.tracks).toHaveLength(1)
    }
  })
  // Every kind of shot comes up.
  expect(new Set(shots.map((shot) => shot.kind)).size).toBe(8)
})

test('a seed repeats the show', () => {
  expect(planMany(20, 5)).toEqual(planMany(20, 5))
  expect(planMany(20, 5)).not.toEqual(planMany(20, 6))
})

test('a shot lasts long enough to see, whatever the tempo', () => {
  for (const bpm of [60, 99, 120, 160, 220]) {
    for (const shot of planMany(60, bpm, input({ bpm }))) {
      const seconds = shot.bars * (240 / bpm)
      // Long enough, unless one more bar would already be the longest it is allowed.
      expect(seconds).toBeGreaterThanOrEqual(Math.min(3.5, 240 / bpm))
    }
  }
})

test('while the song plays, a shot looks at a track that plays and follows its row', () => {
  const playing = Array.from({ length: TRACKS }, (_, track) => (track === 1 || track === 3 ? 32 : null))
  const shots   = planMany(200, 9, input({ playing }))
  for (const shot of shots) {
    if (shot.kind === 'travel') continue
    expect([1, 3]).toContain(shot.tracks[0])
    expect(shot.row).toBe(32)
    expect(shot.drift).toBe(0)
  }
})

test('no shot stays on the track just filmed when another has notes', () => {
  // The whole-song shots are on no track: the one before them counts.
  const shots = planMany(400, 3).filter((shot) => shot.kind !== 'overview')
  shots.forEach((shot, i) => {
    if (i > 0) expect(shot.tracks[0]).not.toBe(shots[i - 1].tracks.at(-1))
  })
})

test('an empty song still gets shots', () => {
  const empty = {
    tracks   : Array.from({ length: TRACKS }, () => []),
    busy     : Array.from({ length: TRACKS }, () => 0),
    totalRows: 0
  }
  const shots = planMany(40, 1, input({ activity: empty }))
  expect(shots).toHaveLength(40)
  expect(shots.every((shot) => shot.kind !== 'travel')).toBe(true)
})

// ---------------------------------------------------------------------------
// The director frame by frame

const FRAME_MS = 1000 / 60

/** Runs the director for `seconds` of frames; `heads` gives the playheads at each moment (ms). */
function runShow(seconds: number, bpm: number, heads: (ms: number) => (PlayheadReading | null)[] = () => Array.from({ length: TRACKS }, () => null), seed = 1): DirectorFrame[] {
  const director = new Director(seed)
  const frames   : DirectorFrame[] = []
  for (let ms = 0; ms < seconds * 1000; ms += FRAME_MS) {
    frames.push(director.frame({
      ms         : FRAME_MS,
      bpm,
      playheads  : heads(ms),
      activity,
      wallDegrees: DEFAULT_WALL_DEGREES
    }))
  }
  return frames
}

/** The playheads of a song that plays at `musicBpm`, with its bar line `offset` beats away from the director's start. */
const playingAt = (musicBpm: number, offset: number) => (ms: number): PlayheadReading[] => {
  const beatInBar = (((ms * musicBpm) / 60000 + offset) % BEATS_PER_BAR + BEATS_PER_BAR) % BEATS_PER_BAR
  const steps     = beatInBar * 4
  return Array.from({ length: TRACKS }, (_, track) => ({
    row  : track < 4 ? 32 : null,
    exact: true,
    step : Math.floor(steps),
    phase: steps - Math.floor(steps)
  }))
}

/** The frames where a shot begins. */
const cuts = (frames: DirectorFrame[]): DirectorFrame[] => frames.filter((frame) => frame.cut)

test('a stopped song: each cut comes on the bar line where the last shot ended', () => {
  const frames = runShow(120, 128)
  const found  = cuts(frames)
  expect(found.length).toBeGreaterThan(10)
  found.slice(1).forEach((cut, i) => {
    const before = found[i]
    // The last shot's end is a bar line, the next shot starts there, and the cut comes within a frame of it.
    expect(before.end % BEATS_PER_BAR).toBe(0)
    expect(cut.start).toBe(before.end)
    expect(cut.beat - cut.start).toBeGreaterThanOrEqual(0)
    expect(cut.beat - cut.start).toBeLessThan(0.06)
    // A shot lasts whole bars.
    expect((cut.end - cut.start) / BEATS_PER_BAR).toBe(cut.shot.bars)
  })
})

test('a shot goes from nothing to all of itself, never back', () => {
  const frames = runShow(60, 99)
  let last     = 0
  for (const frame of frames) {
    if (frame.cut) last = 0
    expect(frame.progress).toBeGreaterThanOrEqual(last - 1e-9)
    expect(frame.progress).toBeLessThanOrEqual(1)
    last = frame.progress
  }
  const found = cuts(frames)
  expect(frames.find((frame) => frame === found[1])?.progress).toBeLessThan(0.01)
})

test('while the song plays, cuts land on the bar lines of the music, whatever offset it starts at', () => {
  for (const offset of [0, 0.7, 1.3, 2.9]) {
    const frames = runShow(90, 128, playingAt(128, offset))
    // The music's bar position at each cut: near 0.
    const late   = cuts(frames).slice(2)
    expect(late.length).toBeGreaterThan(5)
    for (const cut of late) {
      const index     = frames.indexOf(cut)
      const beatInBar = (((index * FRAME_MS * 128) / 60000 + offset) % BEATS_PER_BAR + BEATS_PER_BAR) % BEATS_PER_BAR
      expect(Math.min(beatInBar, BEATS_PER_BAR - beatInBar)).toBeLessThan(0.15)
    }
  }
})

test('the cuts stay on the music when its tempo is not quite the one the director counts with', () => {
  const frames = runShow(120, 128, playingAt(131, 0.4))
  for (const cut of cuts(frames).slice(3)) {
    const index     = frames.indexOf(cut)
    const beatInBar = (((index * FRAME_MS * 131) / 60000 + 0.4) % BEATS_PER_BAR + BEATS_PER_BAR) % BEATS_PER_BAR
    expect(Math.min(beatInBar, BEATS_PER_BAR - beatInBar)).toBeLessThan(0.25)
  }
})

test('after a long stall (a hidden page) the next shot starts at once and still ends on a bar line', () => {
  const director = new Director(4)
  const input    = {
    ms         : FRAME_MS,
    bpm        : 120,
    playheads  : [],
    activity,
    wallDegrees: DEFAULT_WALL_DEGREES
  }
  for (let i = 0; i < 120; i += 1) director.frame(input)
  const stalled = director.frame({
    ...input,
    ms: 30000
  })
  expect(stalled.cut).toBe(true)
  expect(stalled.start).toBeCloseTo(stalled.beat, 6)
  expect(stalled.end % BEATS_PER_BAR).toBe(0)
  expect(stalled.end - stalled.beat).toBeGreaterThanOrEqual(1)
  expect(stalled.progress).toBeGreaterThanOrEqual(0)
  expect(stalled.progress).toBeLessThanOrEqual(1)
})

test('the same seed directs the same show', () => {
  const kinds = (seed: number) => cuts(runShow(60, 128, undefined, seed)).map((cut) => cut.shot.kind)
  expect(kinds(3)).toEqual(kinds(3))
  expect(kinds(3)).not.toEqual(kinds(4))
})
