// The order the tracks draw in and the rows the camera can see. Everything but the panels is
// transparent, so it draws back to front: each track draws whole (shades, lines, text, panels,
// header) before the nearer ones, and a nearer track's background and lines cover it, slightly
// see-through. The rows seen are measured on every track, not only around the camera's target:
// turned, a track further back shows rows far below the target's.

import { Frustum, Matrix4, type Object3D, type PerspectiveCamera, Vector3 } from 'three'
import { FRONT_W } from '../dimensions'

/** Points measured along each track: across its front column, and along its wall. */
const FRONT_POINTS = 3
const WALL_POINTS  = 9

/** What a track offers: its group (the front column) and its wall, hinged on the column. */
export interface DrawnTrack {
  readonly group: Object3D
  readonly wall : Object3D
}

export class TrackDrawOrder {
  private readonly frustum = new Frustum()
  private readonly matrix  = new Matrix4()
  private readonly point   = new Vector3()
  private readonly eye     = new Vector3()

  /**
   * Sorts the tracks far to near (see the file comment) and returns the world heights [top,
   * bottom] of the rows the camera sees on any track within `reach` (horizontally) of it, or null
   * when it sees none. `wallLength` is each wall's length as drawn now.
   */
  update(camera: PerspectiveCamera, tracks: readonly DrawnTrack[], wallLength: (track: number) => number, reach: number): [number, number] | null {
    camera.updateMatrixWorld()
    this.frustum.setFromProjectionMatrix(this.matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
    camera.getWorldPosition(this.eye)
    let top         = Number.NEGATIVE_INFINITY
    let bottom      = Number.POSITIVE_INFINITY
    const distance  = tracks.map((track, index) => {
      track.group.updateWorldMatrix(true, false)
      track.wall.updateWorldMatrix(true, false)
      let nearest   = Number.POSITIVE_INFINITY
      const measure = (object: Object3D, x: number) => {
        const point = object.localToWorld(this.point.set(x, 0, 0))
        const away  = Math.hypot(point.x - this.eye.x, point.z - this.eye.z)
        nearest     = Math.min(nearest, away)
        if (away > reach) return
        const span = this.verticalSpan(point.x, point.z)
        if (!span) return
        top    = Math.max(top, span[0])
        bottom = Math.min(bottom, span[1])
      }
      for (let i = 0; i < FRONT_POINTS; i += 1) measure(track.group, (FRONT_W * i) / (FRONT_POINTS - 1))
      const length = wallLength(index)
      for (let i = 0; i < WALL_POINTS; i += 1) measure(track.wall, (length * i) / (WALL_POINTS - 1))
      return nearest
    })
    const farToNear = tracks.map((_, index) => index).sort((a, b) => distance[b] - distance[a])
    // Far tracks first: render orders below the scene's own (0), so the spine and the title stay over them.
    farToNear.forEach((index, position) => {
      setGroupOrder(tracks[index].group, position - tracks.length)
    })
    return top >= bottom ? [top, bottom] : null
  }

  /** The heights [top, bottom] where the camera sees the vertical line through (x, z), null when it does not. */
  private verticalSpan(x: number, z: number): [number, number] | null {
    let low  = Number.NEGATIVE_INFINITY
    let high = Number.POSITIVE_INFINITY
    for (const { normal, constant } of this.frustum.planes) {
      const side = normal.x * x + normal.z * z + constant
      if (Math.abs(normal.y) < 1e-9) {
        if (side < 0) return null
        continue
      }
      const bound = -side / normal.y
      if (normal.y > 0) low = Math.max(low, bound)
      else high = Math.min(high, bound)
    }
    return low <= high ? [high, low] : null
  }
}

/**
 * Gives every group under `root` the render order `order`. three.js sorts by the nearest group's
 * order first, so the groups inside (made as text and faces come and go) need it too.
 */
function setGroupOrder(root: Object3D, order: number): void {
  root.traverse((object) => {
    if ((object as { isGroup?: boolean }).isGroup && object.renderOrder !== order) object.renderOrder = order
  })
}
