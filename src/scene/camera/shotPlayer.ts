// Plays the director's shots on the camera: each starts with a cut to its framing and moves from
// its first angles to its last by a share of its length, which the screensaver measures in
// beats, so the moves end on the bar line where the next cut comes. The camera is put on its goal
// every frame (no easing lag), so what the clock says is what the screen shows. A turn goes
// around the track the way a turn by hand does, so the track stays in its place on screen. The
// accents of the song's pulse kick the view in a little and lean it (`pump`).

import { MathUtils, type Vector3 } from 'three'
import type { Angles, Shot } from '../../model/director/shots'
import { smoothstep } from '../shapes'
import type { HandCamera } from './handCamera'
import type { Navigator } from './navigator'
import type { CameraRig } from './rig'

const radians   = MathUtils.degToRad
/** What a full kick does: the share of the distance it pushes in, and the degrees it leans. */
const PUMP_ZOOM = 0.05
const PUMP_ROLL = 0.8

const lerp    = (from: number, to: number, share: number): number => from + (to - from) * share

export class ShotPlayer {
  private shot     : Shot | null = null
  /** The distance that framed the subject when the shot began. */
  private distance = 1
  /** A travel's first and last place (the target). */
  private route    : { from: Vector3; to: Vector3 } | null = null

  constructor(
    private readonly rig: CameraRig,
    private readonly navigator: Navigator,
    private readonly hand: HandCamera,
  ) {}

  /** The cut: opens the walls the shot wants, and frames its subject at its first angles. */
  begin(shot: Shot): void {
    const { navigator, rig } = this
    this.shot                = shot
    this.route               = null
    if (shot.kind === 'overview') {
      navigator.closeOpened()
      navigator.view('overview')
      this.distance = rig.goal.distance
      rig.jump()
      return
    }
    if (shot.open) navigator.openTracks(shot.tracks)
    else navigator.closeOpened()
    const [subject] = shot.tracks
    const { from }  = shot
    // Which rows are in view decides which panels an open wall shows, so the view is put on its row first, and again once framed.
    navigator.holdTrack(subject)
    this.scroll(0)
    navigator.frameTrack(subject, radians(from.yaw), radians(from.pitch), radians(from.roll))
    this.scroll(0)
    this.distance = rig.goal.distance
    if (shot.kind === 'travel') {
      this.route = {
        from: navigator.trackPivot(subject),
        to  : navigator.trackPivot(shot.tracks.at(-1) ?? subject)
      }
    } else {
      this.hand.turnStarted(subject)
    }
    rig.jump()
  }

  /** The playhead leads while the song plays; else the shot's own row, scrolling down as it goes. */
  private scroll(progress: number): void {
    const { shot, navigator } = this
    if (!shot) return
    if (!navigator.aimAtPlayhead()) navigator.showRow(shot.tracks[0], shot.row, shot.drift * progress)
  }

  /** `progress` (0 to 1) of the shot has gone by; `pump` (0 to 1) is how hard the last accent kicked. */
  frame(progress: number, pump = 0): void {
    const { shot, rig, navigator } = this
    if (!shot) return
    const share   = smoothstep(0, 1, progress)
    const goal    = rig.goal
    // An accent pushes the view in for a moment and leans it a little.
    goal.distance = this.distance * lerp(1, shot.zoom, share) * (1 - PUMP_ZOOM * pump)
    if (shot.kind !== 'overview') {
      const way  : [Angles, Angles] = [shot.from, shot.to]
      goal.yaw   = radians(lerp(way[0].yaw, way[1].yaw, share))
      goal.pitch = radians(lerp(way[0].pitch, way[1].pitch, share))
      goal.roll  = radians(lerp(way[0].roll, way[1].roll, share) + (way[0].roll < 0 ? -PUMP_ROLL : PUMP_ROLL) * pump)
      if (this.route) {
        // The view is over the track the travel has reached.
        navigator.holdTrack(shot.tracks[Math.round(share * (shot.tracks.length - 1))])
        goal.target.x = lerp(this.route.from.x, this.route.to.x, share)
        goal.target.z = lerp(this.route.from.z, this.route.to.z, share)
      } else {
        navigator.holdTrack(shot.tracks[0])
        this.hand.turnedByHand()
      }
      this.scroll(progress)
    }
    rig.jump()
  }

  /** The show is over: no shot, and no track held. */
  end(): void {
    this.shot  = null
    this.route = null
    this.hand.turnEnded()
  }
}
