// The flat UI over the 3D view: toolbar, options menu, exploration progress, the selected
// cell's meaning, notices, confirmations and key hints. Plain DOM; colours come from the same
// palette as the scene. User actions go out through onAction.

import { debugLog } from '../model/debugLog'
import type { CellDescription } from '../model/description'
import type { Palette } from '../model/palette'
import { IDLE_CHOICES, PULSE_INTENSITY_RANGE, WALL_DEGREES_RANGE } from '../model/viewOptions'

/** A part of the view a panel of the HUD covers, in pixels from the view's top-left corner (the 3D view keeps clear of it). */
export type CoveredArea = Pick<DOMRectReadOnly, 'left' | 'top' | 'width' | 'height'>

export type Action =
  | 'device'
  | 'explore'
  | 'cancel'
  | 'theme'
  | 'chords'
  | 'follow'
  | 'autoselect'
  | 'front'
  | 'angle'
  | 'side'
  | 'overview'
  | 'expand'
  | 'allfx'
  | 'allpanels'
  | 'dramatic'
  | 'screensaver'
  | 'showcolours'
  | 'played'
  | 'trim'
  | 'export'
  | 'import'
  | 'demo'
  | 'show'
  | 'help'

/** A toolbar or menu button: its action, label and tooltip. */
type ButtonSpec = [action: Action, label: string, title: string]

const PART_LABELS: Record<CellDescription['parts'][number]['kind'], string> = {
  field     : 'Selected value',
  fxInfo    : 'Command',
  fxTarget  : 'Command',
  meaning   : 'What it does',
  fxLane    : 'Playback',
  relative  : 'Relative effect',
  optionInfo: 'Selected option',
  fieldInfo : 'About this setting',
  fileInfo  : 'File action',
  instrument: 'Instrument type',
  section   : 'Section',
  scale     : 'Scale',
  track     : 'Track',
  location  : 'Location',
  line      : 'M8 row'
}

const element           = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] => {
  const created = document.createElement(tag)
  if (className) created.className = className
  if (text != null) created.textContent = text
  return created
}

const HELP_HTML         = `
  <div class="help-title">NAVIGATE</div>
  <dl>
    <dt>Drag</dt><dd>pan</dd>
    <dt>Right drag · Shift drag</dt><dd>turn around the track under the pointer (Shift flips a drag at once)</dd>
    <dt>FX · INS</dt><dd>buttons in a track header: unfold the step details (velocity, instrument, FX) · the instrument and table panels, from any angle; as many tracks as you like. A part the selection or the M8 cursor goes to unfolds by itself (only the label lights) and folds again when it leaves the track; its button keeps it. UNFOLD FX · INS in the top bar do it for every track</dd>
    <dt>+ · -</dt><dd>beside INS when a track's panels want more than two columns: add a column (up to four) · back to two</dd>
    <dt>Wheel</dt><dd>scroll the song · Shift: sideways · Ctrl/pinch zooms</dd>
    <dt>Click · Double click</dt><dd>select · focus</dd>
    <dt>Arrows · PgUp/PgDn</dt><dd>move the selection · scroll 16 rows</dd>
    <dt>Shift+Arrows</dt><dd>a whole phrase up / down · the same cell in the next / previous track</dd>
    <dt>0 1 2 3</dt><dd>all · front · turn · side</dd>
    <dt>E · F</dt><dd>unfold (or fold) every track · focus selection</dd>
    <dt>I</dt><dd>turn the selected instrument panel over: its table or its instrument (parameters and modulators). It turns by itself while the M8 shows that instrument</dd>
    <dt>G</dt><dd>fold the song like an accordion: each song row to one line, then each phrase to one line, then back. It folds by itself while the M8 is in selection mode (Shift+Option) on the Song view (song rows) or the Chain view (that chain's phrases), so the block shows how many it spans</dd>
    <dt>X</dt><dd>dramatic angles: each cut to front, turn or side takes a skewed angle</dd>
    <dt>S</dt><dd>screensaver: full screen, the menus go, and the camera cuts and moves by itself in time with the song (any key, click or mouse move ends it)</dd>
    <dt>T</dt><dd>played notes: transposed phrases show the notes they play instead of the notes written</dd>
    <dt>A</dt><dd>auto select: the selection follows the M8 cursor</dd>
    <dt>Enter</dt><dd>show the selection on the M8</dd>
    <dt>Space · Shift Space</dt><dd>play / stop the M8 · continue from the cursor</dd>
    <dt>P</dt><dd>jump to where the song plays (the playhead furthest down). A track playing out of sight glows under its header (above the view) or at the bottom (below it)</dd>
    <dt>M</dt><dd>check the song's MIDI sync (offers to set it)</dd>
    <dt>Esc</dt><dd>clear selection</dd>
  </dl>`

