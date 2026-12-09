// How a shot's camera moves: any combination of yaw, pitch, roll, zoom, pan (sideways) and sink
// (down the song) moves while the others stay put. Each moving axis has its own start and end
// inside the shot, and a shot may bend through a waypoint. Everything is placed on the music: a
// waypoint falls on a bar line, an axis starts and stops on a beat, so the camera arrives and
// leans with the pulse. Pure.

import { between, type Rng } from './rng'

/** Camera angles in degrees: yaw turns away from the front (positive: toward the walls), pitch looks down when positive, roll leans. */
export interface Angles {
  yaw  : number
  pitch: number
  roll : number
}

export type Axis = 'yaw' | 'pitch' | 'roll' | 'zoom' | 'pan' | 'sink'

export const AXES: readonly Axis[] = ['yaw', 'pitch', 'roll', 'zoom', 'pan', 'sink']

/** Where an axis moves inside a stretch of the shot, as shares of it: it waits until `lag`, arrives at `end`. */
export interface Stagger {
  lag: number
  end: number
}

export type Timing = Record<Axis, Stagger>

/**
 * The camera at one moment. Angles are degrees; `zoom` is the distance as a multiple of the one
 * that frames the subject (below 1: closer); `pan` slides the view sideways and `sink` glides it
 * down, both as a share of a length the player chooses (the view's half height, or the song's
 * width for a whole-song shot's pan).
 */
export interface Pose extends Angles {
  zoom: number
  pan : number
  sink: number
}

export interface Course {
  from  : Pose
  to    : Pose
  /** A waypoint the move bends through, null for one straight move. */
  via   : Pose | null
  /** Where the waypoint is, as a share of the shot: a whole number of bars in. */
  viaAt : number
  timing: Timing
}

/** A beat is a quarter of a bar; staggers use these shares, so an axis starts and stops on a beat of a stretch of whole bars. */
const LAGS = [0, 0.25, 0.5] as const
const ENDS = [0.75, 1] as const

/** How far each axis may stray from the straight line at a waypoint. */
const BEND: Record<Axis, number> = {
  yaw  : 8,
  pitch: 6,
  roll : 3,
  zoom : 0.08,
  pan  : 0.1,
  sink : 0.1
}

/** How likely each axis is to be one of the moving ones. */
const MOVES = 0.6

/** Every axis starts at 0 and ends at 1. */
export const STRAIGHT: Timing = {
  yaw  : {
    lag: 0,
    end: 1
  },
  pitch: {
    lag: 0,
    end: 1
  },
  roll : {
    lag: 0,
    end: 1
  },
  zoom : {
    lag: 0,
    end: 1
  },
  pan  : {
    lag: 0,
    end: 1
  },
  sink : {
    lag: 0,
    end: 1
  }
}

const smooth = (x: number): number => x * x * (3 - 2 * x)

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x))

/** An axis's share of a stretch (0 to 1) at `local` (0 to 1) of it; `soft` keeps some speed at the ends so a waypoint is passed, not stopped at. */
export function axisShare(local: number, stagger: Stagger, soft: boolean): number {
  const x = clamp01((local - stagger.lag) / (stagger.end - stagger.lag))
  return soft ? 0.5 * x + 0.5 * smooth(x) : smooth(x)
}

/** Each axis its own start (none, a beat or two late) and end (a beat early, or none), at least two beats long. */
export function planTiming(rng: Rng): Timing {
  const timing = { ...STRAIGHT }
  for (const axis of AXES) {
    const lag    = LAGS[Math.floor(rng() * LAGS.length)]
    const end    = ENDS[Math.floor(rng() * ENDS.length)]
    timing[axis] = {
      lag,
      end: Math.max(end, lag + 0.5)
    }
  }
  return timing
}

/** True for the axes of `pose` that differ from `other`. */
export const moving = (pose: Pose, other: Pose): Axis[] => AXES.filter((axis) => pose[axis] !== other[axis])

/**
 * A course between two poses where only some axes move, any combination of them (at least one of
 * `movable` that has somewhere to go, each with the same chance): the others stay as they are at the start, a zoom at its
 * close end. Over two bars or more it may bend through a waypoint on a bar line near the middle.
 */
export function planCourse(rng: Rng, from: Pose, to: Pose, bars: number, movable: readonly Axis[], bend: number): Course {
  // Only an axis that has somewhere to go can move.
  const able   = movable.filter((axis) => from[axis] !== to[axis])
  const pool   = able.length ? able : movable
  const picked = pool.filter(() => rng() < MOVES)
  const chosen = picked.length ? picked : [pool[Math.floor(rng() * pool.length)]]
  const start  = { ...from }
  const end    = { ...from }
  for (const axis of AXES) {
    if (chosen.includes(axis)) end[axis] = to[axis]
  }
  // A zoom that does not move stays where the shot means to be.
  if (!chosen.includes('zoom')) start.zoom = end.zoom = to.zoom
  const timing = planTiming(rng)
  if (bars < 2 || rng() >= bend) {
    return {
      from : start,
      to   : end,
      via  : null,
      viaAt: 0.5,
      timing
    }
  }
  const bar = Math.min(bars - 1, Math.max(1, Math.round(bars * between(rng, 0.35, 0.65))))
  const at  = bar / bars
  const via = { ...start }
  for (const axis of chosen) {
    const straight = start[axis] + (end[axis] - start[axis]) * at
    via[axis]      = axis === 'zoom' ? Math.max(0.3, straight * (1 + between(rng, -BEND.zoom, BEND.zoom * 1.5))) : straight + between(rng, -BEND[axis], BEND[axis])
  }
  return {
    from : start,
    to   : end,
    via,
    viaAt: at,
    timing
  }
}

/** The pose `progress` (0 to 1) through the shot. */
export function poseAt(course: Course, progress: number): Pose {
  const { via, viaAt, timing } = course
  let a                        = course.from
  let b                        = course.to
  let local                    = progress
  if (via) {
    if (progress < viaAt) {
      b     = via
      local = progress / viaAt
    } else {
      a     = via
      local = (progress - viaAt) / (1 - viaAt)
    }
  }
  const soft = via != null
  const at   = (axis: Axis): number => a[axis] + (b[axis] - a[axis]) * axisShare(local, timing[axis], soft)
  return {
    yaw  : at('yaw'),
    pitch: at('pitch'),
    roll : at('roll'),
    zoom : at('zoom'),
    pan  : at('pan'),
    sink : at('sink')
  }
}
