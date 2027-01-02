<p align="center">
  <img src="https://raw.githubusercontent.com/chriguschneider/hass-silly-walks/master/docs/images/icon.svg" alt="Silly Walks icon: a man in a bowler hat with a briefcase lifts one knee high, seen by a sensor" width="120" />
</p>

<h1 align="center">Silly Walks</h1>

<p align="center"><strong>Room presence for Home Assistant.</strong><br/>Follows people across several mmWave sensors and keeps a place occupied until someone is seen leaving it.</p>

<p align="center">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-yellow.svg" /></a>
  <a href="https://hacs.xyz/"><img alt="HACS Custom" src="https://img.shields.io/badge/HACS-Custom-orange.svg" /></a>
  <a href="https://github.com/chriguschneider/hass-silly-walks/releases"><img alt="Downloads" src="https://img.shields.io/github/downloads/chriguschneider/hass-silly-walks/total" /></a>
  <a href="https://github.com/chriguschneider/hass-silly-walks/actions/workflows/ci.yml"><img alt="CI status" src="https://img.shields.io/github/actions/workflow/status/chriguschneider/hass-silly-walks/ci.yml?branch=master&label=CI" /></a>
  <a href="https://github.com/chriguschneider/hass-silly-walks/releases"><img alt="Latest release" src="https://img.shields.io/github/v/release/chriguschneider/hass-silly-walks?include_prereleases" /></a>
  <a href="https://github.com/chriguschneider/hass-silly-walks/commits/master"><img alt="Last commit" src="https://img.shields.io/github/last-commit/chriguschneider/hass-silly-walks" /></a>
  <a href="https://buymeacoffee.com/chriguschneider"><img alt="Buy Me a Coffee" src="https://img.shields.io/badge/Buy%20Me%20a%20Coffee-support-FFDD00.svg" /></a>
  <a href="#ai-assisted-development"><img alt="AI Assisted" src="https://img.shields.io/badge/AI-assisted-2196F3.svg" /></a>
</p>

<p align="center">
  <a href="https://my.home-assistant.io/redirect/hacs_repository/?owner=chriguschneider&repository=hass-silly-walks&category=integration"><img src="https://my.home-assistant.io/badges/hacs_repository.svg" alt="Open in the Home Assistant Marketplace or HACS" /></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/chriguschneider/hass-silly-walks/issues">Issues</a>
  &nbsp;·&nbsp;
  <a href="CHANGELOG.md">Changelog</a>
</p>

## What it does

Presence sensors lose people who sit or lie still, and the light goes out on
them. Silly Walks follows where people go: whoever sat down at the desk is
there until somebody is seen walking away.

