// The director's shots, and how it plans the next one: what to look at, from where, for how many
// bars. Pure and seeded: the same song, state and seed give the same shot. The 3D view plays a
// shot (scene/camera/shotPlayer); the screensaver chooses them (app/screensaver).

import { SIDE_PAST_WALL } from '../viewOptions'
import { type Activity, weightAt } from './activity'
import { type Angles, type Axis, type Course, type Pose, planCourse } from './moves'
import { between, pick, pickWeighted, type Rng } from './rng'

export type { Angles } from './moves'

export type ShotKind = 'overview' | 'front' | 'turn' | 'orbit' | 'low' | 'high' | 'close' | 'travel'

export interface Shot extends Course {
  kind  : ShotKind
  /** Bars it lasts. */
  bars  : number
  /** The track it looks at; for a travel, the tracks it passes in turn. */
  tracks: number[]
  /** Unfolds the walls of its tracks while it lasts. */
  open  : boolean
  /** Turns an instrument panel of its track over to the instrument face while it lasts (needs the wall open). */
  face  : boolean
  /** The timeline row it looks at while the song does not play (a playing track's playhead leads otherwise). */
  row   : number
  /** Rows the view scrolls down while the song does not play. */
  drift : number
}

export interface PlanInput {
  activity   : Activity
  /** The timeline row each track plays now, null for a track that does not play; all null while the song is stopped. */
  playing    : (number | null)[]
  bpm        : number
  /** How far the walls are turned from the front, in degrees. */
  wallDegrees: number
}

/** What the director shot lately, so it does not repeat itself. */
export interface DirectorMemory {
  kinds   : ShotKind[]
  subjects: number[]
}

export const newMemory = (): DirectorMemory => ({
  kinds   : [],
  subjects: []
})

/** A shot lasts at least this long (seconds): shorter ones are a blur. */
const MIN_SHOT_SECONDS = 3.5
const REMEMBERED       = 3
/** The view's own limits (yaw and pitch, degrees), kept inside so the camera never has to be pushed back. */
const YAW_RANGE        = [-20, 74] as const
const PITCH_RANGE      = [-28, 28] as const
/** Phrases of a travel run. */
const TRAVEL_TRACKS    = [3, 4, 5] as const

/** The chance a shot with open walls also turns an instrument panel over to its face. */
const FACE_CHANCE: Record<ShotKind, number> = {
  overview: 0,
  front   : 0.25,
  turn    : 0.35,
  orbit   : 0.4,
  low     : 0.3,
  high    : 0.3,
  close   : 0.5,
  travel  : 0
}

const KINDS: Record<ShotKind, { weight: number; bars: readonly number[] }> = {
  overview: {
    weight: 1,
    bars  : [2, 4]
  },
  front   : {
    weight: 2,
    bars  : [2, 4]
  },
  turn    : {
    weight: 2,
    bars  : [2, 4]
  },
  orbit   : {
    weight: 3,
    bars  : [4, 4, 2]
  },
  low     : {
    weight: 2,
    bars  : [2, 4]
  },
  high    : {
    weight: 2,
    bars  : [2, 4]
  },
  close   : {
    weight: 3.5,
    bars  : [2, 2, 4]
  },
  travel  : {
    weight: 2.5,
    bars  : [4, 8]
  }
}

const clamp  = (value: number, [low, high]: readonly [number, number]): number => Math.min(high, Math.max(low, value))
const sign   = (rng: Rng): 1 | -1 => (rng() < 0.5 ? 1 : -1)
const angles = (yaw: number, pitch: number, roll = 0): Angles => ({
  yaw  : clamp(yaw, YAW_RANGE),
  pitch: clamp(pitch, PITCH_RANGE),
  roll
})

/** The fewest bars a shot may last at this tempo. */
function fewestBars(bpm: number): number {
  const barSeconds = 240 / Math.max(30, bpm)
  return Math.max(1, Math.ceil(MIN_SHOT_SECONDS / barSeconds))
}

/** The track to look at: a busy one (a playing one while the song plays), not one filmed a moment ago. */
function chooseSubject(input: PlanInput, rng: Rng, memory: DirectorMemory): number {
  const { activity, playing } = input
  const stopped               = playing.every((row) => row == null)
  const candidates            = activity.busy.map((busy, track) => {
    const row    = playing[track]
    const weight = stopped ? busy : row == null ? 0 : weightAt(activity, track, row) + 1
    return {
      item  : track,
      weight: Math.sqrt(weight) * (memory.subjects.includes(track) ? 0.25 : 1)
    }
  })
  return pickWeighted(rng, candidates) ?? pick(rng, [...activity.busy.keys()])
}

