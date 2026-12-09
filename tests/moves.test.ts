// The camera moves of a shot: any combination of axes, each with its own timing, bending through
// a waypoint on a bar line; all of it placed on the music.

import { expect, test } from 'bun:test'
import { demoSong } from '../src/model/demo'
import { buildActivity } from '../src/model/director/activity'
import { AXES, type Axis, axisShare, moving, planTiming, poseAt } from '../src/model/director/moves'
import { seeded } from '../src/model/director/rng'
import { newMemory, type PlanInput, planShot, type Shot } from '../src/model/director/shots'
import { TRACKS } from '../src/model/song'
import { buildSongContext } from '../src/model/songContext'
import { DEFAULT_WALL_DEGREES } from '../src/model/viewOptions'

const input: PlanInput = {
  activity   : buildActivity(buildSongContext(demoSong())),
  playing    : Array.from({ length: TRACKS }, () => null),
  bpm        : 120,
  wallDegrees: DEFAULT_WALL_DEGREES
}

function shots(count: number, seed: number): Shot[] {
  const rng    = seeded(seed)
  const memory = newMemory()
  return Array.from({ length: count }, () => planShot(input, rng, memory))
}

const many = shots(800, 5)

test('shots move any combination of axes, at least one', () => {
  const combos = new Set<string>()
  for (const shot of many) {
    const axes = moving(shot.to, shot.from).filter((axis) => axis !== 'zoom' || shot.to.zoom !== shot.from.zoom)
    expect(axes.length).toBeGreaterThan(0)
    combos.add(axes.join('+'))
  }
  expect(combos.size).toBeGreaterThan(12)
  // Every axis is held in some shots and moves in others.
  for (const axis of AXES) {
    const moves = many.filter((shot) => shot.kind !== 'travel' && shot.to[axis] !== shot.from[axis])
    expect(moves.length).toBeGreaterThan(20)
    expect(moves.length).toBeLessThan(many.length - 20)
  }
})

test('whole-song shots turn, slide and glide, in combination', () => {
  const wholes = many.filter((shot) => shot.kind === 'overview')
  expect(wholes.length).toBeGreaterThan(20)
  expect(wholes.some((shot) => shot.to.yaw !== shot.from.yaw && shot.to.pan !== shot.from.pan && shot.to.sink !== shot.from.sink)).toBe(true)
  expect(wholes.some((shot) => shot.to.yaw === shot.from.yaw)).toBe(true)
  expect(wholes.some((shot) => shot.to.zoom !== shot.from.zoom)).toBe(true)
})

test('a waypoint is a whole number of bars in, and a shot over a bar may have one', () => {
  const bent = many.filter((shot) => shot.via)
  expect(bent.length).toBeGreaterThan(many.length * 0.25)
  for (const shot of bent) {
    expect(shot.bars).toBeGreaterThanOrEqual(2)
    const bar = shot.viaAt * shot.bars
    expect(Math.abs(bar - Math.round(bar))).toBeLessThan(1e-9)
    expect(shot.viaAt).toBeGreaterThan(0)
    expect(shot.viaAt).toBeLessThan(1)
  }
})

test('axes start and stop on beats of the stretch they move over', () => {
  const rng = seeded(3)
  for (let i = 0; i < 200; i += 1) {
    const timing = planTiming(rng)
    for (const axis of AXES) {
      const { lag, end } = timing[axis]
      expect((lag * 4) % 1).toBe(0)
      expect((end * 4) % 1).toBe(0)
      expect(end - lag).toBeGreaterThanOrEqual(0.5)
    }
  }
  // The axes of a shot are staggered: some wait, some finish early.
  expect(many.some((shot) => AXES.some((axis) => shot.timing[axis].lag > 0))).toBe(true)
  expect(many.some((shot) => AXES.some((axis) => shot.timing[axis].end < 1))).toBe(true)
})

test('the pose runs from the first to the last, continuously through a waypoint', () => {
  for (const shot of many) {
    const start = poseAt(shot, 0)
    const end   = poseAt(shot, 1)
    for (const axis of AXES) {
      expect(start[axis]).toBeCloseTo(shot.from[axis], 9)
      expect(end[axis]).toBeCloseTo(shot.to[axis], 9)
    }
    if (!shot.via) continue
    const before = poseAt(shot, shot.viaAt - 1e-6)
    const after  = poseAt(shot, shot.viaAt + 1e-6)
    for (const axis of AXES) {
      expect(before[axis]).toBeCloseTo(after[axis], 3)
      expect(after[axis]).toBeCloseTo(shot.via[axis], 3)
    }
  }
})

test('a held axis does not move, and the others move when they are timed to', () => {
  const shot = many.find((candidate) => candidate.via && moving(candidate.to, candidate.from).length > 1)
  expect(shot).toBeDefined()
  if (!shot) return
  const held = AXES.filter((axis: Axis) => shot.to[axis] === shot.from[axis])
  for (let step = 0; step <= 20; step += 1) {
    const pose = poseAt(shot, step / 20)
    for (const axis of held) expect(pose[axis]).toBeCloseTo(shot.from[axis], 9)
  }
})

test('an axis keeps its place until its lag, then arrives at its end', () => {
  const lagged = {
    lag: 0.5,
    end: 0.75
  }
  expect(axisShare(0.4, lagged, false)).toBe(0)
  expect(axisShare(0.75, lagged, false)).toBe(1)
  expect(axisShare(0.9, lagged, false)).toBe(1)
  expect(axisShare(0.625, lagged, false)).toBeCloseTo(0.5, 9)
  // Soft ends keep some speed: a waypoint is passed, not stopped at.
  const straight = {
    lag: 0,
    end: 1
  }
  expect(axisShare(0.05, straight, true)).toBeGreaterThan(axisShare(0.05, straight, false))
})
