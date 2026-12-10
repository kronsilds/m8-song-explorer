// How much happens where in a song, so the director films what is worth filming: phrases with
// notes in them, not empty ones, and what each track plays next, so it can be on a track as its
// notes come back.

import { PlayPath } from '../music/playPath'
import { type Phrase, type PhraseStep, ROWS_PER_PHRASE, TRACKS } from '../song'
import type { SongContext } from '../songContext'

/** A phrase as it is played at one place, and how busy it is. */
export interface PhraseWeight {
  track : number
  /** First timeline row. */
  row   : number
  weight: number
  /** How much happens on each step of the phrase: a note one, an FX command a little more. */
  hits  : number[]
  /** Notes it plays. */
  notes : number
  /** FX commands it holds. */
  fx    : number
  /** First row of the phrase the track plays after this one (HOPs aside), null when none follows. */
  next  : number | null
  /** The track comes back here from a rest: it has notes, the REST_BARS phrases before had none. */
  entry : boolean
}

export interface Activity {
  /** Each track's phrases, by row. */
  tracks   : PhraseWeight[][]
  /** Each track's busyness: the sum of its phrases'. */
  busy     : number[]
  totalRows: number
}

/** Phrases without a note that make the next one with notes an entry. */
const REST_BARS  = 2
/** What an FX command adds to a phrase that has notes. */
const FX_WEIGHT  = 0.25
/** A playhead this many steps from the end of its phrase counts as in the next one: a cut comes there. */
const LEAD_STEPS = 2

/** A step that sounds a note (not OFF, not at velocity 00). */
const sounds = (step: PhraseStep): boolean => step.note != null && step.note !== 'OFF' && step.vel !== 0

export function phraseNotes(phrase: Phrase | undefined): number {
  return (phrase?.steps ?? []).filter(sounds).length
}

export function phraseCommands(phrase: Phrase | undefined): number {
  return (phrase?.steps ?? []).reduce((sum, step) => sum + step.fx.filter((fx) => fx.cmd).length, 0)
}

/** Notes count one, and with them each FX command a quarter: a phrase without a note counts nothing, whatever commands it holds. */
export function phraseWeight(phrase: Phrase | undefined): number {
  const notes = phraseNotes(phrase)
  return notes ? notes + FX_WEIGHT * phraseCommands(phrase) : 0
}

/** What each step of a phrase does: a note counts one, a step with an FX command 0.4 more. */
export function phraseHits(phrase: Phrase | undefined): number[] {
  return Array.from({ length: ROWS_PER_PHRASE }, (_, index) => {
    const step = phrase?.steps[index]
    if (!step) return 0
    return (step.note != null && step.note !== 'OFF' ? 1 : 0) + (step.fx.some((fx) => fx.cmd) ? 0.4 : 0)
  })
}

export function buildActivity(song: SongContext): Activity {
  const tracks : PhraseWeight[][] = Array.from({ length: TRACKS }, () => [])
  const path   = new PlayPath(song.model)
  const rowOf  = new Map(song.timeline.instances.map((instance) => [instance.key, instance.row]))
  for (const { track, songRow, chainRow, row, phrase } of song.timeline.instances) {
    // The chain's next phrase, or after its last one the chain of the song row the track goes on to.
    const next = rowOf.get(`${track}:${songRow}:${chainRow + 1}`) ?? rowOf.get(`${track}:${path.nextRow(songRow, track)}:0`) ?? null
    tracks[track].push({
      track,
      row,
      weight: phraseWeight(song.model.phrases[phrase]),
      hits  : phraseHits(song.model.phrases[phrase]),
      notes : phraseNotes(song.model.phrases[phrase]),
      fx    : phraseCommands(song.model.phrases[phrase]),
      next,
      entry : false
    })
  }
  const activity: Activity = {
    tracks,
    busy     : tracks.map((phrases) => phrases.reduce((sum, { weight }) => sum + weight, 0)),
    totalRows: song.timeline.totalRows
  }
  markEntries(activity)
  return activity
}

/** The phrase a track plays after `phrase`. */
function after(activity: Activity, phrase: PhraseWeight): PhraseWeight | undefined {
  return phrase.next == null ? undefined : phraseAt(activity, phrase.track, phrase.next)
}

function markEntries(activity: Activity): void {
  for (const first of activity.tracks.flat()) {
    let phrase : PhraseWeight | undefined = first
    let rested = 0
    while (rested < REST_BARS && phrase && !phrase.notes) {
      phrase = after(activity, phrase)
      rested += 1
    }
    if (rested === REST_BARS && phrase?.notes) phrase.entry = true
  }
}

/** The phrases a track plays over the next `bars` bars, from the one at timeline row `row` on (undefined where it has none). */
export function upcoming(activity: Activity, track: number, row: number, bars: number): (PhraseWeight | undefined)[] {
  let phrase = phraseAt(activity, track, row)
  if (phrase && row - phrase.row >= ROWS_PER_PHRASE - LEAD_STEPS) phrase = after(activity, phrase)
  return Array.from({ length: bars }, () => {
    const here = phrase
    phrase     = here && after(activity, here)
    return here
  })
}

/** A track's phrase at a timeline row (none where the track has nothing). */
export function phraseAt(activity: Activity, track: number, row: number): PhraseWeight | undefined {
  const phrases = activity.tracks[track] ?? []
  let found     : PhraseWeight | undefined
  for (const phrase of phrases) {
    if (phrase.row > row) break
    found = phrase
  }
  return found && row < found.row + ROWS_PER_PHRASE ? found : undefined
}

/** How busy a track's phrase is at a timeline row (0 where it has none). */
export function weightAt(activity: Activity, track: number, row: number): number {
  return phraseAt(activity, track, row)?.weight ?? 0
}