/** The timeline row to look at on a track while the song stands still: one of its busier phrases. */
function chooseRow(input: PlanInput, rng: Rng, track: number, closeUp: boolean): number {
  const playingRow = input.playing[track]
  if (playingRow != null) return playingRow
  const phrases = input.activity.tracks[track] ?? []
  // A close-up goes where it is busiest; the others take any phrase with something in it.
  return pickWeighted(rng, phrases.map((phrase) => ({
    item  : phrase.row,
    weight: closeUp ? phrase.weight ** 2 + 0.01 : Math.sqrt(phrase.weight) + 0.1
  }))) ?? 0
}

/** Consecutive tracks to travel along, in the order the camera passes them; null when too few tracks have anything. */
function chooseRun(input: PlanInput, rng: Rng): number[] | null {
  const { busy } = input.activity
  const length   = pick(rng, TRAVEL_TRACKS)
  const runs     : { item: number[]; weight: number }[] = []
  for (let first = 0; first + length <= busy.length; first += 1) {
    const run = Array.from({ length }, (_, i) => first + i)
    // Every track of a run has something to show: an empty one is a gap in the walls.
    if (run.some((track) => busy[track] <= 0)) continue
    runs.push({
      item  : run,
      weight: Math.sqrt(run.reduce((sum, track) => sum + busy[track], 0))
    })
  }
  const run = pickWeighted(rng, runs)
  return run ? (rng() < 0.5 ? run : [...run].reverse()) : null
}

/** What `kind` looks like: the angles it starts and ends at, how far it pushes in, whether it opens the walls. */
interface Look {
  from    : Angles
  to      : Angles
  /** The distance it starts at and ends at, as multiples of the distance that frames its subject. */
  zoomFrom: number
  zoom    : number
  open    : boolean
}

function compose(kind: ShotKind, rng: Rng, wallDegrees: number): Look {
  const turn = sign(rng)
  switch (kind) {
    case 'overview': {
      // The whole song, orbited: it turns, tips, leans, slides along and glides down, while the view pushes in or pulls back.
      const start    = turn > 0 ? between(rng, -12, 2) : between(rng, 12, 26)
      const pitch    = between(rng, 2, 10)
      const pullBack = rng() < 0.5
      return {
        from    : angles(start, pitch, turn * between(rng, 2, 5)),
        to      : angles(start + turn * between(rng, 18, 34), between(rng, 12, 24), turn * between(rng, 0, 2)),
        zoomFrom: pullBack ? between(rng, 0.55, 0.7) : 1,
        zoom    : pullBack ? 1 : between(rng, 0.55, 0.75),
        open    : false
      }
    }
    case 'front': {
      const yaw   = turn * between(rng, 4, 14)
      const pitch = between(rng, 2, 12)
      return {
        from    : angles(yaw, pitch),
        to      : angles(yaw + turn * between(rng, 6, 14), pitch + between(rng, -6, 6), turn * between(rng, 0, 3)),
        zoomFrom: 1,
        zoom    : between(rng, 0.62, 0.85),
        open    : rng() < 0.45
      }
    }
    case 'turn': {
      const yaw   = between(rng, 18, 26)
      const pitch = between(rng, 14, 20)
      return {
        from    : angles(yaw, pitch),
        to      : angles(yaw + between(rng, 6, 12), pitch - between(rng, 2, 6)),
        zoomFrom: 1,
        zoom    : 0.9,
        open    : true
      }
    }
    case 'orbit': {
      const start = turn > 0 ? between(rng, -12, 2) : between(rng, 48, 60)
      return {
        from    : angles(start, between(rng, 2, 10)),
        to      : angles(start + turn * between(rng, 45, 62), rng() < 0.35 ? -between(rng, 8, 18) : between(rng, 12, 24), turn * between(rng, 0, 4)),
        zoomFrom: 1,
        zoom    : between(rng, 0.68, 0.88),
        open    : true
      }
    }
    case 'low': {
      const roll = turn * between(rng, 4, 8)
      const yaw  = between(rng, 12, 36)
      return {
        from    : angles(yaw, -between(rng, 20, 28), roll),
        to      : angles(yaw + between(rng, 6, 16), -between(rng, 8, 16), roll * 0.4),
        zoomFrom: 1,
        zoom    : between(rng, 0.6, 0.8),
        open    : true
      }
    }
    case 'high': {
      const roll = turn * between(rng, 4, 8)
      const yaw  = between(rng, -14, 10)
      return {
        from    : angles(yaw, between(rng, 22, 28), roll),
        to      : angles(yaw + between(rng, 4, 14), between(rng, 10, 18), roll * 0.4),
        zoomFrom: 1,
        zoom    : between(rng, 0.6, 0.8),
        open    : rng() < 0.5
      }
    }
    case 'close': {
      // Right up to a busy phrase, tipped and leaning, the angle swinging across it.
      const roll  = turn * between(rng, 5, 9)
      const start = turn > 0 ? between(rng, 0, 14) : between(rng, 34, 52)
      const tilt  = rng() < 0.5 ? 1 : -1
      return {
        from    : angles(start, tilt * between(rng, 14, 24), roll),
        to      : angles(start + turn * between(rng, 14, 30), tilt * between(rng, 4, 14), roll * 0.3),
        zoomFrom: 1,
        zoom    : between(rng, 0.38, 0.52),
        open    : true
      }
    }
    case 'travel': {
      const yaw = wallDegrees + SIDE_PAST_WALL + between(rng, -4, 4)
      return {
        from    : angles(yaw, between(rng, 0, 6)),
        to      : angles(yaw + between(rng, -4, 4), between(rng, 0, 6)),
        zoomFrom: 1,
        zoom    : 1,
        open    : true
      }
    }
  }
}

