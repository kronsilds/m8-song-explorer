// The 3D view: builds a TrackView per track, keeps text alive near the camera, runs the frame
// loop, and is what the app and the pointer talk to. Its parts do the rest: which parts of the
// walls are unfolded (track/wallFolds) and where the tracks stand (track/placement), the camera's
// framings (camera/navigator) and moves by hand (camera/handCamera), where headers stick and how
// far the view goes (camera/stickyHeaders), what is marked (markers/highlights,
// markers/playbackMarks), which face each panel shows (track/panelFaces), where the arrow keys
// go (input/selectionMoves) and the M8 screen board for views the song has no place for
// (deviceBoard).

import {
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Fog,
  Group,
  LineBasicMaterial,
  LineSegments,
  MathUtils,
  type Object3D,
  PerspectiveCamera,
  Scene,
  WebGLRenderer,
} from 'three'
import type { DeviceScreenShot, MetronomeState } from '../model/deviceScreen'
import type { Shot } from '../model/director/shots'
import { showBackground } from '../model/director/tint'
import { hex2 } from '../model/hex'
import type { DeviceEdit, TrackPlayhead, TrackToggle } from '../model/live'
import type { Palette } from '../model/palette'
import { type Selection, sameSelection, selectionTrack } from '../model/selection'
import { type Groove, TRACKS } from '../model/song'
import type { SongContext } from '../model/songContext'
import { DEFAULT_WALL_DEGREES } from '../model/viewOptions'
import type { BoardAction, BoardPoint } from './board/boardPaint'
import { DeviceBoard } from './board/deviceBoard'
import type { ViewPreset } from './camera/cameraAngles'
import { HandCamera } from './camera/handCamera'
import { type CoveredArea, Navigator } from './camera/navigator'
import { CameraRig, placeCamera, type RigPose } from './camera/rig'
import { ShotPlayer } from './camera/shotPlayer'
import { StickyHeaders } from './camera/stickyHeaders'
import { ViewFocus } from './camera/viewFocus'
import { ViewProbe } from './camera/viewProbe'
import type { SceneContent } from './content'
import type { FoldMode } from './fold'
import { type SceneButton, ScenePicker } from './input/picker'
import { bindPointerControls, type PointerTarget } from './input/pointerControls'
import { firstStepNear, movedSelection } from './input/selectionMoves'
import { BAND_GAP, DEFAULT_PANEL_COLS, HEADER_H, MAX_PANEL_COLS, type Panel, ROW_H, SongLayout, SPINE_X, TITLE_SCALE, type TrackLayout } from './layout'
import { EmptySongRows } from './markers/emptySongRows'
import { Highlights } from './markers/highlights'
import { PlaybackMarks } from './markers/playbackMarks'
import { smoothstep } from './shapes'
import { RichText, type TextBlock, TextPool } from './text'
import { TrackDrawOrder } from './track/drawOrder'
import { FoldGroups } from './track/foldedParts'
import { PanelFaces } from './track/panelFaces'
import { TrackPlacement } from './track/placement'
import type { FoldSection } from './track/trackHeader'
import { type CarriedParts, TrackView } from './track/trackView'
import { WallFolds } from './track/wallFolds'

export type { ViewPreset } from './camera/cameraAngles'
export type { CoveredArea } from './camera/navigator'

/** Text below this many pixels per row is not drawn; bars show instead. */
const MIN_TEXT_PX_PER_ROW = 5
/** Frame intervals (ms): while playing (50 fps), other animation (~40 fps), the device marker pulse. */
const PLAYING_FRAME_MS    = 20
const MOVING_FRAME_MS     = 24
const PULSE_FRAME_MS      = 66
/** Full frame rate for this long after the user touches the view. */
const INTERACTION_MS      = 400
const BAND_RULE_OPACITY   = 0.9
/** The hue (degrees) the screensaver tints the background with before the whole picture turns, so that turn gives the background the hue it says. */
const BACKGROUND_HUE      = 210
/** Seen further from the side than this, the M8 screen board turns the camera back toward the front this far. */
const BOARD_MAX_YAW       = MathUtils.degToRad(35)
const BOARD_MAX_PITCH     = MathUtils.degToRad(30)
/** Zooming out to fit the board goes by this factor of the distance at a time. */
const BOARD_ZOOM_STEP     = 1.06

/** How the camera moves when a selection is made. */
export interface SelectOptions {
  /** Not reported through onSelect (and the followed M8 cursor keeps the focus). */
  silent? : boolean
  /** Moves the camera close to it. */
  focus?  : boolean
  /** Scrolls just enough for it to be on screen (default on). */
  reveal? : boolean
  /** Turns toward the wall for wall cells, back for front cells. */
  turn?   : boolean
  /** With `turn`: scrolls the cell just under the headers (the M8 cursor), rather than keeping the view where it is. */
  landTop?: boolean
}

export class World implements PointerTarget {
  readonly renderer : WebGLRenderer
  readonly scene    = new Scene()
  readonly camera   = new PerspectiveCamera(34, 1, 0.5, 4000)
  readonly rig      = new CameraRig()
  readonly pool     = new TextPool()
  palette           : Palette
  onSelect          : (selection: Selection | null) => void = () => {}
  onHover           : (selection: Selection | null) => void = () => {}
  /** A track's mute or solo button was clicked. */
  onTrackButton     : (track: number, kind: TrackToggle) => void = () => {}
  /** A track unfolded or folded a part of its wall. */
  onFolds           : () => void = () => {}
  /** A button of the M8 screen board was pressed. */
  onBoardAction     : (action: BoardAction) => void = () => {}
  /** The groove metronome, as the board's Groove drawing shows it. */
  metronome         : () => MetronomeState | null = () => null
  /** Called at the start of every frame with the milliseconds since the last one: the screensaver's director runs here. */
  beforeFrame       : ((ms: number) => void) | null = null