/** CSS custom properties set from the palette. */
const PALETTE_VARIABLES : [variable: string, color: keyof Palette][] = [
  ['--bg', 'background'],
  ['--panel', 'panel'],
  ['--panel-header', 'panelHeader'],
  ['--rule', 'rule'],
  ['--label', 'label'],
  ['--title', 'title'],
  ['--value', 'value'],
  ['--empty', 'empty'],
  ['--hot', 'hot'],
  ['--hover', 'hover'],
  ['--link', 'link'],
  ['--table-link', 'tableLink'],
  ['--device', 'device'],
]

export class Hud {
  onAction        : (action: Action) => void = () => {}
  /** The mute / solo MIDI channel was changed (1..16). */
  onChannel       : (channel: number) => void = () => {}
  /** The wall angle slider moved (degrees). */
  onWallDegrees   : (degrees: number) => void = () => {}
  /** The idle time that starts the screensaver was changed (minutes, 0 for never). */
  onIdleMinutes   : (minutes: number) => void = () => {}
  onPulseIntensity: (percent: number) => void = () => {}
  /** The selection panel was pinned open or unpinned. */
  onInfoPinned    : (pinned: boolean) => void = () => {}
  /** The ? button was double clicked: save the debug log. */
  onDebugExport   : () => void = () => {}
  /** Called with the bottom edge of the top bar (pixels) when its size changes. */
  onTopBarResize  : (bottom: number) => void = () => {}
  /** Called with what the selection panel covers of the view (see coveredAreas) when it changes. */
  onCoveredAreas  : (areas: CoveredArea[]) => void = () => {}
  private topBar! : HTMLElement
  private root!   : HTMLElement

  private readonly channelSelect = element('select', 'channel-select')
  private readonly wallSlider    = element('input', 'wall-slider')
  private readonly wallValue     = element('span', 'wall-value')
  private readonly idleSelect    = element('select', 'channel-select')
  private readonly pulseSlider   = element('input', 'wall-slider')
  private readonly pulseValue    = element('span', 'wall-value')
  private readonly status        = element('div', 'status')
  private readonly summary       = element('div', 'summary')
  private readonly buttons       = new Map<Action, HTMLButtonElement>()
  private readonly progress      = element('div', 'progress hidden')
  private readonly progressText  = element('div', 'progress-text')
  private readonly progressBar   = element('div', 'progress-bar')
  /** The selection panel: a tab on the right edge that slides out on hover, or stays out when pinned. */
  private readonly info          = element('aside', 'info empty')
  private readonly infoTab       = element('div', 'info-tab')
  private readonly infoTabTitle  = element('span', 'info-tab-title')
  private readonly infoBody      = element('div', 'info-body')
  /** The options panel: a tab on the left edge that slides out on hover, or stays out when clicked. */
  private readonly menu          = element('aside', 'menu')
  private readonly hoverLine     = element('div', 'hover-line')
  private readonly toast         = element('div', 'toast hidden')
  private readonly confirmBox    = element('div', 'confirm hidden')
  private readonly help          = element('div', 'help hidden')
  private toastTimer             = 0

