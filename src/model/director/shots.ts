// The director's shots, and how it plans the next one: what to look at, from where, for how many
// bars. It looks where the notes are; while the song plays it goes by what the tracks play over the
// coming bars, cuts a bar before a track comes back from a rest, and pushes in as it does. Pure and seeded: the same song, state and seed give the same shot. The 3D view plays a
// shot (scene/camera/shotPlayer); the screensaver chooses them (app/screensaver).

import { ROWS_PER_PHRASE } from '../song'
import { SIDE_PAST_WALL } from '../viewOptions'
import { type Activity, phraseAt, upcoming } from './activity'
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
  /** Unfolds their FX walls too: only where the phrases in view hold commands, else it is a wall of zeros. */
  fx    : boolean
  /** Turns an instrument panel of its track over to the instrument face while it lasts (needs the wall open). */
  face  : boolean
  /** The timeline row it looks at while the song does not play (a playing track's playhead leads otherwise). */
  row   : number
  /** Rows the view scrolls down while the song does not play. */
  drift : number
  /** Bars into the shot where its track comes back from a rest (the push-in arrives there), null otherwise. */
  drop  : number | null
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
/** The bars ahead a travel run is judged by, and the furthest a return from a rest is looked for. */
const RUN_BARS         = 4
const DROP_HORIZON     = 8
/** The most bars a shot arrives ahead of a return from a rest. */
const LEAD_BARS        = 1
/** What a track is worth to a shot that would open on a bar without a note of it. */
const QUIET_OPENING    = 0.25
/** FX commands a phrase in view needs, on average, for the FX wall to open. */
const FX_PER_PHRASE    = 2
/** Rows below the one shown that a stopped view still shows: it scrolls no further than the notes reach. */
const ROWS_BELOW       = 8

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

const isStopped = (input: PlanInput): boolean => input.playing.every((row) => row == null)

/**
 * How much a track is worth filming. Stopped: all it has. While the song plays: its notes over the
 * coming `bars`, far less the more of those bars have none, and less again when the next one has none.
 */
function interest(input: PlanInput, track: number, bars: number): number {
  const { activity, playing } = input
  if (isStopped(input)) return Math.sqrt(activity.busy[track] ?? 0)
  const row = playing[track]
  if (row == null) return 0
  const ahead    = upcoming(activity, track, row, bars)
  const notes    = ahead.reduce((sum, phrase) => sum + (phrase?.notes ?? 0), 0) / bars
  const sounding = ahead.filter((phrase) => phrase?.notes).length / bars
  return Math.sqrt(notes) * sounding ** 3 * (ahead[0]?.notes ? 1 : QUIET_OPENING)
}

/** Whether a track has a note to show now: stopped, anywhere; playing, in this bar or the next. */
function sounds(input: PlanInput, track: number): boolean {
  if (isStopped(input)) return (input.activity.busy[track] ?? 0) > 0
  const row = input.playing[track]
  return row != null && upcoming(input.activity, track, row, LEAD_BARS + 1).some((phrase) => phrase?.notes)
}

/**
 * The track to look at: one with notes (coming up, while the song plays); not the one just filmed
 * when another has notes, and rather not one of the last few. A close-up leans to the densest.
 */
function chooseSubject(input: PlanInput, rng: Rng, memory: DirectorMemory, bars: number, closeUp: boolean): number {
  const tracks   = [...input.activity.busy.keys()]
  const last     = memory.subjects.at(-1)
  const another  = tracks.some((track) => track !== last && sounds(input, track))
  const chosen   = pickWeighted(rng, tracks.map((track) => ({
    item  : track,
    weight: another && track === last ? 0 : interest(input, track, bars) ** (closeUp ? 3 : 1) * (memory.subjects.includes(track) ? 0.25 : 1)
  })))
  // Nothing coming anywhere: any track that plays, else any.
  const sounding = tracks.filter((track) => input.playing[track] != null)
  return chosen ?? pick(rng, sounding.length ? sounding : tracks)
}

/** The timeline row to look at on a track while the song stands still: a note in one of its fuller phrases. */
function chooseRow(input: PlanInput, rng: Rng, track: number, closeUp: boolean): number {
  const playingRow = input.playing[track]
  if (playingRow != null) return playingRow
  const phrases = input.activity.tracks[track] ?? []
  const found   = pickWeighted(rng, phrases.map((phrase) => ({
    item  : phrase,
    // A close-up goes where it is busiest; the others take any phrase with notes.
    weight: closeUp ? phrase.notes ** 2 : Math.sqrt(phrase.notes)
  })))
  if (!found) return phrases[0]?.row ?? 0
  return found.row + Math.max(0, found.hits.findIndex((hit) => hit >= 1))
}

