// What a track (and the spine) draws flat, moved with the song's fold (see SongFold): groups whose
// matrix is a segment's, for text; batched rectangles and line segments whose every piece follows
// its segment and fades with it. Pieces are keyed by a timeline row of their segment (its first),
// so they find their segment again in a new layout of the same song.

import { BufferGeometry, Color, DoubleSide, Float32BufferAttribute, Group, InstancedMesh, LineBasicMaterial, LineSegments, Matrix4, MeshBasicMaterial, type Object3D, Vector3 } from 'three'
import type { SongFold } from '../fold'
import { type ColoredRect, UNIT_QUAD } from '../shapes'

/** A rectangle of the flat drawing, in the segment of timeline row `row`. */
export interface FoldedRect extends ColoredRect {
  row: number
}

/** Groups under one parent, one per segment, each moved by its segment's matrix. */
export class FoldGroups {
  private readonly groups = new Map<number, Group>()

  constructor(private readonly parent: Object3D) {}

  /** The group of the segment that holds timeline row `row` (past the end of the song: the tail's). */
  at(fold: SongFold, row: number): Group {
    const key = fold.segments[fold.segmentOfRow(row)].firstRow
    let group = this.groups.get(key)
    if (!group) {
      group                  = new Group()
      group.matrixAutoUpdate = false
      group.matrix.copy(fold.matrix(fold.segmentOfRow(key)))
      this.parent.add(group)
      this.groups.set(key, group)
    }
    return group
  }

  /** Moves every group to where its segment is now. */
  apply(fold: SongFold): void {
    for (const [row, group] of this.groups) {
      group.matrix.copy(fold.matrix(fold.segmentOfRow(row)))
      group.matrixWorldNeedsUpdate = true
    }
  }

  clear(): void {
    for (const group of this.groups.values()) group.removeFromParent()
    this.groups.clear()
  }
}

/** Many rectangles in one draw call, each moved and faded with its segment. */
export class FoldedRects {
  readonly mesh          : InstancedMesh
  private readonly flat  : Matrix4[] = []
  private readonly rows  : number[] = []
  private readonly colors: Color[] = []

  constructor(rects: readonly FoldedRect[], opacity: number) {
    this.mesh = new InstancedMesh(UNIT_QUAD, new MeshBasicMaterial({
      transparent: true,
      opacity,
      depthWrite : false,
      side       : DoubleSide
    }), Math.max(1, rects.length))
    rects.forEach((rect, i) => {
      const matrix = new Matrix4().makeScale(rect.w, rect.h, 1).setPosition(rect.x, rect.y, rect.z ?? 0)
      const color  = new Color(rect.color)
      this.flat.push(matrix)
      this.rows.push(rect.row)
      this.colors.push(color)
      this.mesh.setMatrixAt(i, matrix)
      this.mesh.setColorAt(i, color)
    })
    this.mesh.count         = rects.length
    this.mesh.frustumCulled = false
  }

  /** Moves each rectangle with its segment; a folding one turns toward `background` as it fades. */
  apply(fold: SongFold, background: Color): void {
    for (let i = 0; i < this.flat.length; i += 1) {
      const segment = fold.segmentOfRow(this.rows[i])
      // Folded away: not drawn at all (edge on it would still streak the view).
      if (fold.frames[segment].alpha < HIDDEN_ALPHA) MATRIX.makeScale(0, 0, 0)
      else MATRIX.multiplyMatrices(fold.matrix(segment), this.flat[i])
      this.mesh.setMatrixAt(i, MATRIX)
      this.mesh.setColorAt(i, COLOR.copy(background).lerp(this.colors[i], fold.frames[segment].alpha))
    }
    this.mesh.instanceMatrix.needsUpdate = true
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true
  }
}

/** Line segments of the flat drawing, cut where segments meet, each piece moved and faded with its segment. */
export class FoldedLines {
  readonly lines        : LineSegments
  private readonly flat : number[] = []
  /** A timeline row of each line's segment. */
  private readonly rows : number[] = []
  private readonly color: Color

  /** `points`: pairs of points (x, y, z, x, y, z, ...) drawn flat. */
  constructor(fold: SongFold, points: readonly number[], color: string, opacity: number) {
    this.color = new Color(color)
    const cuts = fold.segments.map((segment) => segment.flatTop)
    for (let i = 0; i + 5 < points.length; i += 6) {
      const [x1, y1, z1, x2, y2, z2] = points.slice(i, i + 6)
      // A line along y is cut at every segment's top it crosses.
      const ys                       = [y1, ...cuts.filter((cut) => cut < Math.max(y1, y2) && cut > Math.min(y1, y2)).sort((a, b) => (y1 > y2 ? b - a : a - b)), y2]
      for (let k = 0; k + 1 < ys.length; k += 1) {
        const t0 = y2 === y1 ? 0 : (ys[k] - y1) / (y2 - y1)
        const t1 = y2 === y1 ? 1 : (ys[k + 1] - y1) / (y2 - y1)
        this.flat.push(x1 + (x2 - x1) * t0, ys[k], z1 + (z2 - z1) * t0, x1 + (x2 - x1) * t1, ys[k + 1], z1 + (z2 - z1) * t1)
        this.rows.push(fold.segments[fold.segmentOfFlatY((ys[k] + ys[k + 1]) / 2)].firstRow)
      }
    }
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(this.flat.slice(), 3))
    geometry.setAttribute('color', new Float32BufferAttribute(this.rows.flatMap(() => [this.color.r, this.color.g, this.color.b, this.color.r, this.color.g, this.color.b]), 3))
    this.lines               = new LineSegments(geometry, new LineBasicMaterial({
      vertexColors: true,
      transparent : true,
      opacity,
      depthWrite  : false
    }))
    this.lines.frustumCulled = false
  }

  /** Moves each line with its segment; a folding one turns toward `background` as it fades. */
  apply(fold: SongFold, background: Color): void {
    const position = this.lines.geometry.getAttribute('position')
    const color    = this.lines.geometry.getAttribute('color')
    for (let i = 0; i < this.rows.length; i += 1) {
      const segment = fold.segmentOfRow(this.rows[i])
      const matrix  = fold.matrix(segment)
      const hidden  = fold.frames[segment].alpha < HIDDEN_ALPHA
      COLOR.copy(background).lerp(this.color, fold.frames[segment].alpha)
      for (let end = 0; end < 2; end += 1) {
        const at = i * 2 + end
        POINT.set(this.flat[at * 3], this.flat[at * 3 + 1], this.flat[at * 3 + 2]).applyMatrix4(matrix)
        // Folded away: both ends on one point, so nothing is drawn.
        if (hidden) POINT.set(0, 0, 0)
        position.setXYZ(at, POINT.x, POINT.y, POINT.z)
        color.setXYZ(at, COLOR.r, COLOR.g, COLOR.b)
      }
    }
    position.needsUpdate = true
    color.needsUpdate    = true
  }
}

/** A segment that shows less than this is folded away: not drawn. */
const HIDDEN_ALPHA = 0.02
const MATRIX       = new Matrix4()
const COLOR        = new Color()
const POINT        = new Vector3()