  constructor(root: HTMLElement, infoPinned = false) {
    const topBar = element('header', 'topbar')
    const brand  = element('div', 'brand')
    brand.append(element('span', 'brand-mark', 'M8'), element('span', 'brand-name', 'SONG EXPLORER'))
    const left = element('div', 'top-left')
    left.append(brand, this.status, this.summary)
    topBar.append(left, this.buildToolbar())
    this.buildMenu()
    this.buildInfoPanel(infoPinned)

    const cancel = element('button', 'tool danger', 'Cancel')
    cancel.addEventListener('click', () => this.onAction('cancel'))
    const progressTrack = element('div', 'progress-track')
    progressTrack.append(this.progressBar)
    this.progress.append(this.progressText, progressTrack, cancel)

    this.help.innerHTML = HELP_HTML
    this.help.addEventListener('click', () => this.help.classList.add('hidden'))

    const footer = element('footer', 'footer')
    footer.append(this.hoverLine, element('div', 'hints', 'drag to pan · right drag to turn · wheel to scroll · ctrl+wheel to zoom · click a cell · ? for keys'))

    root.append(topBar, this.menu, this.info, this.progress, this.confirmBox, this.toast, this.help, footer)
    this.renderInfo(null)
    // The top bar wraps onto more rows in a narrow window; the 3D view keeps its track headers under whatever it takes.
    this.topBar = topBar
    this.root   = root
    new ResizeObserver(() => this.onTopBarResize(this.topBarBottom())).observe(topBar)
    // The selection panel changes size with what it shows, and moves with the window.
    const covered = new ResizeObserver(() => this.onCoveredAreas(this.coveredAreas()))
    for (const target of [root, this.info, this.infoTab]) covered.observe(target)
  }

  /** Pixels from the top of the page to the bottom edge of the top bar. */
  topBarBottom(): number {
    return this.topBar.getBoundingClientRect().bottom - this.root.getBoundingClientRect().top
  }

  private button([action, label, title]: ButtonSpec): HTMLButtonElement {
    const button          = element('button', 'tool', label)
    button.title          = title
    button.dataset.action = action
    button.addEventListener('click', () => this.onAction(action))
    this.buttons.set(action, button)
    return button
  }

  private buildToolbar(): HTMLElement {
    const tools = element('nav', 'tools')
    const group = (...specs: ButtonSpec[]) => {
      const buttons = element('div', 'tool-group')
      for (const spec of specs) buttons.append(this.button(spec))
      tools.append(buttons)
    }
    group(['device', 'Connect M8', 'Connect to the M8 from this page (Web Serial, WebUSB or Web MIDI), with its audio'])
    group(
      ['explore', 'Explore song', 'Walk song, chains, phrases, instruments and tables on the M8 (moves around, never edits)'],
      ['follow', 'Follow M8', 'Highlight and follow what the M8 cursor is on'],
      [
        'autoselect',
        'Auto select',
        'Select what the M8 cursor is on and show what it means; instrument, FX, table and instrument panel cells turn the view (A)',
      ],
    )
    group(
      ['overview', 'All', 'Whole song, all tracks (0)'],
      ['front', 'Front', 'Tracker view (1)'],
      ['angle', 'Turn', 'Turn the view a little, seen from above (2)'],
      ['side', 'Side', 'Look from well round the side, level with the walls (3)'],
    )
    tools.append(this.buildFoldGroup())
    group(['help', '?', 'Keys and mouse · double click: save the debug log'])
    this.buttons.get('help')?.addEventListener('dblclick', () => this.onDebugExport())
    this.setButton('device', { hidden: true })
    return tools
  }

  /**
   * The fold buttons of every track, the way each track header has them: lit when every track
   * keeps that part unfolded, only the label when some tracks have it unfolded. E does both.
   */
  private buildFoldGroup(): HTMLElement {
    const group = element('div', 'tool-group folds')
    group.title = 'Every track at once, like the FX and INS buttons of a track header · E: both'
    const fx    = this.button(['allfx', 'FX', 'Unfold the step details (velocity, instrument, FX) of every track; again folds them'])
    const ins   = this.button(['allpanels', 'INS', 'Unfold the instrument and table panels of every track; again folds them'])
    fx.classList.add('fold-fx')
    ins.classList.add('fold-ins')
    group.append(element('span', 'tool-label', 'UNFOLD'), fx, ins)
    return group
  }

