# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).
Release tags carry a `v` prefix (e.g. `v0.1.0`); the release workflow turns
an annotated tag into a GitHub release using the matching section below as
release notes.

## [Unreleased]

### Changed

- **The integration is now called Silly Walks**, with a new icon. The domain is
  `silly_walks`, the repository `hass-silly-walks`. Nothing was released under
  the old name, Presence Paths, so there is no migration: a floor that was set
  up from the repository has to be added again.

### Added

- Add, change and remove Shelly Presence Gen4 sensors on a floor's page:
  the host is checked first and every problem is explained next to it, then
  the sensor's position, viewing direction, correction and ignore boxes.
  The same sensor cannot be on two floors.
- Change a floor: its box, a door contact, the people who live here and a
  switch for people without a phone, such as guests or children. Every part
  is optional and can be emptied again. A floor cannot be added under the
  name of another floor, also after that one was renamed.
- Diagnostics are safe to attach to a public issue: they leave out names,
  entity ids, hosts, device ids and every coordinate. Places and sensors are
  called `place 1`, `sensor 1`, and so on; entities show only their domain,
  boxes only their size. Per sensor they tell the firmware, how many
  position events could and could not be read, and since when it is
  connected.
- Add, change and remove places on a floor's page: a box, how many people
  fit, the sensors that cover it, witnesses such as steam or a PC in use, and
  the emergency exit time. A place is a bed, desk, shower or other, and the
  kind fills in sensible defaults, which you can change; how long someone
  must stay and the release delay are under *Advanced*. Values you keep
  follow the kind when a later version improves its defaults, values you
  changed stay; changing the kind leaves the values in the form as they are.
  A new place is unknown for up to 10 minutes, then empty if nobody was
  seen. A place outside the floor's box asks before it is saved, and so does
  a floor box that leaves places out.
- A place whose sensors were all removed stays unknown instead of empty, and
  a repair names it. A sensor or place whose settings cannot be used is left
  out and named in a repair too.
- A floor follows its sensors live and decides once per second which places
  are occupied, using who is home, the witnesses and the door contact. A
  sensor that is offline does not block the start; its places turn unknown
  after a minute. After a start or reload, a place or floor is never
  reported empty before all of its sensors have answered. A sensor whose
  positions cannot be read for a minute, for example after a firmware
  update, counts as offline and is logged once with its firmware version.
  A door contact that is unavailable for up to 10 minutes, as after a
  restart, keeps its last state.
- Occupied places stay occupied across a restart or reload, for up to 12
  hours. The saved state holds counts and times, never a position, and is
  deleted with the floor.

- Every place is a device with *Occupied*, *People* and *Reason* entities,
  the floor has *Occupied* and *People*, and every sensor a *Connected*
  entity. What the engine cannot know is *unknown*, not *off*. *Occupied*
  carries the reason and when someone was last seen, never a position. Places
  and sensors you add show up without a restart, a renamed one keeps its
  entity and history, and a removed one takes its entities with it.
- The number of people on a floor is steady while they walk around; it no
  longer jumps with every path that starts or ends.
- The form of a place says correctly what a witness does: it keeps the place
  occupied, and turning off does not empty it.
- Record a scene to find out later why a place was wrong: the actions
  *Start recording* (1 minute to 24 hours, 1 hour by default) and *Stop
  recording*, for administrators only. A floor's *Recording* sensor shows
  whether one runs and when it ends; a restart ends it, and at 200 MB it
  stops with a repair. `scripts/replay.py` replays a recording and, with
  `--compare`, shows where the engine now decides differently. A recording
  shows how people live: never attach it to a public issue.

### Fixed

- Someone who stays right next to a place, for example on a toilet beside a
  mirror, no longer counts as being in it after crossing its box twice.

### Under the hood

- A client that keeps live tracking running on a Shelly Presence Gen4 and
  hands over every position.
- Stopping a sensor's connection always ends, also when the stop arrives
  while a lost connection is being cleaned up; before, it could reconnect
  forever and hold up Home Assistant's shutdown.
- The engine decides for the whole floor in one step: sensor positions to
  paths, places and the floor with its door contact; recorded steps replay
  exactly.
- The coordinator only wakes listeners when a published value changes;
  `last_seen` alone never does.
- `model.py` turns a floor's entry and its subentries into the engine's
  configuration; ids are subentry ids, so renaming keeps them.

## [v0.0.1] — 2026-12-30

### Added

- Repository scaffold from `repo-standard`: conventions (`AGENTS.md`), ADR
  process, CI, release workflow and opt-in agent automation.
- An empty integration that can be added once per floor.

[Unreleased]: https://github.com/chriguschneider/hass-silly-walks/compare/v0.0.1...HEAD
[v0.0.1]: https://github.com/chriguschneider/hass-silly-walks/releases/tag/v0.0.1