  private readonly content      : SceneContent = {
    layout    : null,
    trackViews: [],
    wallAngle : MathUtils.degToRad(DEFAULT_WALL_DEGREES)
  }
  private readonly folds        = new WallFolds()
  private readonly faces        = new PanelFaces()
  private readonly focus        = new ViewFocus()
  private readonly probe        : ViewProbe
  private readonly placement    : TrackPlacement
  /** Tracks draw far to near; the rows seen on any of them get their text. */
  private readonly drawOrder    = new TrackDrawOrder()
  private readonly sticky       : StickyHeaders
  private readonly highlights   : Highlights
  private readonly marks        : PlaybackMarks
  private readonly navigator    : Navigator
  private readonly hand         : HandCamera
  private readonly shots        : ShotPlayer
  /** A directed show runs (see startShow): the camera is the director's. */
  private show                  : { pose: RigPose; followPlayback: boolean } | null = null
  /** The show tints the background and turns the colours (frameShot) instead of the palette's own. */
  private tinted                = false
  private readonly root         = new Group()
  private readonly spine        = new Group()
  private readonly picker       : ScenePicker
  private trackModes            = {
    muted : [] as boolean[],
    soloed: [] as boolean[]
  }
  /** Transposed phrases show the notes they play (else the notes written, as on the M8). */
  private playedNotes           = true
  private trimTables            = true
  /** Columns each track's wall may have, as its header button set them (see SongLayout). */
  private readonly panelColumns : number[] = []
  private bandRules             : LineSegments | null = null
  /** The fold the M8's selection mode asks for (see setFold), and the one chosen by hand (key G). */
  private deviceFold            : ReadonlyMap<number, FoldMode> = new Map()
  private handFold              : FoldMode | null = null
  /** The spine's song row numbers drawn flat in fold segments (see SongFold). */
  private spineParts            = new FoldGroups(this.spine)
  /** Song rows past the end of the song and empty song cells, while a place is on one. */
  private readonly emptyRows    = new EmptySongRows((row) => this.spineAt(row), () => this.palette)
  /** The song's text blocks, without the empty song rows' (see emptyRows). */
  private songBlocks            : TextBlock[] = []
  /** The M8 screen, while the M8 shows a view the song has no place for (see setDeviceScreen). */
  private board                 : DeviceBoard | null = null
  private dirty                 = true
  private renderedAt            = 0
  private interactedAt          = 0
  private lastTickAt            = performance.now()
  private animationFrame        = 0

