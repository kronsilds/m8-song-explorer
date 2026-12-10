// What the M8 screen board is drawn with: rectangles, discs, lines and texts in one group, all
// over the song (no depth test, out of the fog) and fading together. A layer of the board (its
// frame, a drawing, a hover highlight) is one BoardPaint, cleared and drawn again as a whole.

import { BufferGeometry, Color, DoubleSide, Float32BufferAttribute, Group, type InstancedMesh, type LineSegments, Mesh, MeshBasicMaterial } from 'three'
import type { Text } from 'troika-three-text'
import { ROW_H } from '../dimensions'
import { type ColoredDisc, type ColoredRect, discs, lineSegments, rectangles } from '../shapes'
import { disposeText, makeText, RichText } from '../text'

/** A character cell of the M8's grid (12 x 14 pixels), in scene units: rows as tall as the song's. */
export const CELL_H      = ROW_H
export const CELL_W      = (ROW_H * 12) / 14
/** Screen rows the board always has room for (the SDK reports 24): the height of the screen and of a drawing. */
export const SCREEN_ROWS = 24
export const BOARD_H     = SCREEN_ROWS * CELL_H
/** Width of a view's drawing right of the screen. */
export const DRAWING_W   = 22 * CELL_W

/** The board draws after the song, over it. */
const RENDER_ORDER = 40

/** A point of the board's plane, in its units (y up). */
export interface BoardPoint {
  x: number
  y: number
}

/** A coloured convex polygon, its corners in order. */
export interface ColoredPolygon {
  points: BoardPoint[]
  z?    : number
  color : string
}

interface Fading {
  material: { opacity: number }
  base    : number
}

/** Base material of every text of the board: over everything, out of the fog. */
export const boardTextMaterial = (): MeshBasicMaterial =>
  new MeshBasicMaterial({
    transparent: true,
    depthTest  : false,
    depthWrite : false,
    fog        : false
  })

export class BoardPaint {
  readonly group = new Group()
  private fading : Fading[] = []
  private texts  : Text[] = []
  private alpha  = 1

  constructor(
    private readonly textMaterial: MeshBasicMaterial,
    private readonly onReady: () => void,
    /** Drawn after the layers with a lower order. */
    private readonly order = 0,
  ) {}

  rects(items: ColoredRect[], opacity = 1, layer = 0): void {
    if (items.length) this.add(rectangles(items, opacity), layer)
  }

  discs(items: ColoredDisc[], opacity = 1, layer = 0): void {
    if (items.length) this.add(discs(items, opacity), layer)
  }

  polygons(items: ColoredPolygon[], opacity = 1, layer = 0): void {
    if (items.length) this.add(polygonMesh(items, opacity), layer)
  }

  lines(points: number[], color: string, opacity = 1, layer = 0): void {
    if (points.length) this.add(lineSegments(points, color, opacity), layer)
  }

  /** A short text at (x, y): its top-centre there, or its top-left / top-right; with `middle`, its line's middle. */
  label(value: string, color: string, x: number, y: number, scale = 1, anchor: 'center' | 'left' | 'right' = 'center', middle = false): Text {
    return this.text(new RichText().add(value, color), x, y, scale, anchor, middle)
  }

  text(rich: RichText, x: number, y: number, scale = 1, anchor: 'center' | 'left' | 'right' = 'left', middle = false): Text {
    const text   = makeText(rich, scale)
    text.anchorX = anchor
    if (middle) text.anchorY = 'middle'
    text.material    = this.textMaterial
    text.renderOrder = RENDER_ORDER + this.order + 8
    text.fillOpacity = this.alpha
    text.position.set(x, y, 0.06)
    text.sync(() => this.onReady())
    this.texts.push(text)
    this.group.add(text)
    return text
  }

  setAlpha(alpha: number): void {
    this.alpha = alpha
    for (const { material, base } of this.fading) material.opacity = base * alpha
    for (const text of this.texts) text.fillOpacity = alpha
  }

  clear(): void {
    for (const text of this.texts) disposeText(text)
    this.texts = []
    for (const object of [...this.group.children]) {
      const mesh = object as InstancedMesh | LineSegments | Mesh
      // Rectangles and discs share their geometry; lines and polygons own theirs.
      if (!(mesh as InstancedMesh).isInstancedMesh) mesh.geometry.dispose()
      ;(mesh.material as MeshBasicMaterial).dispose()
      this.group.remove(object)
    }
    this.fading = []
  }

