// How much happens where in a song, so the director films what is worth filming: busy phrases of
// busy tracks, not empty ones.

import { type Phrase, ROWS_PER_PHRASE, TRACKS } from '../song'
import type { SongContext } from '../songContext'

/** A phrase as it is played at one place, and how busy it is. */
export interface PhraseWeight {
  track : number
  /** First timeline row. */
  row   : number
  weight: number
  /** How much happens on each step of the phrase: a note one, an FX command a little more. */
  hits  : number[]
}

export interface Activity {
  /** Each track's phrases, by row. */
  tracks   : PhraseWeight[][]
  /** Each track's busyness: the sum of its phrases'. */
  busy     : number[]
  totalRows: number
}

/** Notes count one, each FX command one and a half: a phrase with commands is the more interesting to look at. */
export function phraseWeight(phrase: Phrase | undefined): number {
  let weight = 0
  for (const step of phrase?.steps ?? []) {
    if (step.note != null && step.note !== 'OFF') weight += 1
    for (const fx of step.fx) if (fx.cmd) weight += 1.5
  }
  return weight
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
  const tracks: PhraseWeight[][] = Array.from({ length: TRACKS }, () => [])
  for (const instance of song.timeline.instances) {
    tracks[instance.track].push({
      track : instance.track,
      row   : instance.row,
      weight: phraseWeight(song.model.phrases[instance.phrase]),
      hits  : phraseHits(song.model.phrases[instance.phrase])
    })
  }
  return {
    tracks,
    busy     : tracks.map((phrases) => phrases.reduce((sum, { weight }) => sum + weight, 0)),
    totalRows: song.timeline.totalRows
  }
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