  constructor(
    readonly container: HTMLElement,
    palette: Palette,
  ) {
    this.palette  = palette
    this.renderer = new WebGLRenderer({
      antialias      : true,
      alpha          : false,
      powerPreference: 'high-performance'
    })
    // 1.5x is sharp enough for SDF text and much lighter than 2x next to yam8d's own WebGL.
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5))
    this.renderer.domElement.className = 'world'
    container.appendChild(this.renderer.domElement)
    this.picker                          = new ScenePicker(this.camera, this.renderer.domElement)
    const { content, rig, folds, focus } = this
    this.probe                           = new ViewProbe(this.camera, this.renderer.domElement, container)
    this.placement                       = new TrackPlacement(content, folds)
    this.sticky                          = new StickyHeaders(content, rig, this.probe, this.placement, folds, focus)
    this.highlights                      = new Highlights(content, this.placement, folds)
    this.marks                           = new PlaybackMarks(content, this.placement, this.probe)
    this.navigator                       = new Navigator(content, rig, this.probe, this.placement, folds, focus, this.sticky, this.marks, {
      invalidate  : () => this.invalidate(),
      foldsChanged: (tracks) => {
        for (const track of tracks) this.showFoldButtons(track)
        this.foldsChanged()
      }
    })
    this.hand                            = new HandCamera(rig, this.probe, this.placement, focus, this.navigator)
    this.shots                           = new ShotPlayer(rig, this.navigator, this.hand)
    this.scene.add(this.root, this.spine)
    this.scene.fog     = new Fog(0x000000, 100, 400)
    this.pool.onReady  = () => this.invalidate()
    this.pool.extentOf = (block) => this.blockExtent(block)
    this.applyPalette()
    new ResizeObserver(() => this.resize()).observe(container)
    this.resize()
    bindPointerControls(this.renderer.domElement, this)
    const loop = () => {
      this.animationFrame = requestAnimationFrame(loop)
      this.tick()
    }
    loop()
  }

  /** The song as laid out now; null before the first song. */
  get layout(): SongLayout | null {
    return this.content.layout
  }

  /** Scroll with the playhead of the focused track while the song plays. */
  get followPlayback(): boolean {
    return this.navigator.followPlayback
  }

  set followPlayback(on: boolean) {
    this.navigator.followPlayback = on
  }

  /** Measures the parts of the view the HUD's selection panel covers now, when given (see setCoveredAreas). */
  get coverage(): (() => CoveredArea[]) | null {
    return this.navigator.coverage
  }

  set coverage(measure: (() => CoveredArea[]) | null) {
    this.navigator.coverage = measure
  }

  invalidate(): void {
    this.dirty = true
  }

  dispose(): void {
    cancelAnimationFrame(this.animationFrame)
    this.board?.dispose()
    this.pool.clear()
    for (const view of this.content.trackViews) view.dispose()
    this.renderer.dispose()
  }

  // ---------------------------------------------------------------------------
  // Content

  /** Shows a song (another one, or the same one read again): the whole scene is built afresh. */
  setSong(song: SongContext, keepView = false): void {
    const previous      = this.content.layout
    const hadLayout     = previous != null
    const layout        = new SongLayout(song, this.trimTables, this.panelColumns)
    this.content.layout = layout
    this.marks.setSong(song)
    if (previous) {
      for (const track of layout.tracks) {
        for (const panel of track.panels) panel.flip = previous.tracks[track.track]?.panels.find((p) => p.table === panel.table)?.flip ?? 0
      }
    }
    this.rebuild()
    this.applyFoldGoal()
    if (!keepView || !hadLayout) this.view('overview', true)
    // Keep the selection when its place still exists.
    if (this.focus.selection) this.select(layout.resolve(this.focus.selection), { silent: true })
  }

  setPalette(palette: Palette): void {
    this.palette = palette
    this.board?.setPalette(palette)
    this.applyPalette()
    this.rebuild()
  }

  /** Tables show only their rows down to the last with content (an empty one its title lines), or all 16. */
  setTrimTables(on: boolean): void {
    if (on === this.trimTables) return
    this.trimTables = on
    if (this.content.layout) this.content.layout.trimTables = on
    this.invalidate()
  }

  /** Switches the NOTE column of transposed phrases between the notes played and the notes written. */
  setPlayedNotes(on: boolean): void {
    if (on === this.playedNotes) return
    this.playedNotes = on
    this.rebuild()
  }

  private applyPalette(): void {
    if (this.tinted) this.renderer.domElement.style.filter = ''
    this.tinted                   = false
    const background              = new Color(this.palette.background)
    this.scene.background         = background
    ;(this.scene.fog as Fog).color = background
    this.highlights.applyPalette(this.palette)
    this.invalidate()
  }

  private rebuild(): void {
    for (const view of this.content.trackViews) {
      view.dispose()
      this.root.remove(view.group)
    }
    this.emptyRows.clear()
    this.spine.clear()
    if (this.bandRules) this.scene.remove(this.bandRules)
    this.content.trackViews = []
    const layout            = this.content.layout
    if (!layout) {
      this.pool.setBlocks([])
      return
    }
    const blocks: TextBlock[] = []
    for (const track of layout.tracks) {
      const view            = this.makeTrackView(layout, track)
      this.placement.setShownWallLength(track.track, track.wallLen)
      view.group.position.x = this.placement.settledX(track.track)
      this.content.trackViews.push(view)
      blocks.push(...view.blocks)
    }
    blocks.push(...this.buildSpine(layout))
    this.songBlocks = blocks
    this.pool.setBlocks(blocks)
    this.setBounds(layout)
    this.highlights.removeLinks()
    this.refreshMarkers()
    this.invalidate()
  }

  /** A track's view, wired to the world (with `carried`, it takes over what the view it replaces handed over). */
  private makeTrackView(layout: SongLayout, track: TrackLayout, carried: CarriedParts | null = null): TrackView {
    const view       = new TrackView(layout, track, this.palette, this.playedNotes, this.content.wallAngle, carried)
    view.signature   = layout.trackSignature(track.track)
    view.onTextReady = () => this.invalidate()
    view.faceGoal    = (panel) => this.faces.goal(panel)
    view.setTrackModes(!!this.trackModes.muted[track.track], !!this.trackModes.soloed[track.track])
    view.setFoldButtons(this.folds.buttonState(track.track, 'fx'), this.folds.buttonState(track.track, 'panels'))
    this.root.add(view.group)
    return view
  }

  private setBounds(layout: SongLayout): void {
    this.rig.bounds = {
      minX: -10,
      maxX: this.placement.songEnd() + 10,
      minY: layout.bottomY,
      maxY: layout.rowY(0) + HEADER_H
    }
  }

  /**
   * The same song after an edit made on the M8 (the model changed in place; `song` is worked out
   * from it again): only what changed is drawn again. A track whose content is the same keeps its
   * view; another gets a new view that takes over the old one's header, panel texts and faces.
   * Panels keep their place, fade and turn; texts that show the same stay, changed ones swap in
   * once laid out; the camera stays.
   */
  updateSong(song: SongContext): void {
    const previous = this.content.layout
    if (!previous || this.content.trackViews.length !== TRACKS) {
      this.setSong(song, true)
      return
    }
    const layout            = new SongLayout(song, this.trimTables, this.panelColumns)
    layout.adoptState(previous)
    this.content.layout     = layout
    this.marks.setSong(song)
    const replaced          : TrackView[] = []
    this.content.trackViews = this.content.trackViews.map((old, track) => {
      const lanes = layout.tracks[track]
      if (layout.trackSignature(track) === old.signature) {
        old.relink(layout, lanes)
        return old
      }
      const view            = this.makeTrackView(layout, lanes, old.handOver())
      view.group.position.x = old.group.position.x
      view.setWallLength(this.placement.shownWallLength(track) ?? lanes.wallLen)
      // Unfolded as far as the old one: its panels are drawn before the walls ease, in the next frame.
      view.setFolds(old.sideAlpha, old.panelsAlpha, old.slide)
      view.setFrontAlpha(old.frontAlpha)
      replaced.push(old)
      return view
    })
    this.emptyRows.clear()
    this.spine.clear()
    if (this.bandRules) {
      this.scene.remove(this.bandRules)
      this.bandRules.geometry.dispose()
    }
    const blocks    = [...this.content.trackViews.flatMap((view) => view.blocks), ...this.buildSpine(layout)]
    this.songBlocks = blocks
    this.pool.setBlocks(blocks, true)
    this.setBounds(layout)
    // Kept track views and the new spine take the fold the new layout adopted.
    if (layout.fold.active) this.applyFold(layout)
    // The places marked are the same places in the new layout.
    const resolve                = (selection: Selection) => layout.resolve(selection)
    this.focus.followedSelection = this.focus.followedSelection && resolve(this.focus.followedSelection)
    this.highlights.resolve(resolve)
    this.highlights.removeLinks()
    this.select(this.focus.selection && resolve(this.focus.selection), {
      silent: true,
      reveal: false
    })
    for (const old of replaced) {
      this.root.remove(old.group)
      old.dispose()
    }
    this.invalidate()
  }

  /**
   * An item edited on the M8 shows its new values at once (the model holds them already): a
   * phrase's notes and step details, a table's panels, an instrument's panels and faces. Bars,
   * links and panels that come or go follow with updateSong. False for an edit that moves things
   * (a song cell, a chain's phrases) or changes many (the project, a scale, a groove): nothing is
   * shown, the scene needs the new song now (updateSong).
   */
  showEditInPlace(edit: DeviceEdit): boolean {
    const layout = this.content.layout
    // No scene yet: the next updateSong draws it.
    if (!layout) return true
    const views = this.content.trackViews
    if (edit.kind === 'phrase' && edit.id != null) {
      const keys = new Set((layout.timeline.byPhrase.get(edit.id) ?? []).flatMap((instance) => [`f:${instance.key}`, `w:${instance.key}`]))
      this.pool.refresh((block) => keys.has(block.key))
    } else if (edit.kind === 'table' && edit.id != null) {
      for (const view of views) view.cards.refreshTable(edit.id)
    } else if ((edit.kind === 'inst' || edit.kind === 'instmods') && edit.id != null) {
      layout.forgetFace(edit.id)
      for (const view of views) view.cards.refreshInstrument(edit.id)
    } else {
      return false
    }
    this.invalidate()
    return true
  }

  /**
   * Song row numbers down the left edge, a rule between song rows across the tracks, and the song
   * title. The rules are one unit long: updateWalls stretches them to the end of the last track.
   */
  private buildSpine(layout: SongLayout): TextBlock[] {
    const blocks    : TextBlock[] = []
    const rules     : number[] = []
    this.spineParts = new FoldGroups(this.spine)
    layout.timeline.bands.forEach((band, b) => {
      const top   = layout.bandTop[b]
      const empty = band.chains.every((chain) => chain == null)
      blocks.push({
        key    : `s:${band.songRow}`,
        parent : this.spineParts.at(layout.fold, band.row),
        foldRow: band.row,
        x      : SPINE_X,
        y      : top,
        height : ROW_H,
        layer  : 'static',
        track  : -1,
        build  : () => new RichText().add(hex2(band.songRow), empty ? this.palette.empty : this.palette.label)
      })
      const ruleY = top + BAND_GAP / 2
      rules.push(0, ruleY, -0.2, 1, ruleY, -0.2)
    })
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(rules, 3))
    this.bandRules               = new LineSegments(geometry, new LineBasicMaterial({
      color      : this.palette.rule,
      transparent: true,
      opacity    : BAND_RULE_OPACITY
    }))
    this.bandRules.frustumCulled = false
    this.scene.add(this.bandRules)
    blocks.push({
      key   : 'title',
      parent: this.spine,
      x     : SPINE_X,
      y     : layout.titleY,
      height: ROW_H * 2,
      layer : 'static',
      track : -1,
      scale : TITLE_SCALE,
      build : () => new RichText().add((layout.model.name ?? 'UNTITLED SONG').toUpperCase(), this.palette.title)
    })
    return blocks
  }

  // ---------------------------------------------------------------------------
  // Camera

  /** World units per screen pixel at the goal distance. */
  unitsPerPixel(): number {
    return this.probe.unitsPerPixel(this.rig.goal.distance)
  }

  view(preset: ViewPreset, immediate = false): void {
    this.navigator.view(preset, immediate)
  }

  /** Switches dramatic angles; the current preset is taken again the new way. */
  setDramatic(on: boolean): void {
    this.navigator.setDramatic(on)
  }

  zoom(factor: number): void {
    this.rig.goal.distance *= factor
    this.invalidate()
  }

  scrollRows(rows: number): void {
    this.rig.goal.target.y -= rows * ROW_H
    this.invalidate()
  }

  /**
   * Follows the M8 cursor: its track becomes the focused one; a wall cell (velocity,
   * instrument, FX, a table, an instrument panel) unfolds the part of the wall it is on and
   * comes into view (it scrolls there unless `scroll` is off). Null stops following.
   */
  follow(selection: Selection | null, options: { scroll?: boolean } = {}): void {
    // A directed show has the camera: the M8 cursor does not move it.
    if (this.show) return
    this.navigator.follow(selection, options.scroll !== false)
  }

  /** Moves the camera so a selection (the current one by default) is in view, closer. */
  focusSelection(selection = this.focus.selection): void {
    if (selection) this.navigator.focusSelection(selection)
  }

  /** Scrolls once to where the song plays (the playhead furthest down); false when it does not play. */
  jumpToPlayhead(): boolean {
    const jumped = this.navigator.aimAtPlayhead()
    if (jumped) this.invalidate()
    return jumped
  }

  // ---------------------------------------------------------------------------
  // Directed show (the screensaver; see ShotPlayer)

  /** A directed show runs: the camera does what the director says, and the M8 cursor and the selection leave it alone. */
  get directed(): boolean {
    return this.show != null
  }

  /** The camera is the director's from now on; the view is remembered for endShow. */
  startShow(): void {
    if (this.show) return
    const { goal }                = this.rig
    this.show                     = {
      pose          : {
        target  : goal.target.clone(),
        yaw     : goal.yaw,
        pitch   : goal.pitch,
        distance: goal.distance,
        roll    : goal.roll
      },
      followPlayback: this.navigator.followPlayback
    }
    // The shots follow the playhead themselves, and the M8 screen board leaves.
    this.navigator.followPlayback = false
    this.board?.hide()
    this.invalidate()
  }

  /** A cut to a shot. */
  beginShot(shot: Shot): void {
    if (!this.show) return
    // The panel turns over first, so the framing sees the room its face takes.
    this.showFace(shot.face ? this.facePanelOf(shot) : null)
    this.shots.begin(shot)
    this.invalidate()
  }

  /**
   * The shot under way has gone by `progress` (0 to 1) of its length. `kick` (0 to 1) is how hard the
   * view is kicked: it pushes in and leans a little; `pump` (0 to 1, sharper) lightens the background. With a `hue`, the background takes it
   * (tinted from the theme's background, lighter by the kick), else it stays the theme's.
   */
  frameShot(progress: number, pump = 0, hue: number | null = null, kick = pump): void {
    if (!this.show) return
    this.shots.frame(progress, kick)
    if (hue != null) {
      // The whole picture (text and all) turns by `hue`; the background is tinted first, so it is the colour of that hue too.
      const color = showBackground(this.palette.background, BACKGROUND_HUE, pump)
      ;(this.scene.background as Color).set(color)
      ;(this.scene.fog as Fog).color.set(color)
      this.renderer.domElement.style.filter = `hue-rotate(${Math.round(hue * 2) / 2}deg)`
      this.tinted                           = true
    } else if (this.tinted) {
      this.applyPalette()
    }
    this.invalidate()
  }

  /** The show is over: the walls it opened fold, and the view eases back to where it was. */
  endShow(): void {
    const { show } = this
    if (!show) return
    this.show = null
    if (this.tinted) this.applyPalette()
    this.showFace(null)
    this.shots.end()
    this.navigator.closeOpened()
    this.navigator.followPlayback = show.followPlayback
    const { goal }                = this.rig
    goal.target.copy(show.pose.target)
    goal.yaw      = show.pose.yaw
    goal.pitch    = show.pose.pitch
    goal.distance = show.pose.distance
    goal.roll     = show.pose.roll
    this.invalidate()
  }

  /** Tells the view how many pixels at its top the HUD covers: the track headers stick right under them. */
  setTopInset(pixels: number): void {
    if (this.sticky.setTopInset(pixels)) this.invalidate()
  }

  /** Tells the view which parts of it the HUD's selection panel covers: automatic framings keep clear of them. */
  setCoveredAreas(areas: CoveredArea[]): void {
    this.navigator.setCoveredAreas(areas)
  }

  // ---------------------------------------------------------------------------
  // Walls

  /** How far a part is unfolded across the tracks: on every track by its button (all), on some (by a button or a navigation), or on none. */
  foldCoverage(section: FoldSection): 'off' | 'some' | 'all' {
    return this.folds.coverage(section)
  }

  /**
   * Unfolds every part of every track's wall (or, with `section`, that part of every track's), or
   * folds them all when they are all unfolded; returns true when they are unfolded.
   */
  toggleAllFolds(section?: FoldSection): boolean {
    const open = !this.folds.allByButton(section)
    this.folds.setAll(open, section)
    for (let track = 0; track < TRACKS; track += 1) this.showFoldButtons(track)
    if (open) this.navigator.revealTrack(this.focus.track())
    this.foldsChanged()
    return open
  }

  /**
   * A track's fold button: unfolds its part of the wall until the button is pressed again, and
   * brings it into view. A part a navigation unfolded stays unfolded, now for good.
   */
  toggleFold(track: number, section: FoldSection): void {
    const toggled = this.folds.toggle(track, section)
    if (!toggled) return
    this.showFoldButtons(track)
    if (toggled.opened && !toggled.wasOpen) this.navigator.revealTrack(track)
    this.foldsChanged()
  }

  private showFoldButtons(track: number): void {
    this.content.trackViews[track]?.setFoldButtons(this.folds.buttonState(track, 'fx'), this.folds.buttonState(track, 'panels'))
  }

  private foldsChanged(): void {
    this.highlights.refreshLinks(this.focus.selection)
    this.invalidate()
    this.onFolds()
  }

  /**
   * The `cols` header button: a track's wall gets one more column of panels (up to the most they
   * want), or goes back to the usual number. Only that track changes: its wall eases to its new
   * length, its panels glide to their new columns and the tracks on its right slide along.
   */
  private cycleColumns(track: number): void {
    const layout = this.content.layout
    const lanes  = layout?.tracks[track]
    if (!lanes || !layout) return
    const wider              = lanes.cols < lanes.wanted
    this.panelColumns[track] = wider ? Math.min(MAX_PANEL_COLS, lanes.cols + 1) : DEFAULT_PANEL_COLS
    if (!layout.setColumnLimit(track, this.panelColumns[track])) return
    this.content.trackViews[track]?.refreshColumns()
    if (wider) this.navigator.revealTrack(track)
    this.highlights.refreshLinks(this.focus.selection)
    this.invalidate()
  }

  /** Turns the wall `degrees` from the front (the Options panel's slider). */
  setWallDegrees(degrees: number): void {
    const angle = MathUtils.degToRad(degrees)
    if (Math.abs(angle - this.content.wallAngle) < 1e-4) return
    this.content.wallAngle = angle
    for (const view of this.content.trackViews) view.setWallAngle(angle)
    this.highlights.refreshLinks(this.focus.selection)
    this.invalidate()
  }

  /** Lights the mute and solo buttons of every track. */
  setTrackModes(muted: boolean[], soloed: boolean[]): void {
    this.trackModes = {
      muted : [...muted],
      soloed: [...soloed]
    }
    for (const [track, view] of this.content.trackViews.entries()) view.setTrackModes(!!muted[track], !!soloed[track])
    this.invalidate()
  }

  // ---------------------------------------------------------------------------
  // M8 screen board

  /**
   * The M8 shows a view the song has no place for: its screen stands in the view, where the
   * camera looks as it opens, until this is called with null. While it shows, following
   * playback does not scroll (the board stays in view). A directed show does not show it.
   */
  setDeviceScreen(shot: DeviceScreenShot | null): void {
    if (!shot || this.show) {
      if (this.board?.shown) {
        this.board.hide()
        this.invalidate()
      }
      return
    }
    let board = this.board
    if (!board) {
      board         = new DeviceBoard(this.palette, () => this.metronome())
      board.onReady = () => this.invalidate()
      this.scene.add(board.group)
      this.board    = board
    }
    // A board coming in (new, or back while it faded out) stands where the camera looks now.
    const opening = !board.shown
    const changed = board.show(shot)
    if (opening) board.anchor(this.rig.goal, this.probe.visibleHalfHeight(this.rig.goal.distance), this.camera.aspect)
    if (opening || changed) this.revealBoard(board)
    this.invalidate()
  }

  /**
   * When the board is out of view, or seen too much from the side (it stands parallel to the
   * tracks), turns the camera toward the front no further than BOARD_MAX_YAW / PITCH and zooms
   * out no more than it takes to see it whole. A board in view leaves the camera alone.
   */
  private revealBoard(board: DeviceBoard): void {
    const goal  = this.rig.goal
    const yaw   = MathUtils.clamp(goal.yaw, -BOARD_MAX_YAW, BOARD_MAX_YAW)
    const pitch = MathUtils.clamp(goal.pitch, -BOARD_MAX_PITCH, BOARD_MAX_PITCH)
    const probe = new PerspectiveCamera(this.camera.fov, this.camera.aspect, this.camera.near, this.camera.far)
    const sees  = (pose: RigPose) => {
      placeCamera(pose, probe)
      probe.updateMatrixWorld(true)
      return board.fitsIn(probe)
    }
    if (yaw === goal.yaw && pitch === goal.pitch && sees(goal)) return
    const pose  = {
      ...goal,
      yaw,
      pitch
    }
    while (!sees(pose) && pose.distance < this.rig.maxDistance) pose.distance *= BOARD_ZOOM_STEP
    goal.yaw      = yaw
    goal.pitch    = pitch
    goal.distance = Math.min(pose.distance, this.rig.maxDistance)
    this.invalidate()
  }

  /** The M8 screen board shows (or is coming in). */
  get deviceScreenShown(): boolean {
    return this.board?.shown ?? false
  }

  /** The groove the M8 screen board shows, null when it shows none (or is going). */
  get deviceGroove(): Groove | null {
    return this.board?.shown ? this.board.groove : null
  }

  /** Where the pointer is on the board's plane, when the board shows and the pointer is over it. */
  private boardPoint(clientX: number, clientY: number): BoardPoint | null {
    const board = this.board
    if (!board?.shown) return null
    const point = this.picker.planePoint(board.content, clientX, clientY)
    return point && board.contains(point) ? point : null
  }

  pointerAt(clientX: number | null, clientY: number | null): void {
    const point = clientX == null || clientY == null ? null : this.boardPoint(clientX, clientY)
    if (this.board?.hoverAt(point)) this.invalidate()
  }

  // ---------------------------------------------------------------------------
  // Panel faces

  /** The instrument the M8 shows (null on any other view); turns over its panels. */
  setDeviceInstrument(instrument: number | null): void {
    if (this.faces.setDeviceInstrument(instrument)) this.facesChanged()
  }

  /** Turns a panel over by hand. */
  toggleFace(track: number, table: number): void {
    const layout = this.content.layout
    const panel  = layout?.panelOf(track, table)
    if (!panel || panel.instrument == null || !layout?.instrumentFace(panel.instrument)) return
    this.faces.toggle(panel)
    this.facesChanged()
  }

  /** The instrument panel a shot turns over: the one of the instrument its track plays most in the phrase it looks at. */
  private facePanelOf(shot: Shot): Panel | null {
    const layout = this.content.layout
    const track  = shot.tracks[0]
    const found  = layout?.instanceAt(track, shot.row)
    if (!layout || !found) return null
    const counts = new Map<number, number>()
    for (const id of layout.effective.get(found.key) ?? []) if (id != null && layout.instrumentFace(id)) counts.set(id, (counts.get(id) ?? 0) + 1)
    const [best] = [...counts.entries()].sort((a, b) => b[1] - a[1])
    return best ? (layout.tracks[track].panels.find((panel) => panel.instrument === best[0]) ?? null) : null
  }

  /** The screensaver turns a panel to its instrument face (null: back to the tables). */
  private showFace(panel: Panel | null): void {
    if (this.faces.setShown(panel)) this.facesChanged()
  }

  /** The layout makes room for the faces panels turn to at once, so a framing made now sees where they settle. */
  private facesChanged(): void {
    for (const view of this.content.trackViews) view.cards.applyFaceGoals()
    this.invalidate()
  }

  /**
   * Key I: turns over the panel of the selection (a panel cell, or the instrument a step
   * plays), turning the view to its wall first when needed.
   */
  toggleSelectedFace(): void {
    const { selection } = this.focus
    const layout        = this.content.layout
    if (!selection || !layout) return
    if (selection.kind === 'table' || selection.kind === 'instrument' || selection.kind === 'instParam') {
      this.toggleFace(selection.track, selection.table)
      return
    }
    if (selection.kind !== 'step') return
    const track      = selection.instance.track
    const instrument = layout.effective.get(selection.instance.key)?.[selection.step]
    const panel      = layout.tracks[track].panels.find((p) => p.instrument === instrument)
    if (!panel || instrument == null) return
    this.select({
      kind : 'instrument',
      instrument,
      table: panel.table,
      track
    }, { turn: true })
    this.toggleFace(track, panel.table)
  }

  // ---------------------------------------------------------------------------
  // Selection

  select(selection: Selection | null, options: SelectOptions = {}): void {
    const { focus, navigator } = this
    const changed              = !sameSelection(selection, focus.selection)
    // A navigation (the arrows, auto select) to another track pans by the distance between the tracks: where it left from, before anything folds.
    navigator.prepareDeparture(focus.selection, selection && changed && (options.turn || options.silent) ? selection : null)
    if (!selection) focus.middleTrack = focus.track()
    // A choice made here wins over the followed M8 cursor until the cursor moves, and over a track pressed by hand.
    if (!options.silent) {
      focus.followedTrack = null
      focus.handTrack     = null
    }
    focus.selection = selection
    // A directed show has the camera and the walls: a selection (Auto select) marks its cell and moves nothing.
    const moves     = !this.show
    // Leaving a track folds what navigations unfolded on it (cleared, the followed M8 cursor's track keeps them).
    if (moves) navigator.foldAutoExcept(selection ? selectionTrack(selection) : focus.followedTrack)
    this.refreshMarkers()
    // The HUD first: its selection panel takes its new size, which the framing keeps clear of.
    if (changed && !options.silent) this.onSelect(selection)
    if (!moves) return
    if (selection && options.turn) navigator.reachCell(selection, true, options.landTop)
    else if (selection && options.reveal !== false) navigator.scrollIntoView(selection)
    if (selection && options.focus) navigator.focusSelection(selection)
  }

  getSelection(): Selection | null {
    return this.focus.selection
  }

  /** Where the M8 cursor is (every place the item under it appears). */
  setDevicePlaces(selections: Selection[]): void {
    this.highlights.devicePlaces = selections
    this.refreshMarkers()
  }

  /** The cells of the block the M8 selects (Shift+Option), in every place it is; empty when it selects none. */
  setDeviceBlock(cells: Selection[]): void {
    this.highlights.deviceBlock = cells
    this.refreshMarkers()
  }

  private refreshMarkers(): void {
    const { layout, trackViews } = this.content
    if (layout) {
      const places = [...this.highlights.devicePlaces, ...(this.focus.selection ? [this.focus.selection] : [])]
      if (this.emptyRows.update(layout, places, trackViews)) {
        this.pool.setBlocks([...this.songBlocks, ...this.emptyRows.blocks], true)
        this.setBounds(layout)
      }
    }
    this.highlights.refresh(this.focus.selection, this.palette)
    this.invalidate()
  }

  /**
   * Arrow keys: rows down the song, columns across the step then the next track. Coarse
   * (Shift+arrows): up / down a whole phrase, left / right the same cell in the next track;
   * on a table, up / down go to its first or last row. See selectionMoves.
   */
  moveSelection(rowDelta: number, columnDelta: number, coarse = false): void {
    const layout = this.content.layout
    if (!layout) return
    const { selection } = this.focus
    if (!selection) {
      const start = firstStepNear(layout, this.focus.track(), this.rig.goal.target.y)
      if (start) this.select(start, { focus: false })
      return
    }
    const showsFace = (panel: Panel) => this.content.trackViews[panel.track]?.cards.shownFace(panel) === 'inst'
    const moved     = movedSelection(layout, selection, rowDelta, columnDelta, coarse, showsFace)
    if (moved) this.select(moved, { turn: true })
  }

  // ---------------------------------------------------------------------------
  // Pointer input (see pointerControls)

  dragPan(fromX: number, fromY: number, toX: number, toY: number): void {
    this.hand.dragPan(fromX, fromY, toX, toY)
  }

  panned(): void {
    this.hand.panned()
  }

  turnStarted(clientX: number, clientY: number): void {
    this.hand.turnStarted(this.trackAt(clientX, clientY))
  }

  turnedByHand(): void {
    this.hand.turnedByHand()
  }

  turnEnded(): void {
    this.hand.turnEnded()
  }

  zoomAt(clientX: number, clientY: number, factor: number): void {
    this.hand.zoomAt(clientX, clientY, factor)
    this.invalidate()
  }

  /** The track under a pointer position: the cell's there, else the column or unfolded wall shown there. */
  private trackAt(clientX: number, clientY: number): number | null {
    const cell = this.cellAt(clientX, clientY)
    if (cell) return selectionTrack(cell)
    const [ndcX, ndcY] = this.probe.ndcAt(clientX, clientY)
    return this.placement.trackUnder(this.probe.lens(), this.rig.current, ndcX, ndcY)
  }

  interacted(): void {
    this.interactedAt = performance.now()
  }

  /** The board is drawn over the song: what it covers cannot be picked. */
  buttonAt(clientX: number, clientY: number): SceneButton | null {
    const point = this.boardPoint(clientX, clientY)
    if (point) {
      const action = this.board?.actionAt(point) ?? null
      return action ? {
        kind: 'board',
        action
      } : null
    }
    return this.picker.pickButton(this.content.trackViews, clientX, clientY)
  }

  cellAt(clientX: number, clientY: number): Selection | null {
    if (this.boardPoint(clientX, clientY)) return null
    const { layout, trackViews } = this.content
    return layout ? this.picker.pickCell(layout, trackViews, clientX, clientY) : null
  }

  hover(selection: Selection | null): void {
    if (sameSelection(selection, this.highlights.hovered)) return
    this.highlights.hovered = selection
    this.refreshMarkers()
    this.onHover(selection)
  }

  /** A click selects (nothing: clears) and opens the wall of the track pressed until a click goes to another track, unless its buttons keep it open. */
  click(selection: Selection | null, clientX: number, clientY: number): void {
    if (this.boardPoint(clientX, clientY)) return
    this.select(selection, { reveal: false })
    const track = selection ? selectionTrack(selection) : this.trackAt(clientX, clientY)
    if (track != null) this.navigator.openTrack(track)
  }

  doubleClick(selection: Selection): void {
    this.select(selection, { focus: true })
  }

  pressButton(button: SceneButton): void {
    if (button.kind === 'board') {
      this.onBoardAction(button.action)
      this.invalidate()
    } else if (button.kind === 'flip') this.toggleFace(button.track, button.table)
    else if (button.kind === 'fold') this.toggleFold(button.track, button.section)
    else if (button.kind === 'cols') this.cycleColumns(button.track)
    else this.onTrackButton(button.track, button.kind)
  }

  // ---------------------------------------------------------------------------
  // Playback

  /** The M8's Table view shows table `table` on these rows (see TablePlayback.observeTableView). */
  observeTableView(table: number, main: number | null, lanes: (number | null)[], track: number | null): void {
    this.marks.observeTableView(table, main, lanes, track)
  }

  /** Where the song plays, read each frame (null stops it). */
  setPlayheadSource(source: (() => (TrackPlayhead | null)[]) | null): void {
    this.marks.source = source
    this.invalidate()
  }

  // ---------------------------------------------------------------------------
  // Frame

  private resize(): void {
    const width  = this.container.clientWidth
    const height = this.container.clientHeight
    if (width === 0 || height === 0) return
    this.renderer.setSize(width, height, false)
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
    this.highlights.resize(width, height)
    this.invalidate()
  }

  /**
   * Places the playheads, and, when following playback, scrolls with the one furthest down the
   * song (a track looping a chain of its own stays behind, under its halo); returns true while
   * anything plays.
   */
  private updatePlayheads(dt: number): boolean {
    const playing = this.marks.update(dt, this.rig.current, this.palette)
    if (playing && this.navigator.followPlayback && !this.board?.shown) this.navigator.aimAtPlayhead()
    return playing
  }

  /** Sticky headers and panels, panel glides and links; returns true while anything moves. */
  private updateStickyParts(dt: number, textOn: boolean): boolean {
    const { busy, panelsMoved } = this.sticky.update(dt, textOn)
    // Markers and thick links attached to a panel follow it, frame by frame.
    if (panelsMoved && this.focus.selection) this.refreshMarkers()
    return busy || panelsMoved
  }

  /** Eases the walls and places the tracks (see TrackPlacement.update); the rules between song rows follow. */
  // ---------------------------------------------------------------------------
  // Fold (see SongFold)

  /**
   * Folds the song like an accordion: each song row in `goal` (by song row number) to one line
   * ('song') or one line per phrase ('chain'); the others unfold. It moves over a few frames.
   */
  setFold(goal: ReadonlyMap<number, FoldMode>): void {
    this.deviceFold = goal
    this.applyFoldGoal()
  }

  /** Key G: folds every song row to one line, then every phrase to one line, then unfolds. The M8's selection mode wins while it lasts. */
  cycleHandFold(): void {
    this.handFold = this.handFold == null ? 'song' : this.handFold === 'song' ? 'chain' : null
    this.applyFoldGoal()
  }

  /** The fold the M8 asks for (selection mode), else the one chosen by hand. */
  private applyFoldGoal(): void {
    const layout = this.content.layout
    if (!layout) return
    const hand = this.handFold
    const goal = this.deviceFold.size > 0 || !hand ? this.deviceFold : new Map(layout.timeline.bands.map((band) => [band.songRow, hand] as const))
    layout.fold.setGoal(goal)
    this.invalidate()
  }

  /**
   * Moves the fold a frame on, keeping the place followed or selected where it is on screen (the
   * rest folds around it); true while it moves.
   */
  private stepFold(dt: number): boolean {
    const layout = this.content.layout
    if (!layout?.fold.active) return false
    const anchor = this.foldAnchor(layout)
    const before = anchor?.()
    if (!layout.fold.step(dt)) return false
    if (anchor && before != null) {
      const dy                  = anchor() - before
      this.rig.goal.target.y    += dy
      this.rig.current.target.y += dy
    }
    this.applyFold(layout)
    return true
  }

  /** The height that should stay on screen while the song folds: the place followed or selected, else the middle of the view. */
  private foldAnchor(layout: SongLayout): (() => number) | null {
    const place = this.focus.followedSelection ?? this.focus.selection
    switch (place?.kind) {
      case 'songCell':
        return () => layout.songRowY(place.songRow)
      case 'chain':
        return () => layout.rowY(place.instance.row)
      case 'step':
        return () => layout.rowY(place.instance.row + place.step)
      default: {
        const row = layout.rowAtY(this.rig.current.target.y)
        return row == null ? null : () => layout.rowY(row)
      }
    }
  }

  /** Moves everything drawn flat to where the fold puts it, and the marks with it. */
  private applyFold(layout: SongLayout): void {
    for (const view of this.content.trackViews) view.applyFold()
    this.spineParts.apply(layout.fold)
    const rules = this.bandRules?.geometry.getAttribute('position')
    if (rules) {
      layout.timeline.bands.forEach((_, b) => {
        const y = layout.songRowY(b) + BAND_GAP / 2
        rules.setY(b * 2, y)
        rules.setY(b * 2 + 1, y)
      })
      rules.needsUpdate = true
    }
    this.highlights.refresh(this.focus.selection, this.palette)
  }

  /** How much a block shows for the fold: its segment's share. */
  private foldAlpha(block: TextBlock): number {
    const layout = this.content.layout
    if (block.foldRow == null || !layout) return 1
    return layout.fold.frames[layout.fold.segmentOfRow(block.foldRow)].alpha
  }

  /** Where a block is now (see TextPool.extentOf): drawn flat in its segment, moved by the fold. */
  private blockExtent(block: TextBlock): [number, number] {
    const layout = this.content.layout
    if (block.foldRow == null || !layout) return [block.y, block.y - block.height]
    const index = layout.fold.segmentOfRow(block.foldRow)
    const frame = layout.fold.frames[index]
    const pitch = Math.cos(frame.angle)
    const top   = frame.y - (layout.fold.segments[index].flatTop - block.y) * pitch
    return [top, top - block.height * pitch]
  }

  /** The group of the spine a song row's number is drawn in (see emptyRows). */
  private spineAt(row: number): Object3D {
    const layout = this.content.layout
    return layout ? this.spineParts.at(layout.fold, row) : this.spine
  }

  private updateWalls(dt: number): boolean {
    const walls = this.placement.update(dt, this.rig.current.yaw)
    let busy    = walls.busy
    this.highlights.followWalls(this.focus.selection)
    // The rules between song rows cross every track, to the end of the last: they leave with the folded tracks, or they would cut across the view along the wall.
    const rules = this.bandRules
    if (rules) {
      const material = rules.material as LineBasicMaterial
      const width    = walls.end + 4
      if (Math.abs(material.opacity - BAND_RULE_OPACITY * walls.staying) > 1e-4 || Math.abs(rules.scale.x - width) > 1e-3) busy = true
      material.opacity = BAND_RULE_OPACITY * walls.staying
      rules.position.x = -4
      rules.scale.x    = width
    }
    return busy
  }

  private tick(): void {
    const now       = performance.now()
    const elapsed   = now - this.lastTickAt
    const dt        = Math.min(0.05, elapsed / 1000)
    this.lastTickAt = now
    this.beforeFrame?.(Math.min(1000, elapsed))
    this.placement.noteSettledColumns()
    this.sticky.limitPan()
    let busy       = this.rig.update(dt)
    const pxPerRow = (ROW_H / (2 * this.probe.visibleHalfHeight(this.rig.current.distance))) * this.container.clientHeight
    const textOn   = pxPerRow > MIN_TEXT_PX_PER_ROW
    if (this.updateStickyParts(dt, textOn)) busy = true
    if (this.updateWalls(dt)) busy = true
    if (this.stepFold(dt)) busy = true
    const playing = this.updatePlayheads(dt)
    if (this.board) {
      if (this.board.update(dt)) busy = true
      if (this.board.gone) {
        this.board.dispose()
        this.board = null
      }
    }

    this.rig.apply(this.camera)
    const camera    = this.rig.current
    const half      = this.probe.visibleHalfHeight(camera.distance)
    const barsAlpha = 0.08 + 0.82 * (1 - smoothstep(5, 10, pxPerRow))
    for (const view of this.content.trackViews) view.setBarsAlpha(barsAlpha)
    const fog = this.scene.fog as Fog
    fog.near  = camera.distance * 1.05 + 10
    fog.far   = camera.distance * 2.2 + 160

    const views       = this.content.trackViews
    const reach       = half * (1.25 + Math.abs(Math.sin(camera.pitch)) * 2)
    // Rows seen on any track (turned, a track further back shows rows far below the target), at least those around the target.
    const seen        = this.drawOrder.update(this.camera, views, (track) => this.placement.shownWallLength(track) ?? views[track].track.wallLen, fog.far)
    const textTop     = Math.max(camera.target.y + reach, seen?.[0] ?? Number.NEGATIVE_INFINITY)
    const textBottom  = Math.min(camera.target.y - reach, seen?.[1] ?? Number.POSITIVE_INFINITY)
    const textChanged = this.pool.update(textTop, textBottom, camera.target.y, (block) => {
      if (!textOn && block.layer !== 'static') return 0
      const folded = this.foldAlpha(block)
      if (block.layer === 'wall') return (views[block.track]?.sideAlpha ?? 0) * folded
      return (block.track < 0 ? 1 : (views[block.track]?.frontAlpha ?? 1)) * folded
    })

    const pulsing     = this.highlights.pulse(now)
    this.renderAtCadence(now, {
      moving: this.dirty || busy || textChanged,
      playing,
      pulsing
    })
  }

  /**
   * yam8d draws the M8 screen next to this page: full frame rate only while the view is
   * being handled, 50 fps while the song plays (the glide and the beat flashes), at most
   * ~40 fps for other animations, nothing when still.
   */
  private renderAtCadence(now: number, state: { moving: boolean; playing: boolean; pulsing: boolean }): void {
    // A directed show moves the camera every frame: full frame rate, so its moves are smooth.
    const interacting = this.show != null || now - this.interactedAt < INTERACTION_MS
    const interval    = interacting
      ? 0
      : state.playing
        ? PLAYING_FRAME_MS
        : state.moving
          ? MOVING_FRAME_MS
          : state.pulsing
            ? PULSE_FRAME_MS
            : Number.POSITIVE_INFINITY
    const sinceRender = now - this.renderedAt
    // 2 ms of slack for frame timing jitter.
    if (sinceRender < interval - 2) return
    this.renderer.render(this.scene, this.camera)
    // Keep the cadence (50 fps on a 60 Hz screen skips one frame in six, evenly) unless far behind.
    this.renderedAt = interval > 0 && sinceRender < interval * 2 ? this.renderedAt + interval : now
    this.dirty      = false
  }
}