/** The rows a stopped view may scroll down from `row` of a track and still show notes. */
function notesBelow(activity: Activity, track: number, row: number): number {
  const first = phraseAt(activity, track, row)
  if (!first) return 0
  let end = first.row + ROWS_PER_PHRASE
  while (phraseAt(activity, track, end)?.notes) end += ROWS_PER_PHRASE
  return Math.max(0, end - row - ROWS_BELOW)
}

/** Consecutive tracks to travel along, in the order the camera passes them; null when too few tracks have anything. */
function chooseRun(input: PlanInput, rng: Rng): number[] | null {
  const shown  = input.activity.busy.map((_, track) => interest(input, track, RUN_BARS))
  const length = pick(rng, TRAVEL_TRACKS)
  const runs   : { item: number[]; weight: number }[] = []
  for (let first = 0; first + length <= shown.length; first += 1) {
    const run = Array.from({ length }, (_, i) => first + i)
    // Every track of a run has something to show: an empty one is a gap in the walls.
    if (run.some((track) => shown[track] <= 0)) continue
    runs.push({
      item  : run,
      weight: run.reduce((sum, track) => sum + shown[track], 0)
    })
  }
  const run = pickWeighted(rng, runs)
  return run ? (rng() < 0.5 ? run : [...run].reverse()) : null
}

/** Where a travel looks while the song stands still: a row where most of its tracks have notes. */
function chooseRunRow(input: PlanInput, rng: Rng, run: number[]): number {
  const { activity } = input
  const playingRow   = input.playing[run[0]]
  if (playingRow != null) return playingRow
  const rows         = run.flatMap((track) => (activity.tracks[track] ?? []).filter((phrase) => phrase.notes).map((phrase) => phrase.row))
  return pickWeighted(rng, rows.map((row) => ({
    item  : row,
    // Better where the track it starts on has notes.
    weight: run.filter((track) => phraseAt(activity, track, row)?.notes).length ** 3 * (phraseAt(activity, run[0], row)?.notes ? 1 : 0.1)
  }))) ?? 0
}

/** The bar of a shot (`fewest` or later) where its playing track falls silent, so the shot can end there; `bars` when it plays on. */
function untilSilent(input: PlanInput, track: number, bars: number, fewest: number): number {
  const row = input.playing[track]
  if (row == null) return bars
  const at = upcoming(input.activity, track, row, bars).findIndex((phrase, bar) => bar >= fewest && !phrase?.notes)
  return at < 0 ? bars : at
}

/** The bars until some playing track has a note: 0 now, null while stopped or when none is in sight. */
function barsOfBreak(input: PlanInput): number | null {
  const found = input.playing.map((row, track) => (row == null ? -1 : upcoming(input.activity, track, row, DROP_HORIZON).findIndex((phrase) => phrase?.notes)))
  const first = Math.min(...found.filter((bar) => bar >= 0))
  return Number.isFinite(first) ? first : null
}

/** Whether the phrases a shot has in view (of all its tracks) hold enough commands to show their FX walls. */
function showsCommands(input: PlanInput, tracks: number[], row: number, bars: number): boolean {
  const { activity } = input
  const phrases      = tracks.flatMap((track) => {
    const playingRow = input.playing[track]
    return playingRow != null
      ? upcoming(activity, track, playingRow, bars)
      : [phraseAt(activity, track, row), phraseAt(activity, track, row + ROWS_PER_PHRASE)]
  })
  return phrases.reduce((sum, phrase) => sum + (phrase?.fx ?? 0), 0) >= FX_PER_PHRASE * phrases.length
}

/** A track that comes back from a rest, and in how many bars. */
interface Drop {
  track: number
  bar  : number
}

/**
 * The first return from a rest ahead that can still be met: within LEAD_BARS, or far enough for a
 * shot to end before it. The fullest, of several on the same bar; tracks filmed a moment ago are left out.
 */
