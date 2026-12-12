# Development

How to check the explorer and how the code is laid out. Run it is in the
[README](../README.md#run-it).

To try unpublished SDK changes from yam8d, set the dependency to `file:../yam8d/packages/m8-sdk`,
run `bun run build:sdk` in yam8d, then `bun install` here.

## Tests, lint and format

`bun run test` runs the explorer against a fake M8 (`tests/fakeM8.ts`) and tests the semantics,
transpose and scales (`harmony`), the layout, playback, the MIDI sync check, the other-song
check, the debug log and the layer rules (`layers.test.ts`); `bun run typecheck` (`tsc -b`:
`tsconfig.app.json` for `src/`, `tsconfig.test.json` for the tests and scripts) and
`bun run build` check the rest. `bun run lint`
runs Biome; `bun run format` runs Biome (lint fixes, imports), then `scripts/alignObjects.ts`.
Do not format the code with another formatter: the object layout (one property per line, colons
aligned on the longest key, no trailing comma) is applied by that script, and Biome's own
formatter is off because it would undo it.

## Code layout

Layers, each importing only from the ones above it: `src/model/` (plain data and pure
functions: the song, timeline, song context, columns, screens, selection, harmony, grooves,
palette, debug log, and the live types the views draw) → `src/m8/` (the device: `port.ts`,
`driver.ts`, `screen/`, `tasks/`, `playback.ts`, `semantics.ts`, `midiControl.ts`) → `src/app/`
(`ExplorerApp` and its helpers) → `src/main.ts`. The 3D view `src/scene/` (three.js: `layout.ts`,
`world.ts`, `track/`, `input/`, `markers/`, `camera/`) and the HUD `src/ui/` (DOM: `hud.ts`, song
and debug files) import from `src/model/` only, never from each other or from `src/m8/`; `src/app/`
wires them. `tests/layers.test.ts` checks these rules, and that three.js stays in `src/scene/` and
the device SDK out of `src/scene/` and `src/ui/`.

The app builds a `SongContext` (`src/model/songContext.ts`: the model, its timeline, the
instrument each step plays, the track scales) for every version of the song model, and hands
the same one to the 3D view, the playback tracker, the device cursor and the cell descriptions.
An edit made on the M8 changes the model in place; the app builds a new context when the edit
reaches the whole scene (at once for an edit that moves things, else once the screen is quiet).

Cell Details copy is an explorer presentation layer. `m8/semantics.ts` gets the SDK's technical
`describeContextParts()` reading, and `m8/selectionCopy.ts` adapts it for the panel without changing
the SDK package or its technical API. Keep device commands, values and behavioral meanings intact
when improving the panel's wording.

Each large part is a small front that hands its work to parts with one job each:

- `app/app.ts` (`ExplorerApp`) only wires: the song shown (`shownSong.ts`), the connection
  (`deviceLink.ts`), what the M8 shows now: cursor, edits, another song (`liveSync.ts`), the tasks
  run on the M8 (`deviceTasks.ts`), the view options (`viewToggles.ts`); `deviceSession.ts` is the
  device state they share (client, port, the task running, another song loaded).
- `scene/world.ts` (`World`) builds the track views and runs the frame loop. The camera's
  framings and navigations are `camera/navigator.ts`, moves by hand `camera/handCamera.ts`, where
  headers stick and how far the view goes `camera/stickyHeaders.ts`, measures of the camera
  `camera/viewProbe.ts`, what the view centres on `camera/viewFocus.ts`; the folds
  `track/wallFolds.ts`, where tracks stand `track/placement.ts`, panel faces
  `track/panelFaces.ts`; the marks `markers/highlights.ts` and `markers/playbackMarks.ts`; the
  arrow keys `input/selectionMoves.ts`; the draw order of the tracks (far to near, each whole) and
  the rows seen on every track `track/drawOrder.ts`. `scene/content.ts` is what they read: the layout, the
  track views, the wall angle.
- `scene/fold.ts` (`SongFold`, `layout.fold`) folds the song like an accordion (the M8's selection
  mode, or key G): each phrase is a head row and a 15-row body drawn flat in fold segments
  (`track/foldedParts.ts`) that the fold's matrices move; `layout.rowY` is where a row is now,
  `flatRowY` where it is drawn. `scene/songFolding.ts` drives it for the world (goal, frame steps with the view kept on the place followed, text extents); a row folded away is shown on its line (`layout.shownRowY`, used by the playheads, the panel stacks and the links), and the line a playhead is on scrolls its rows under it (`track/foldTicker.ts`); `app/liveSync.ts` (`foldForSelection`) says what folds.
- Song rows past the end of the song (a new song, the cursor below the last row) are drawn by
  `markers/emptySongRows.ts`.
- `scene/track/trackView.ts` draws a track's column, wall and header; its panel cards are
  `track/panelCards.ts`.
- `scene/layout.ts` (`SongLayout`) places the song (bands, rows, panels, links); which panels a
  wall shows for the rows in view, and where they stick, is `scene/panelStacks.ts`; the sizes are
  `scene/dimensions.ts` (re-exported by `layout.ts`).
- `m8/playback.ts` (`PlaybackTracker`) measures on the device where each track plays (screen
  markers, MIDI clock and transport); how tracks move through the song in clock ticks (grooves,
  chain ends, HOPs, phrase loops) is `model/music/songWalk.ts`.
- The screensaver (see the [guide](guide.md#screensaver)) is split in three. `model/director/` is
  pure and seeded: `beatClock.ts` (beats from the tempo, kept on the music's bar), `activity.ts` (the notes and
  FX commands of each phrase, which steps it hits, what each track plays next and where it comes back
  from a rest), `pulse.ts` (the song's pulse from those hits, and
  the `Pump` that turns accents into kicks), `tint.ts` (the background's hue and flash), `shots.ts` (`planShot`: the next shot, with the rules of its grammar), `moves.ts` (a shot's course: which of yaw, pitch, roll, zoom, pan and sink move, each one's beat-aligned start and end, a waypoint on a bar line; `poseAt`),
  `director.ts` (`Director`: frame by frame, when to cut, how far through the shot it is, the kick
  and the hue), all under `tests/director.test.ts`, `tests/moves.test.ts` and `tests/pulse.test.ts` (with `tests/drops.test.ts` for where the notes are), which simulate 60 fps
  frames to check the cuts land on bar lines and the kicks on the accents.
  `scene/camera/shotPlayer.ts` plays a shot on the camera (cuts to its framing, moves the angles,
  turning around the track as a turn by hand does) through `World.startShow` / `beginShot` /
  `frameShot(progress, pump, hue)` / `endShow` (the colours turn by a CSS `hue-rotate` filter on the
  canvas and a tinted background and fog, so nothing is rebuilt per frame; a shot may turn an
  instrument panel over through `PanelFaces.setShown`); while a show runs `World.follow` and `World.select` leave the camera and
  the walls alone. `app/screensaver.ts` is the glue: fullscreen, wake lock, idle start, the input
  that ends it, and the `shot` events in the debug log.

## Debug log

A double click on the **?** button saves the log described in [Debug log](debug-log.md).
