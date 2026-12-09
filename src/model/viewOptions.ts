// View options that the 3D view, the HUD and the saved preferences share: plain values.

/** How far each track's wall may be turned from the front, in degrees (the Options panel's slider). */
export const WALL_DEGREES_RANGE      = {
  min: 20,
  max: 80
} as const
/** How far the wall is turned by default, in degrees. */
export const DEFAULT_WALL_DEGREES    = 40
/** Idle times (minutes) the screensaver may start after; 0 is never. */
export const IDLE_CHOICES            = [0, 1, 2, 5, 10, 30] as const
/** How hard the screensaver's accents kick, in percent (the Options panel's slider): 0 is no kick, 100 the usual one. */
export const PULSE_INTENSITY_RANGE   = {
  min : 0,
  max : 200,
  step: 10
} as const
export const DEFAULT_PULSE_INTENSITY = 100
/** How far past square to an open wall the Side view goes, in degrees. Further, the next unfolded track hides too much of it. */
export const SIDE_PAST_WALL          = 18