  private add(object: InstancedMesh | LineSegments | Mesh, layer: number): void {
    const material     = object.material as MeshBasicMaterial
    material.depthTest = false
    material.fog       = false
    object.renderOrder = RENDER_ORDER + this.order + layer
    this.fading.push({
      material,
      base: material.opacity
    })
    material.opacity   = material.opacity * this.alpha
    this.group.add(object)
  }
}

/** Many convex polygons in one draw call: each a fan of triangles from its first corner. */
function polygonMesh(items: ColoredPolygon[], opacity: number): Mesh {
  const positions : number[] = []
  const colors    : number[] = []
  const color     = new Color()
  for (const item of items) {
    color.set(item.color)
    const [first, ...rest] = item.points
    for (let i = 0; i < rest.length - 1; i += 1) {
      for (const point of [first, rest[i], rest[i + 1]]) {
        positions.push(point.x, point.y, item.z ?? 0)
        colors.push(color.r, color.g, color.b)
      }
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3))
  const mesh         = new Mesh(geometry, new MeshBasicMaterial({
    vertexColors: true,
    transparent : true,
    opacity,
    depthWrite  : false,
    side        : DoubleSide
  }))
  mesh.frustumCulled = false
  return mesh
}

/** A rectangle (top-left x, y; y up) whose bottom corners are cut at 45 degrees by `cut`. */
export function wedgedRect(x: number, y: number, w: number, h: number, cut: number): BoardPoint[] {
  return [{
    x,
    y
  }, {
    x: x + w,
    y
  }, {
    x: x + w,
    y: y - h + cut
  }, {
    x: x + w - cut,
    y: y - h
  }, {
    x: x + cut,
    y: y - h
  }, {
    x,
    y: y - h + cut
  }]
}

/** Points along an S curve from (x0, y0) down to (x1, y1), leaving and arriving upright. */
export function sCurve(x0: number, y0: number, x1: number, y1: number, segments = 20): BoardPoint[] {
  const middle = (y0 + y1) / 2
  return Array.from({ length: segments + 1 }, (_, i) => {
    const t = i / segments
    const u = 1 - t
    return {
      x: u * u * u * x0 + 3 * u * u * t * x0 + 3 * u * t * t * x1 + t * t * t * x1,
      y: u * u * u * y0 + 3 * u * u * t * middle + 3 * u * t * t * middle + t * t * t * y1
    }
  })
}

/** A closed polygon's sides as line segments. */
export const closedLine = (points: BoardPoint[], z = 0.03): number[] => polyline([...points, points[0]], z)

/** A polyline as line segments (x, y, z pairs). */
export function polyline(points: BoardPoint[], z = 0.03): number[] {
  const out: number[] = []
  for (let i = 0; i < points.length - 1; i += 1) out.push(points[i].x, points[i].y, z, points[i + 1].x, points[i + 1].y, z)
  return out
}

/** A thick line: discs close together along it. */
export function thickLine(points: BoardPoint[], radius: number, color: string, z = 0.05): ColoredDisc[] {
  const out: ColoredDisc[] = []
  for (let i = 0; i < points.length - 1; i += 1) {
    const a     = points[i]
    const b     = points[i + 1]
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / (radius * 0.8)))
    for (let k = 0; k < steps; k += 1) {
      out.push({
        x: a.x + ((b.x - a.x) * k) / steps,
        y: a.y + ((b.y - a.y) * k) / steps,
        radius,
        z,
        color
      })
    }
  }
  return out
}

/** The outline of a rectangle (top-left x, y; y up) as line segments. */
export function outline(x: number, y: number, w: number, h: number, z = 0.04): number[] {
  return [x, y, z, x + w, y, z, x + w, y, z, x + w, y - h, z, x + w, y - h, z, x, y - h, z, x, y - h, z, x, y, z]
}

/** True when a point is inside a rectangle (top-left x, y; y up). */
export const inRect = (point: BoardPoint, x: number, y: number, w: number, h: number): boolean => point.x >= x && point.x <= x + w && point.y <= y && point.y >= y - h

/** What a click on the board does. */
export type BoardAction = { kind: 'metronome' }

/** A view's drawing on the board, right of the screen (its origin the top-left corner, y up). */
export interface BoardDrawing {
  readonly group : Group
  readonly width : number
  /** Down from its top; it stands centred beside the screen. */
  readonly height: number
  /** Its title in the board's header. */
  readonly header: string
  /** The pointer moved to `point` (null: away); true when what is highlighted changed. */
  hover(point: BoardPoint | null): boolean
  /** What a click at `point` does, if anything. */
  actionAt(point: BoardPoint): BoardAction | null
  /** Moves what animates; true while anything does. */
  update(): boolean
  setAlpha(alpha: number): void
  dispose(): void
}