  /** The options panel: a tab on the left edge with the settings used less often. */
  private buildMenu(): void {
    const body    = element('div', 'menu-body')
    const section = (heading: string, ...items: (HTMLElement | ButtonSpec)[]) => {
      const list = element('div', 'menu-items')
      for (const item of items) list.append(Array.isArray(item) ? this.button(item) : item)
      body.append(element('div', 'menu-heading', heading), list)
    }
    section(
      'VIEW',
      ['dramatic', 'Dramatic', 'Skewed, tilted camera angles for front, turn and side (X)'],
      ['played', 'Played notes', 'Notes show what they play instead of what is written: moved by a transpose in the transpose colour, moved only by the scale in the scale colour (T)'],
      ['trim', 'Trim tables', 'Tables show their rows down to the last one with something in it; an empty table shows only its title'],
      this.buildWallSlider(),
    )
    section(
      'SCREENSAVER',
      [
        'screensaver',
        'Start screensaver',
        'Full screen, no menus: the camera picks tracks, cuts and moves in time with the tempo, whether the song plays or not (S). Any key, click or mouse move ends it',
      ],
      ['showcolours', 'Animated colours', 'While the screensaver runs, all the colours of the theme turn round the colour wheel and the background flashes on the accents of the song'],
      this.buildPulseSlider(),
      this.buildIdlePicker(),
    )
    section(
      'M8',
      ['theme', 'Read theme', 'Open the Theme View on the M8 and use its exact colours'],
      ['chords', 'Read chord banks', 'Read the 16 chord banks of every Hypersynth from the M8, so a CRD command can be named as a chord'],
      this.buildChannelPicker(),
    )
    section(
      'SONG FILE',
      ['export', 'Export', 'Save the explored song as JSON'],
      ['import', 'Import', 'Load a song JSON or an .m8s file'],
      ['demo', 'Demo', 'Show the demo song'],
    )
    const tab = element('div', 'menu-tab')
    tab.append(element('span', 'menu-tab-kicker', 'OPTIONS'))
    tab.title = 'Hover to open · click to keep open'
    tab.addEventListener('click', () => this.menu.classList.toggle('pinned'))
    this.menu.append(body, tab)
  }

  /**
   * The part of the view the selection panel covers once it has slid where it goes, in the view's
   * pixels: the whole panel while pinned open, else its tab on the right edge (a hover opens it
   * only for a moment). Measured on the layout boxes, so a slide under way does not count.
   */
  coveredAreas(): CoveredArea[] {
    const { info, infoTab } = this
    const pinned            = info.classList.contains('pinned')
    const area              : CoveredArea = {
      left  : pinned ? info.offsetLeft : this.root.clientWidth - infoTab.offsetWidth,
      top   : pinned ? info.offsetTop : info.offsetTop + infoTab.offsetTop,
      width : pinned ? info.offsetWidth : infoTab.offsetWidth,
      height: pinned ? info.offsetHeight : infoTab.offsetHeight
    }
    return area.width > 0 && area.height > 0 ? [area] : []
  }

  /** How far a track's wall (FX, instruments and tables) is turned from the front: 20° is nearly flat to the tracker view, 80° nearly edge on. */
  private buildWallSlider(): HTMLElement {
    const label          = element('label', 'tool wall-angle', 'WALL ANGLE ')
    label.title          = 'How far the FX, instrument and table wall of an unfolded track is turned from the front: low reads best from the front, high leaves more room beside the next track'
    this.wallSlider.type = 'range'
    this.wallSlider.min  = String(WALL_DEGREES_RANGE.min)
    this.wallSlider.max  = String(WALL_DEGREES_RANGE.max)
    this.wallSlider.step = '1'
    this.wallSlider.addEventListener('input', () => {
      const degrees              = Number(this.wallSlider.value)
      this.wallValue.textContent = `${degrees}°`
      this.onWallDegrees(degrees)
    })
    label.append(this.wallSlider, this.wallValue)
    return label
  }

  setWallDegrees(degrees: number): void {
    this.wallSlider.value      = String(degrees)
    this.wallValue.textContent = `${degrees}°`
  }

  /** How hard the accents of the song kick the screensaver's camera and background (0: not at all). */
  private buildPulseSlider(): HTMLElement {
    const label           = element('label', 'tool wall-angle', 'PULSE ')
    label.title           = "How hard the accents of the song kick the screensaver's view and background: 0 keeps them still, 100 is the usual kick, 200 doubles it"
    this.pulseSlider.type = 'range'
    this.pulseSlider.min  = String(PULSE_INTENSITY_RANGE.min)
    this.pulseSlider.max  = String(PULSE_INTENSITY_RANGE.max)
    this.pulseSlider.step = String(PULSE_INTENSITY_RANGE.step)
    this.pulseSlider.addEventListener('input', () => {
      const percent               = Number(this.pulseSlider.value)
      this.pulseValue.textContent = `${percent}%`
      this.onPulseIntensity(percent)
    })
    label.append(this.pulseSlider, this.pulseValue)
    return label
  }

  setPulseIntensity(percent: number): void {
    this.pulseSlider.value      = String(percent)
    this.pulseValue.textContent = `${percent}%`
  }