function nextDrop(input: PlanInput, rng: Rng, memory: DirectorMemory, fewest: number): Drop | null {
  let bar       = DROP_HORIZON + 1
  const entries : { item: number; weight: number }[] = []
  input.playing.forEach((row, track) => {
    if (row == null || memory.subjects.includes(track)) return
    const ahead = upcoming(input.activity, track, row, DROP_HORIZON + 1)
    const at    = ahead.findIndex((phrase, index) => index > 0 && (index <= LEAD_BARS || index - LEAD_BARS >= fewest) && phrase?.entry)
    if (at < 0 || at > bar) return
    if (at < bar) entries.length = 0
    bar = at
    entries.push({
      item  : track,
      weight: ahead[at]?.notes ?? 0
    })
  })
  const track = pickWeighted(rng, entries)
  return track == null ? null : {
    track,
    bar
  }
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

/**
 * What a look becomes as a course: some of its moves, any combination, the others held; a sideways
 * slide and, whole-song, a glide down. With a `drop`, one straight move that pushes in and arrives
 * on that bar line.
 */
function courseOf(kind: ShotKind, look: Look, rng: Rng, bars: number, drop: number | null): Course {
  const whole  = kind === 'overview'
  const from   : Pose = {
    ...look.from,
    zoom: look.zoomFrom,
    pan : 0,
    sink: 0
  }
  const to     : Pose = {
    ...look.to,
    zoom: look.zoom,
    pan : sign(rng) * (whole ? between(rng, 0.08, 0.2) : between(rng, 0.15, 0.4)),
    sink: whole ? between(rng, 0.3, 0.8) : 0
  }
  const course = planCourse(rng, from, to, bars, MOVABLE[kind], BEND_CHANCE)
  if (drop == null) return course
  return {
    ...course,
    from  : {
      ...course.from,
      zoom: from.zoom
    },
    to    : {
      ...course.to,
      zoom: to.zoom
    },
    via   : null,
    timing: {
      ...course.timing,
      zoom: {
        lag: 0,
        end: drop / bars
      }
    }
  }
}

/**
 * The next shot, and a note of it in `memory`. A track that comes back from a rest within LEAD_BARS
 * gets this shot. For one further off, a shot that could not leave room for another before it is
 * cut or stretched to end a bar before the return, so the next one is on it. In a break (no note
 * anywhere in the bar) it pulls back to the whole song until the notes come back, and a shot of a
 * track ends where that track falls silent.
 */
export function planShot(input: PlanInput, rng: Rng, memory: DirectorMemory): Shot {
  const stopped = isStopped(input)
  const fewest  = fewestBars(input.bpm)
  const coming  = stopped ? null : nextDrop(input, rng, memory, fewest)
  const now     = coming != null && coming.bar <= LEAD_BARS ? coming : null
  const run     = now ? null : chooseRun(input, rng)
  const silent  = now || stopped ? null : barsOfBreak(input)
  const pause   = silent != null && silent > 0 && memory.kinds.at(-1) !== 'overview' ? silent : null
  const kind    = pause != null ? 'overview' : (pickWeighted(
    rng,
    (Object.keys(KINDS) as ShotKind[]).map((candidate) => ({
      item  : candidate,
      weight: candidate === memory.kinds.at(-1) || (candidate === 'travel' && !run) || (candidate === 'overview' && now) ? 0 : KINDS[candidate].weight
    })),
  ) ?? 'front')
  let bars      = Math.max(pick(rng, KINDS[kind].bars), fewest)
  if (now) bars = Math.max(bars, now.bar + 1)
  else if (pause != null) bars = Math.max(fewest, Math.min(pause, bars))
  else if (coming && coming.bar - 1 >= fewest && coming.bar - 1 - bars < fewest) bars = coming.bar - 1
  const turned = run && run[0] === memory.subjects.at(-1) ? [...run].reverse() : run
  const tracks = kind === 'travel' && turned ? turned : [now ? now.track : chooseSubject(input, rng, memory, bars, kind === 'close')]
  const row    = kind === 'travel' ? chooseRunRow(input, rng, tracks) : chooseRow(input, rng, tracks[0], kind === 'close')
  // A shot of a track ends where it falls silent: one that waited for a return, after the notes that came.
  if (kind !== 'overview' && kind !== 'travel') bars = untilSilent(input, tracks[0], bars, now ? Math.max(fewest, now.bar + 1) : fewest)
  memory.kinds.push(kind)
  // A whole-song shot is on no track.
  if (kind !== 'overview') memory.subjects.push(tracks.at(-1) ?? tracks[0])
  if (memory.kinds.length > REMEMBERED) memory.kinds.shift()
  if (memory.subjects.length > REMEMBERED) memory.subjects.shift()
  const look = compose(kind, rng, input.wallDegrees)
  const way  = courseOf(kind, look, rng, bars, now?.bar ?? null)
  const face = look.open && rng() < FACE_CHANCE[kind]
  // A close-up stays on the notes: its walls (tables of mostly zeros) open only to show the instrument face.
  const open = look.open && (kind !== 'close' || face)
  return {
    kind,
    bars,
    tracks,
    row,
    drift: stopped && kind !== 'travel' && kind !== 'overview' ? Math.min(notesBelow(input.activity, tracks[0], row), Math.round(between(rng, 4, 12))) : 0,
    drop : now?.bar ?? null,
    ...way,
    open,
    fx   : open && showsCommands(input, tracks, row, bars),
    face
  }
}