/** Which of the six moves a kind of shot may make: a travel pans along its tracks on its own, only a whole-song shot sinks. */
const MOVABLE: Record<ShotKind, readonly Axis[]> = {
  overview: ['yaw', 'pitch', 'roll', 'zoom', 'pan', 'sink'],
  front   : ['yaw', 'pitch', 'roll', 'zoom', 'pan'],
  turn    : ['yaw', 'pitch', 'roll', 'zoom', 'pan'],
  orbit   : ['yaw', 'pitch', 'roll', 'zoom', 'pan'],
  low     : ['yaw', 'pitch', 'roll', 'zoom', 'pan'],
  high    : ['yaw', 'pitch', 'roll', 'zoom', 'pan'],
  close   : ['yaw', 'pitch', 'roll', 'zoom', 'pan'],
  travel  : ['yaw', 'pitch', 'roll', 'zoom']
}

/** The chance a shot over two bars or more bends through a waypoint. */
const BEND_CHANCE = 0.55

/** What a look becomes as a course: some of its moves, any combination, the others held; a sideways slide and, whole-song, a glide down. */
function courseOf(kind: ShotKind, look: Look, rng: Rng, bars: number): Course {
  const whole = kind === 'overview'
  const from  : Pose = {
    ...look.from,
    zoom: look.zoomFrom,
    pan : 0,
    sink: 0
  }
  const to    : Pose = {
    ...look.to,
    zoom: look.zoom,
    pan : sign(rng) * (whole ? between(rng, 0.08, 0.2) : between(rng, 0.15, 0.4)),
    sink: whole ? between(rng, 0.3, 0.8) : 0
  }
  return planCourse(rng, from, to, bars, MOVABLE[kind], BEND_CHANCE)
}

/** The next shot, and a note of it in `memory`. */
export function planShot(input: PlanInput, rng: Rng, memory: DirectorMemory): Shot {
  const run     = chooseRun(input, rng)
  const kind    = pickWeighted(
    rng,
    (Object.keys(KINDS) as ShotKind[]).map((candidate) => ({
      item  : candidate,
      weight: candidate === memory.kinds.at(-1) || (candidate === 'travel' && !run) ? 0 : KINDS[candidate].weight
    })),
  ) ?? 'front'
  const tracks  = kind === 'travel' && run ? run : [chooseSubject(input, rng, memory)]
  const row     = chooseRow(input, rng, tracks[0], kind === 'close')
  const fewest  = fewestBars(input.bpm)
  const bars    = Math.max(pick(rng, KINDS[kind].bars), fewest)
  const stopped = input.playing.every((playingRow) => playingRow == null)
  const room    = Math.max(0, input.activity.totalRows - row - 20)
  memory.kinds.push(kind)
  memory.subjects.push(tracks[0])
  if (memory.kinds.length > REMEMBERED) memory.kinds.shift()
  if (memory.subjects.length > REMEMBERED) memory.subjects.shift()
  const look = compose(kind, rng, input.wallDegrees)
  const way  = courseOf(kind, look, rng, bars)
  return {
    kind,
    bars,
    tracks,
    row,
    drift: stopped && kind !== 'travel' && kind !== 'overview' ? Math.min(room, Math.round(between(rng, 4, 12))) : 0,
    ...way,
    open : look.open,
    face : look.open && rng() < FACE_CHANCE[kind]
  }
}