  /** How long the page may be left alone before the screensaver starts by itself. */
  private buildIdlePicker(): HTMLElement {
    const label = element('label', 'tool channel', 'START AFTER ')
    label.title = 'Start the screensaver by itself when nothing was touched for this long (it cannot go full screen then: press S, or F11, for that)'
    for (const minutes of IDLE_CHOICES) this.idleSelect.append(new Option(minutes === 0 ? 'never' : `${minutes} min`, String(minutes)))
    this.idleSelect.addEventListener('change', () => this.onIdleMinutes(Number(this.idleSelect.value)))
    label.append(this.idleSelect)
    return label
  }

  setIdleMinutes(minutes: number): void {
    this.idleSelect.value = String(minutes)
  }

  /** The screensaver: every panel, button and hint goes, and so does the pointer. */
  setCalm(calm: boolean): void {
    this.root.classList.toggle('calm', calm)
  }

  /** The MIDI channel the track mute / solo buttons send on: the M8's CC MAP CHAN. */
  private buildChannelPicker(): HTMLElement {
    const label = element('label', 'tool channel', 'CC MAP CH ')
    label.title = "MIDI channel of the track mute / solo buttons: CC MAP CHAN in the M8's MIDI Settings (11 by default)"
    for (let channel = 1; channel <= 16; channel += 1) this.channelSelect.append(new Option(String(channel), String(channel)))
    this.channelSelect.addEventListener('change', () => this.onChannel(Number(this.channelSelect.value)))
    label.append(this.channelSelect)
    return label
  }

  private buildInfoPanel(pinned: boolean): void {
    this.info.classList.toggle('pinned', pinned)
    this.infoTab.append(element('span', 'info-tab-kicker', 'CELL DETAILS'), this.infoTabTitle)
    this.infoTab.title = 'Hover to preview · click to keep open'
    this.infoTab.addEventListener('click', () => this.togglePin())
    this.info.append(this.infoTab, this.infoBody)
  }

  applyPalette(palette: Palette): void {
    const style = document.documentElement.style
    for (const [variable, color] of PALETTE_VARIABLES) style.setProperty(variable, palette[color] as string)
  }

  setStatus(text: string, kind: 'ok' | 'off' | 'busy' = 'off'): void {
    this.status.textContent  = text
    this.status.dataset.kind = kind
  }

  statusText(): string {
    return this.status.textContent ?? ''
  }

  setSummary(text: string): void {
    this.summary.textContent = text
  }

  setEnabled(action: Action, enabled: boolean): void {
    const button = this.buttons.get(action)
    if (button) button.disabled = !enabled
  }

  setButton(action: Action, { label, hidden }: { label?: string; hidden?: boolean }): void {
    const button = this.buttons.get(action)
    if (!button) return
    if (label != null) button.textContent = label
    // Hide the whole group when its only button is hidden.
    if (hidden != null) (button.parentElement?.childElementCount === 1 ? button.parentElement : button)?.classList.toggle('hidden', hidden)
  }

  setChannel(channel: number): void {
    this.channelSelect.value = String(channel)
  }

  setActive(action: Action, active: boolean): void {
    this.buttons.get(action)?.classList.toggle('active', active)
  }

  /** Lights a fold button of the top bar: all (every track keeps the part unfolded), some, or off. */
  setFoldCoverage(action: Action, coverage: 'off' | 'some' | 'all'): void {
    const button = this.buttons.get(action)
    button?.classList.toggle('active', coverage === 'all')
    button?.classList.toggle('some', coverage === 'some')
  }

  /** Shows the progress bar; a null fraction shows it running without a measure. */
  showProgress(text: string, fraction: number | null): void {
    this.progress.classList.remove('hidden')
    this.progressText.textContent = text
    this.progressBar.style.width  = fraction == null ? '100%' : `${Math.round(fraction * 100)}%`
    this.progressBar.classList.toggle('indeterminate', fraction == null)
  }

  hideProgress(): void {
    this.progress.classList.add('hidden')
  }

  /** Shows a notice; it goes to the debug log too (a warning is kept for the whole session) unless `record` is false. */
  notify(text: string, kind: 'info' | 'warn' = 'info', ms = 4200, record = true): void {
    if (record) {
      if (kind === 'warn') debugLog.problem('notice', text)
      debugLog.throttled(`notice:${text}`, 3000, 'notice', {
        kind,
        text
      })
    }
    this.toast.textContent  = text
    this.toast.dataset.kind = kind
    this.toast.classList.remove('hidden')
    clearTimeout(this.toastTimer)
    this.toastTimer = window.setTimeout(() => this.toast.classList.add('hidden'), ms)
  }

