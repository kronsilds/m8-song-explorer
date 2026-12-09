// Plays the director's shots on the camera: each starts with a cut to its framing and moves from
// its first angles to its last by a share of its length, which the screensaver measures in
// beats, so the moves end on the bar line where the next cut comes. The camera is put on its goal
// every frame (no easing lag), so what the clock says is what the screen shows. A turn goes
// around the track the way a turn by hand does, so the track stays in its place on screen. The
// accents of the song's pulse kick the view in a little and lean it (`pump`).

import { MathUtils, type Vector3 } from 'three'
import { poseAt } from '../../model/director/moves'
import type { Shot } from '../../model/director/shots'
import { smoothstep } from '../shapes'
import type { HandCamera } from './handCamera'
import type { Navigator } from './navigator'
import type { CameraRig } from './rig'

const radians   = MathUtils.degToRad
/** What a full kick does: the share of the distance it pushes in, and the degrees it leans. */
const PUMP_ZOOM = 0.025
const PUMP_ROLL = 0.4

const lerp    = (from: number, to: number, share: number): number => from + (to - from) * share

export class ShotPlayer {
  private shot     : Shot | null = null
  /** The distance that framed the subject when the shot began. */
  private distance = 1
  /** A whole-song shot: where its view starts (the target). */
  private start    : Vector3 | null = null
  /** What a pan (sideways) and a sink (down) are shares of: the song's width, the view's half height at the framing. */
  private span     = {
    width     : 1,
    halfHeight: 1
  }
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
    this.start               = null
    if (shot.kind === 'overview') {
      navigator.closeOpened()
      navigator.view('overview')
      this.distance = rig.goal.distance
      this.start    = rig.goal.target.clone()
      this.span     = navigator.overviewSpan()
      this.frame(0)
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
    this.span     = navigator.overviewSpan()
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
    const { shot, rig, navigator, span } = this
    if (!shot) return
    const pose    = poseAt(shot, progress)
    const goal    = rig.goal
    // An accent pushes the view in for a moment and leans it a little.
    goal.distance = this.distance * pose.zoom * (1 - PUMP_ZOOM * pump)
    goal.yaw      = radians(pose.yaw)
    goal.pitch    = radians(pose.pitch)
    goal.roll     = radians(pose.roll + (shot.from.roll < 0 ? -PUMP_ROLL : PUMP_ROLL) * pump)
    if (this.start) {
      // The whole song: the view slides along it and glides down, whatever its angles do.
      goal.target.x = this.start.x + pose.pan * span.width
      goal.target.y = this.start.y - pose.sink * span.halfHeight
    } else {
      if (this.route) {
        // The view is over the track the travel has reached.
        const share = smoothstep(0, 1, progress)
        navigator.holdTrack(shot.tracks[Math.round(share * (shot.tracks.length - 1))])
        goal.target.x = lerp(this.route.from.x, this.route.to.x, share)
        goal.target.z = lerp(this.route.from.z, this.route.to.z, share)
      } else {
        navigator.holdTrack(shot.tracks[0])
        this.hand.turnedByHand()
      }
      this.scroll(progress)
      // A slight sideways drift of the view across the track.
      if (!this.route) goal.target.x += pose.pan * span.halfHeight
    }
    rig.jump()
  }

  /** The show is over: no shot, and no track held. */
  end(): void {
    this.shot  = null
    this.route = null
    this.start = null
    this.hand.turnEnded()
  }
}
