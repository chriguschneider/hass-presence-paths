# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).
Release tags carry a `v` prefix (e.g. `v0.1.0`); the release workflow turns
an annotated tag into a GitHub release using the matching section below as
release notes.

## [Unreleased]

## [v0.1.0-beta.2] — 2027-01-01

![The Silly Walks card of an invented flat, twice: live with occupied rooms, and the coverage view with the share of each room seen so far.](https://raw.githubusercontent.com/chriguschneider/hass-silly-walks/master/docs/images/release-rooms.png)

**Every room now says whether somebody is in it.** Draw your rooms, and an automation can follow the kitchen instead of the whole floor. Rooms are new and have not run long in a real home yet.

This beta is for testers with a Shelly Presence Gen4: choose *Include pre-releases* in the ⋮ menu of Silly Walks, then update.

**What you need to do:** restart Home Assistant and reload open pages; if an automation must not act while a sensor is missing, add the condition `sensors_missing` = 0.

### Details

#### Added

- **Rooms.** The plan now goes floor, rooms, sensors, places. A room is one or more boxes with *Occupied* and *People*. A sensor counts people only in the rooms it sees, or up to 0.5 m beside them; a sensor without rooms sees everything, as before. The floor's door contact never holds a room; requires restart.
- **A card that shows the floor live:** rooms, places, sensors and a dot for every person seen, for the whole floor or one room, in English and German. Add it to a dashboard and choose the floor; requires restart.
- **Heat map and coverage,** off until you switch them on under the floor's *Reconfigure*. They show where people stayed and walked, and how much of each room every sensor has seen so far. Only sums are kept, on your Home Assistant: no times, paths or names. A hint tells you when a sensor was moved, and *Delete heat map* starts again; requires restart.
- **`sensors_missing`,** an attribute of every *Occupied*: how many of its sensors are offline or not connected yet; requires restart.
- **A new guide** that goes from drawing the rooms to checking them on the card; frontend only (browser reload).

#### Changed

- **Places take their sensors from their room.** Without rooms, existing places keep their stored list of sensors and work as before, but no form can change that list any more: draw the room and choose it in the sensors. A new place needs its room first. Names, ids and history stay; requires restart.
- **When a sensor fails, the others go on.** A place or the floor is *unknown* only when none of its sensors is available, and a sensor that hardly sees a place does not count for it. After a start, places wait up to 90 s for a sensor that does not connect; requires restart.
- **Clearer forms and buttons,** a button *Add floor*, and a new icon; requires restart.

#### Fixed

- **A new place no longer makes its room and floor unknown.** Only the place itself is unknown until its sensors have seen that nobody stays in it; requires restart.
- **A moved place starts afresh** instead of keeping the count of its old spot. A small correction of its box keeps its state; requires restart.
- **A floor whose setup fails** no longer keeps its sensors connected; requires restart.

#### Under the hood

- Thanks to Sinchu-xD for a fix in how a room reports why it became empty (#108).
- A recording of a floor with rooms has format 2; a floor without rooms still writes format 1.

**Going back to v0.1.0-beta.1:** make a backup before the update. After going back, places added since have no sensors of their own, and the first beta leaves them out with a repair. The rooms a sensor sees are ignored, so every sensor counts everywhere again. The file of the heat map stays in `.storage` and is not used. Places that existed before keep working.

## [v0.1.0-beta.1] — 2026-12-31

![A desk in Home Assistant's history: the sensor loses the person twice, but Occupied stays on until someone is seen leaving.](https://raw.githubusercontent.com/chriguschneider/hass-silly-walks/master/docs/images/desk-history.png)

**The light stays on when you sit still.** Silly Walks follows people across
your Shelly Presence Gen4 sensors. Whoever sat down at the desk or went to
bed is still there until someone is seen leaving, even when the sensor loses
them.

This first beta is for people with such a sensor who like to test. In the
Marketplace choose *Include pre-releases* in the ⋮ menu of Silly Walks, then
install it.

**What you need to do:** restart Home Assistant, add *Silly Walks* and follow
the [setup guide](https://github.com/chriguschneider/hass-silly-walks/blob/master/docs/setup.md).

### Details

#### Added

- **Places that stay occupied until someone leaves.** A bed, desk, shower or
  other place is a box on your plan. It stays occupied while people lie or
  sit still unseen, until someone is seen leaving it or its emergency exit
  time has passed. With the people who live on the floor set, it also
  empties when nobody is home or when everybody at home is seen elsewhere.
- **Places count people**, up to how many fit: one person getting out of a
  bed for two leaves it occupied for the other.
- **Several Shelly Presence Gen4 per floor**, read live over the local
  network. A person seen by two sensors counts once, and the floor's number
  of people stays steady while they walk around.
- **Entities:** every place is a device with *Occupied*, *People* and
  *Reason*, the floor has *Occupied* and *People*, every sensor *Connected*.
  *Occupied* carries the reason and when someone was last seen, never a
  position.
- **Unknown, never wrongly empty:** a place is *unknown* while one of its
  sensors is offline, after a start or reload until its sensors have
  answered, and while a sensor sends positions that cannot be read. A new
  place is unknown for up to 10 minutes, until its sensors have seen it
  empty.
- **Witnesses** such as a PC in use or steam in the shower keep a place
  occupied; they never make it occupied.
- **The floor** is occupied while a place is or someone is seen, then for
  5 minutes, or with a closed door contact for up to 12 hours.
- **Set up in the UI:** add a floor by its name; its box, door contact,
  people and a switch for guests without a phone are under *Reconfigure*.
  Add, change and remove sensors (position, viewing direction, correction,
  ignore boxes) and places on the floor's page. The sensor's host is checked
  and every problem explained.
- **Kinds with sensible defaults:** the kind of a place fills in how many fit,
  how long someone must stay, the release delay and the emergency exit time.
  Values you keep follow the kind when a later version improves it.
- **Survives a restart:** occupied places stay occupied across a restart or
  reload, for up to 12 hours. The saved state holds counts and times, never
  a position.
- **Repairs** name a place whose sensors were all removed, a sensor or place
  whose settings cannot be used, and a recording that hit its size limit.
- **Record a scene** for up to 24 hours and replay it with
  `scripts/replay.py` to find out why a place was wrong. A recording shows
  how people live: never attach it to a public issue.
- **Diagnostics** you can attach to a public issue: no names, entity ids,
  hosts or coordinates.
- **A setup guide** for drawing the plan, measuring a sensor and checking it
  with a test place. The forms are in English and German.

#### Under the hood

- A pure Python engine decides for the whole floor once per second;
  recorded steps replay exactly (ADR-0003).
- The coordinator only wakes listeners when a published value changes.

[Unreleased]: https://github.com/chriguschneider/hass-silly-walks/compare/v0.1.0-beta.2...HEAD
[v0.1.0-beta.2]: https://github.com/chriguschneider/hass-silly-walks/releases/tag/v0.1.0-beta.2
[v0.1.0-beta.1]: https://github.com/chriguschneider/hass-silly-walks/releases/tag/v0.1.0-beta.1