  toggleHelp(): void {
    this.help.classList.toggle('hidden')
  }

  /** A yes/no question over the view; resolves true on the confirming button. */
  confirm(title: string, body: string, confirmLabel = 'Continue'): Promise<boolean> {
    return new Promise((resolve) => {
      this.confirmBox.replaceChildren()
      const card    = element('div', 'confirm-card')
      const yes     = element('button', 'tool primary', confirmLabel)
      const no      = element('button', 'tool', 'Cancel')
      const actions = element('div', 'confirm-actions')
      actions.append(no, yes)
      card.append(element('div', 'confirm-title', title), element('p', 'confirm-body', body), actions)
      this.confirmBox.append(card)
      this.confirmBox.classList.remove('hidden')
      const answer = (value: boolean) => {
        this.confirmBox.classList.add('hidden')
        resolve(value)
      }
      yes.addEventListener('click', () => answer(true))
      no.addEventListener('click', () => answer(false))
      yes.focus()
    })
  }

  setHover(text: string | null): void {
    this.hoverLine.textContent = text ?? ''
  }

  private togglePin(): void {
    const pinned = this.info.classList.toggle('pinned')
    const button = this.info.querySelector('.info-pin')
    if (button) {
      button.textContent = pinned ? 'Unpin' : 'Pin'
      button.setAttribute('title', pinned ? 'Let the panel close when the pointer leaves' : 'Keep this panel open')
    }
    this.onInfoPinned(pinned)
    this.onCoveredAreas(this.coveredAreas())
  }

  /** The selection panel: path, title, the SDK's reading, facts and the Show on M8 button. */
  renderInfo(description: CellDescription | null, canShow = false): void {
    const body = this.infoBody
    body.replaceChildren()
    this.info.classList.toggle('empty', !description)
    this.infoTabTitle.textContent = description?.title ?? ''
    if (description) {
      // A short flash on the tab says the selection changed while the panel is closed.
      this.info.classList.remove('flash')
      void this.info.offsetWidth
      this.info.classList.add('flash')
    }
    const pin = element('button', 'info-pin', this.info.classList.contains('pinned') ? 'Unpin' : 'Pin')
    pin.title = this.info.classList.contains('pinned') ? 'Let the panel close when the pointer leaves' : 'Keep this panel open'
    pin.addEventListener('click', () => this.togglePin())
    const head = element('div', 'info-head')
    head.append(element('div', 'info-kicker', 'CELL DETAILS'), pin)
    if (!description) {
      const placeholder = element('div', 'info-placeholder')
      placeholder.append(
        element('div', 'info-empty-title', 'Nothing selected'),
        element('p', '', 'Select a note, FX cell, table cell, or instrument setting to see what it does.'),
        element('p', 'info-empty-hint', 'Use FX in a track header to show step details, and INS to show instruments and tables.'),
        element('p', 'info-empty-hint', 'On an instrument panel, choose INST › or press I to see its settings.'),
      )
      body.append(head, placeholder)
      return
    }
    const path = element('div', 'info-path')
    description.path.forEach((crumb, i) => {
      if (i) path.append(element('span', 'sep', '›'))
      path.append(element('span', 'crumb', crumb))
    })
    body.append(head, path, element('div', 'info-title', description.title))
    if (description.parts.length) {
      const list = element('dl', 'info-list info-parts')
      for (const part of description.parts) list.append(element('dt', '', PART_LABELS[part.kind]), element('dd', `part-${part.kind}`, part.text))
      body.append(list)
    }
    if (description.facts.length) {
      const facts = element('dl', 'info-list info-facts')
      for (const [label, value] of description.facts) facts.append(element('dt', '', label), element('dd', '', value))
      body.append(facts)
    }
    const show    = element('button', 'tool primary show', 'Show on M8  ↵')
    show.disabled = !canShow
    show.title    = canShow ? 'Open this cell on the connected M8 (Enter)' : 'Connect an M8 to open this cell on the device'
    show.addEventListener('click', () => this.onAction('show'))
    body.append(show)
  }
}