![A desk in Home Assistant's history: the sensor loses the person twice, but Occupied stays on until someone is seen leaving.](https://raw.githubusercontent.com/chriguschneider/hass-silly-walks/master/docs/images/desk-history.png)

- **Several sensors, one picture.** Sightings of the same person are merged,
  so nobody is counted twice.
- **Places instead of zones.** Bed, desk, shower: each stays occupied until
  someone leaves it, even in a sensor's blind angle.
- **Witnesses.** A PC in use, steam in the shower or a seat sensor can confirm
  that someone is still there.
- **Never stuck.** If an exit was missed, a place frees itself after a time you
  set.
- **Honest.** If no sensor of a place is available, it is *unknown*, not empty.
- **Every room.** Rooms without a presence sensor work from signals.
- **Private.** Everything runs on your Home Assistant. No cloud.

With the people who live on the floor named, a place also empties when nobody
is home, or everybody at home is seen elsewhere. Guests or children without a
phone: switch on the guest switch.

Sleep is recognised too: from a switch or schedule you already have, or from
a bed and signs such as a charging phone. A switch *Asleep* per person and a
moon in the person's room show it. How to set it up, run it beside what you
have and switch over and back: [`docs/setup.md`](docs/setup.md#15-sleep); the
rules: [`docs/sleep.md`](docs/sleep.md).

> **Status: beta, for testers.** Settings and names can still
> change. Tell us what works or not in the [issues](https://github.com/chriguschneider/hass-silly-walks/issues).
> How it works and why: [`docs/adr/`](docs/adr/) and
> [`docs/engine.md`](docs/engine.md).

### Supported sensors

| Sensor | Supported |
|---|---|
| Shelly Presence Gen4 on Wi-Fi | yes |
| Other radars that report x/y per person (for example LD2450 with ESPHome) | maybe later |
| Motion sensors, distance-only radars, sensors that only report zones | no, they do not say where someone is |

The Shelly must have authentication switched off; it is only read, never
configured. Tested with firmware 2.2.2. Needs Home Assistant 2026.10.0 or newer.

## Installation

### Marketplace (HACS before Home Assistant 2026.11)

1. Use the button above, or in Settings → Marketplace → ⋮ → *Custom
   repositories* add `https://github.com/chriguschneider/hass-silly-walks` as
   type *Integration*.
2. Only a beta exists so far: first choose *Include pre-releases* in the ⋮
   menu of Silly Walks, or the installation fails. In HACS pick the version
   when you download.
3. Install **Silly Walks** and restart Home Assistant.
4. Settings → Devices & services → **Add integration** → *Silly Walks*.

### Manual

Copy `custom_components/silly_walks/` into your Home Assistant
`config/custom_components/` folder and restart.

## Configuration

Read the [setup guide](docs/setup.md) first: draw the plan, measure where a
sensor looks, check it with a test place.
Each floor is one entry, set up in metres: a corner is zero, x goes right, y up.

1. **Floor.** Adding it asks only for its name. *Reconfigure* adds a box
   around it, a *Door contact*, the *People who live here* (`person`
   entities) and the guest switch, an `input_boolean` or `binary_sensor`.
2. **Rooms.** *Add room*: a name and boxes. Rooms touch each other without
   gaps; corridors need one too.
3. **Sensors.** *Add sensor*: the host, where it hangs and looks, and the
   *Rooms it sees*. It counts nobody elsewhere. *Ignore boxes* are for
   reflections and ghosts in the middle of a room.
4. **Places.** *Add place*: the kind (bed, desk, shower or other), then a box
   in a room, how many people fit and the *Emergency exit time*. The kind
   fills in sensible times. The sensors that see the room cover the place.

*Witnesses*, for example a PC in use or steam in the shower, keep a place
occupied while on. They never make it occupied, and do not hold it when nobody
is home.

## Entities

| Entity | On | What it says |
|---|---|---|
| Occupied (`occupancy`) | each place, room, the floor | `on`, `off`, or `unknown` when the engine cannot know (for example no sensor is available). Attributes: `reason`, `last_seen`, `sensors_missing`. |
| People | each place, room, the floor | How many people are there; `unknown` as above. |
| Reason (`enum`, diagnostic) | each place | Why the place is in its state: `seen`, `held`, `witness`, `path_out`, `elsewhere`, `nobody_home`, `emergency_exit`, `unknown`. |
| Connected (`connectivity`, diagnostic) | each sensor | Whether the connection to the sensor is up. |
| Recording (`enum`, diagnostic) | the floor | `on` while a recording runs, else `off`. Attribute: `ends`. |
| Delete heat map (button) | the floor, while the heat map is on | Empties the heat map. |

Floor, rooms, sensors and places are devices, in that order. Positions are never an
attribute. `last_seen` is written only with another change: not a live
clock.

The floor is occupied while a place is, or while someone is seen. After the
last steady sighting it stays occupied for 5 minutes; with a closed door until
the door opens, for up to 12 hours, or until the phones
say nobody is home and nobody was seen for 10 minutes. Its *Occupied* entity carries the `reason`:
`seen`, `place`, `door`, `recent`, `timeout`, `nobody_home`,
`emergency_exit` or `unknown`. A room is not held by the floor's door. The
people of the rooms do not add up to the floor's number: someone on the way
is held in one room and seen in the next, so the floor has its own *People*.

Entity ids follow Home Assistant's language. Example with English ids: the
study light goes off once the desk is empty.

```yaml
automation:
  - alias: Study light off
    triggers:
      - trigger: state
        entity_id: binary_sensor.desk_occupied
        to: "off"
      - trigger: state
        entity_id: binary_sensor.desk_occupied
        attribute: sensors_missing
        to: 0
    conditions:
      - condition: state
        entity_id: binary_sensor.desk_occupied
        state: "off"
      - condition: state
        entity_id: binary_sensor.desk_occupied
        attribute: sensors_missing
        state: 0
    actions:
      - action: light.turn_off
        target:
          entity_id: light.study
```

`unknown` does not match `to: "off"`: no sensor is available, or Silly Walks
just started. When one of several sensors fails, the others go on and "off" can
be wrong, so `sensors_missing` must be 0; the second trigger acts once the
sensor is back, else the light stays on. A lost connection counts as missing
only after 60 s: in that minute "off" can be wrong although `sensors_missing`
is 0.

## The page and the card

**Silly Walks** in the sidebar shows all floors, what needs you and each
plan; admins see it first, and [can change that](docs/setup.md#11-the-page).
Every area is a room there; admins choose its
[signals](docs/setup.md#12-rooms-without-a-presence-sensor).
The card shows a floor live: add a card, pick **Silly Walks**.
Its [heat map](docs/setup.md#5-see-it-on-the-map) shows where people stay and walk.
[Pictures](docs/setup.md#13-a-picture-behind-the-plan) can lie behind it.

Optional: [people and the home](docs/setup.md#14-people-and-the-home).

![The card: a plan of an invented flat, a dot for each person, an occupied room in light blue.](https://raw.githubusercontent.com/chriguschneider/hass-silly-walks/master/docs/images/card-live.png)

## Recording a scene

When a place was wrong, a recording keeps what the engine got, to replay
it. Off by default.

> **A recording shows how people live**, second by second. Keep it private and
> **do not attach it to a public issue.** Describe what went wrong instead, or
> quote what `scripts/replay.py` prints.

- Start: Developer tools → Actions → *Silly Walks: Start recording*, with the
  floor and a duration from 1 minute to 24 hours. Stop it with *Silly Walks:
  Stop recording*; the end time, a restart and a reload also end it. At
  200 MB it stops and a repair says so.
- Files: `<config>/silly_walks/recordings/`, one JSON line per second, never
  deleted for you.

Replay one on any computer with Python and a copy of this repository:

```
python3 scripts/replay.py <file>            # every change of a place
python3 scripts/replay.py <file> --compare  # only where it differs
```

The [setup guide](docs/setup.md#10-when-a-place-was-wrong) explains how to read
its output.

## AI-assisted development

Built by Chrigu Schneider & Claude, a human and an LLM. The
architecture calls and the trade-offs are human; a good share of the typing,
refactors and tests is [Claude Code](https://claude.com/claude-code), locally
and as unattended agents on GitHub (see
[`docs/agent-automation.md`](docs/agent-automation.md)). AI-assisted commits
carry a `Co-Authored-By:` trailer, so the history stays honest.

If this is useful to you, [a coffee](https://buymeacoffee.com/chriguschneider) is a nice way to say thanks. (Claude doesn't drink coffee. More for me.)

## Contributing

Issues and PRs are welcome. Conventions for humans and AI assistants are in
[`AGENTS.md`](AGENTS.md), decisions in [`docs/adr/`](docs/adr/). The repo
layout and automation come from [repo-standard](https://github.com/chriguschneider/repo-standard).

## Licence

[MIT](LICENSE)
