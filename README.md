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
them. Silly Walks fixes that by following where people go: whoever sat down
at the desk is still there until somebody is seen walking away from it.

![A desk in Home Assistant's history: the sensor loses the person twice, but Occupied stays on until someone is seen leaving.](https://raw.githubusercontent.com/chriguschneider/hass-silly-walks/master/docs/images/desk-history.png)

- **Several sensors, one picture.** Sensors that see the same person are
  merged, so nobody is counted twice.
- **Places instead of zones.** Bed, desk, shower: each stays occupied until
  someone leaves it, even in a sensor's blind angle.
- **Witnesses.** A PC in use, steam in the shower or a seat sensor can confirm
  that someone is still there.
- **Never stuck.** If an exit was missed, a place frees itself after a time you
  set.
- **Honest.** If no sensor of a place is available, it is *unknown*, not empty.
- **Private.** Everything runs on your Home Assistant. No cloud.

"Until someone is seen leaving" has two more ways out, if you name the people
who live on the floor: a place also empties when nobody is home, or when
everybody who is home is seen somewhere else. Their phones say who is home, so
guests or children without a phone are invisible to that count: switch on the
floor's guest switch while they are here.

> **Status: beta, for people who like to test.** Settings and names can still
> change. Tell us what works and what does not in the [issues](https://github.com/chriguschneider/hass-silly-walks/issues).
> How it works and why is written down in [`docs/adr/`](docs/adr/) and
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
2. There is only a beta so far: first choose *Include pre-releases* in the ⋮
   menu of Silly Walks, or the installation fails. In HACS pick the version
   when you download.
3. Install **Silly Walks** and restart Home Assistant.
4. Settings → Devices & services → **Add integration** → *Silly Walks*.

### Manual

Copy `custom_components/silly_walks/` into your Home Assistant
`config/custom_components/` folder and restart.

## Configuration

Read the [setup guide](docs/setup.md) first: it shows how to draw the plan,
draw the rooms, measure where a sensor looks and check it with a test place.
Each floor is one entry, set up in the UI in metres on a plan of your own:
pick a corner as zero, x to the right and y upwards.

1. **Floor.** Adding it asks only for its name. Under *Reconfigure* you can
   add a box around it, a *Door contact*, the *People who live here* (`person`
   entities) and the guest switch, an `input_boolean` or `binary_sensor`.
2. **Rooms.** *Add room*: a name and boxes. Rooms touch each other without
   gaps; corridors need one too.
3. **Sensors.** *Add sensor*: the host, where it hangs and looks, and the
   *Rooms it sees*. It counts nobody elsewhere. *Ignore boxes* are for
   reflections and ghosts in the middle of a room.
4. **Places.** *Add place*: the kind (bed, desk, shower or other), then a box
   in a room, how many people fit and the *Emergency exit time*. The kind
   fills in sensible times. The sensors that see the room cover the place.

*Witnesses* keep a place occupied while they are on, for example a PC in use or
steam in the shower. They never make it occupied, and they do not hold it when
nobody is home.

## Entities

| Entity | On | What it says |
|---|---|---|
| Occupied (`occupancy`) | each place, room, the floor | `on`, `off`, or `unknown` when the engine cannot know (for example no sensor is available). Attributes: `reason`, `last_seen`, `sensors_missing`. |
| People | each place, room, the floor | How many people are there; `unknown` as above. |
| Reason (`enum`, diagnostic) | each place | Why the place is in its state: `seen`, `held`, `witness`, `path_out`, `elsewhere`, `nobody_home`, `emergency_exit`, `unknown`. |
| Connected (`connectivity`, diagnostic) | each sensor | Whether the connection to the sensor is up. |
| Recording (`enum`, diagnostic) | the floor | `on` while a recording runs, else `off`. Attribute: `ends`. |

Floor, rooms, sensors and places are devices, in that order. Positions are never an
attribute. `last_seen` is only written together with another change, so it
is not a live clock.

The floor is occupied while a place is, or while someone is seen. After the
last steady sighting it stays occupied for 5 minutes; with a closed door it
stays occupied until the door opens, for up to 12 hours, or until the phones
say nobody is home and nobody was seen for 10 minutes. Its *Occupied* entity carries the `reason`:
`seen`, `place`, `door`, `recent`, `timeout`, `nobody_home`,
`emergency_exit` or `unknown`. A room is not held by the floor's door. The
people of the rooms do not add up to the floor's number: someone on the way
is held in one room and seen in the next, so the floor has its own *People*.

Entity ids follow the language of Home Assistant. Example, with the English
ids: switch the study light off once the desk is empty.

```yaml
automation:
  - alias: Study light off
    triggers:
      - trigger: state
        entity_id: binary_sensor.desk_occupied
        to: "off"
    conditions:
      - condition: state
        entity_id: binary_sensor.desk_occupied
        attribute: sensors_missing
        state: 0
    actions:
      - action: light.turn_off
        target:
          entity_id: light.study
```

`unknown` does not match `to: "off"`. It is unknown when no sensor is
available, and nothing is empty right after a start. When one of several
sensors fails, the others go on, so "off" can then be wrong: the condition
`sensors_missing` = 0 keeps the light on meanwhile.

## The card

The Silly Walks card shows a floor live: its rooms, places, sensors and the
people seen. It comes with the integration; on a dashboard, add a card, pick
**Silly Walks** and choose the floor. Its
[heat map](docs/setup.md#5-see-it-on-the-map) shows where people stay and walk.

![The card: a plan of an invented flat, a dot for each person, an occupied room in light green.](https://raw.githubusercontent.com/chriguschneider/hass-silly-walks/master/docs/images/card-live.png)

## Recording a scene

When a place was wrong, a recording shows what the engine got and lets you
replay it. It is off by default.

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

Built by Chrigu Schneider & Claude, a human and an LLM working together. The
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
