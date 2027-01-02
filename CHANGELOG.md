# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).
Release tags carry a `v` prefix (e.g. `v0.1.0`); the release workflow turns
an annotated tag into a GitHub release using the matching section below as
release notes.

## [Unreleased]

## [v0.2.0-beta.1] — 2027-01-02

![The Silly Walks page with an invented home: the house and three people, one of them asleep, and every room marked occupied or empty.](https://raw.githubusercontent.com/chriguschneider/hass-silly-walks/master/docs/images/page-today.png)

**Silly Walks has its own page in the sidebar.** See who is home, asleep or away, and which room is in use, even rooms with only a motion detector. Tap *We are leaving* on your way out.

For testers: choose *Include pre-releases* in the ⋮ menu of Silly Walks, then update (in HACS, pick the version).

**What you need to do:** restart Home Assistant. Every user now sees the page; switch off under *Setup* who should not. Nothing in this release switches anything in your home.

### Details

#### Added

- **A page in the sidebar** with *Today*, *Plan*, *People* and, for admins, *Setup*. It shows every floor and area of Home Assistant, what needs you, and a bar with the last 24 hours of the home, a person or a room (from the recorder); requires restart.
- **The home and its people,** once you add them: *at home*, *asleep*, *away* or *holidays*, and why. Somebody who left counts as away after 5 minutes. *We are leaving* (also a button entity for a wall button), visitors, and *That is wrong* with *Undo* set it by hand. New entities: a status for the home and each person, and switches for *Holidays*, *Visitors* and *Asleep*; requires restart.
- **Sleep,** set per person: not at all, from a switch or schedule you have, or from signs such as an occupied bed and a charging phone, with what speaks against it. A moon marks the room of somebody who sleeps. The setup guide shows how to run it beside what you have and switch over, and back; requires restart.
- **Rooms without a presence sensor** get *Occupied* from motion and presence detectors, buttons, doors, lights or a TV. One button takes over the detectors of all areas. A room without a detector is never reported empty; requires restart.
- **Setup on the page,** as an overview or *Step by step*: rooms, people, house, picture and who sees the page. Every user sees it at the start; switch off who should not, and Silly Walks gives them nothing, not even the card. Entities stay as readable as before. Floors with a plan, their sensors and places are still changed in Home Assistant's forms; requires restart.
- **Rooms on your plan.** Draw a room and choose it in your sensors: it says *Occupied* and *People*, and a sensor counts only in the rooms it sees; requires restart.
- **A live plan** on the page and as the *Silly Walks* card: rooms, places, sensors and a dot for every person seen, with your own picture of the floor behind it if you like; requires restart.
- **Heat map and coverage,** off until you switch them on under the floor's *Reconfigure*: where people stay and walk, and what your sensors see. Only sums are kept, on your Home Assistant: no times, paths or names; requires restart.
- **`sensors_missing`,** an attribute of *Occupied* of places, rooms and floors with sensors: how many of them are offline or not connected yet; requires restart.

#### Changed

- **Places take their sensors from their room.** Existing places keep working, but their list of sensors can no longer be edited: to change it, draw the room and choose it in the sensors. A new place needs its room first. Names, ids and history stay; requires restart.
- **When a sensor fails, the others go on.** A place or floor is *unknown* only when none of its sensors is available. If an automation must not act while a sensor is missing, add the condition `sensors_missing` = 0; requires restart.
- **Devices are marked as services,** so Home Assistant and integrations that watch devices no longer take rooms for real devices. Names and entities stay; requires restart.
- **Clearer forms and buttons,** and a new icon; requires restart.

#### Fixed

- **Places:** walking past a bed while the sensor loses you for a moment no longer leaves it occupied; requires restart.
- **A new place** no longer makes its room and floor unknown, and is no longer empty before its sensors have connected; requires restart.
- **A moved place starts afresh** instead of keeping the count of its old spot. A small correction of its box keeps its state; requires restart.
- **A floor whose setup fails** no longer keeps its sensors connected, and the form of a damaged place opens again; requires restart.

#### Under the hood

- The page and the card are plain modules served under an address that changes with their content.
- Recordings of a floor with rooms have format 2; replay them with `scripts/replay.py` of this version.

**Going back to v0.1.0-beta.1:** make a backup before the update. The first beta takes every entry of Silly Walks for a floor, so remove the entries *Rooms* and *Household* before you go back; their entities go with them. Places added since then have no sensors of their own and are left out with a repair, and the rooms a sensor sees are ignored. The file of the heat map stays in `.storage` and is not used. Places that existed before keep working.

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

[Unreleased]: https://github.com/chriguschneider/hass-silly-walks/compare/v0.2.0-beta.1...HEAD
[v0.2.0-beta.1]: https://github.com/chriguschneider/hass-silly-walks/releases/tag/v0.2.0-beta.1
[v0.1.0-beta.1]: https://github.com/chriguschneider/hass-silly-walks/releases/tag/v0.1.0-beta.1
