<p align="center">
  <img src="https://raw.githubusercontent.com/chriguschneider/hass-presence-paths/master/docs/images/icon.svg" alt="Presence Paths icon: a path leading to an occupied place" width="120" />
</p>

<h1 align="center">Presence Paths</h1>

<p align="center"><strong>Follows people across several mmWave sensors and keeps a place occupied until someone is seen leaving it.</strong></p>

<p align="center">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-yellow.svg" /></a>
  <a href="https://hacs.xyz/"><img alt="HACS Custom" src="https://img.shields.io/badge/HACS-Custom-orange.svg" /></a>
  <a href="https://github.com/chriguschneider/hass-presence-paths/releases"><img alt="Downloads" src="https://img.shields.io/github/downloads/chriguschneider/hass-presence-paths/total" /></a>
  <a href="https://github.com/chriguschneider/hass-presence-paths/actions/workflows/ci.yml"><img alt="CI status" src="https://img.shields.io/github/actions/workflow/status/chriguschneider/hass-presence-paths/ci.yml?branch=master&label=CI" /></a>
  <a href="https://github.com/chriguschneider/hass-presence-paths/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/chriguschneider/hass-presence-paths" /></a>
  <a href="https://github.com/chriguschneider/hass-presence-paths/commits/master"><img alt="Last commit" src="https://img.shields.io/github/last-commit/chriguschneider/hass-presence-paths" /></a>
  <a href="https://buymeacoffee.com/chriguschneider"><img alt="Buy Me a Coffee" src="https://img.shields.io/badge/Buy%20Me%20a%20Coffee-support-FFDD00.svg" /></a>
  <a href="#ai-assisted-development"><img alt="AI Assisted" src="https://img.shields.io/badge/AI-assisted-2196F3.svg" /></a>
</p>

<p align="center">
  <a href="https://my.home-assistant.io/redirect/hacs_repository/?owner=chriguschneider&repository=hass-presence-paths&category=integration"><img src="https://my.home-assistant.io/badges/hacs_repository.svg" alt="Open in HACS" /></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/chriguschneider/hass-presence-paths/issues">Issues</a>
  &nbsp;·&nbsp;
  <a href="CHANGELOG.md">Changelog</a>
</p>

## What it does

Presence sensors lose people who sit or lie still, and the light goes out on
them. Presence Paths fixes that by following where people go: whoever sat down
at the desk is still there until somebody is seen walking away from it.

- **Several sensors, one picture.** Sensors that see the same person are
  merged, so nobody is counted twice.
- **Places instead of zones.** Bed, desk, shower: each stays occupied until
  someone leaves it, even in a sensor's blind angle.
- **Witnesses.** A PC in use, steam in the shower or a seat sensor can confirm
  that someone is still there.
- **Never stuck.** If an exit was missed, a place frees itself after a time you
  set.
- **Honest.** If a sensor is offline, its places are *unknown*, not empty.
- **Private.** Everything runs on your Home Assistant. No cloud.

> **Status: early development.** The repository holds the plan and an empty
> skeleton. The integration can be added but does nothing yet, and there is no
> release. How it will work is written down in [`docs/adr/`](docs/adr/).

### Supported sensors

| Sensor | Planned |
|---|---|
| Shelly Presence Gen4 on Wi-Fi | first version |
| Other radars that report x/y per person (for example LD2450 with ESPHome) | maybe later |
| Motion sensors, distance-only radars, sensors that only report zones | no, they do not say where someone is |

## Installation

### HACS (recommended)

1. Click **Open in HACS** above, or in HACS → ⋮ → *Custom repositories* add
   `https://github.com/chriguschneider/hass-presence-paths` as type *Integration*.
2. Download **Presence Paths** and restart Home Assistant.
3. Settings → Devices & services → **Add integration** → *Presence Paths*.

### Manual

Copy `custom_components/presence_paths/` into your Home Assistant
`config/custom_components/` folder and restart.

## Configuration

Each floor is one entry. You will add its sensors (where they hang and where
they look), its places and its exits in the UI. This section grows with the
features.

## Entities

| Entity | On | What it says |
|---|---|---|
| Occupied (`occupancy`) | each place, the floor | `on`, `off`, or `unknown` when the engine cannot know (for example a sensor is offline). Attributes: `reason`, `last_seen`. |
| People | each place, the floor | How many people are there; `unknown` as above. |
| Reason (`enum`, diagnostic) | each place | Why the place is in its state: `seen`, `held`, `witness`, `path_out`, `elsewhere`, `nobody_home`, `emergency_exit`, `unknown`. |
| Connected (`connectivity`, diagnostic) | each sensor | Whether the connection to the sensor is up. |
| Recording (`enum`, diagnostic) | the floor | `on` while a recording runs, else `off`. Attribute: `ends`. |

Every place and sensor is a device of its own. Positions are never an
attribute. `last_seen` is only written together with another change, so it
is not a live clock.

Example: switch the study light off once the desk is empty.

```yaml
automation:
  - alias: Study light off
    triggers:
      - trigger: state
        entity_id: binary_sensor.desk_occupied
        to: "off"
    actions:
      - action: light.turn_off
        target:
          entity_id: light.study
```

`unknown` does not match `to: "off"`, so a sensor that is offline never
switches a light off.

## Recording a scene

When a place was wrong, a recording shows what the engine got and lets you
replay it. It is off by default and never starts on its own.

> **A recording shows how people live:** when they sleep, work, shower and
> leave the house, second by second. Keep it private. **Do not attach it to
> a public issue.** Describe what went wrong instead, or quote what
> `scripts/replay.py` prints.

- Start: Developer tools → Actions → *Presence Paths: Start recording*,
  choose the floor and a duration from 1 minute to 24 hours (1 hour by
  default). Only an administrator may run it.
- Stop: *Presence Paths: Stop recording*. The end time, a restart and a
  reload of the floor also end it. At 200 MB it stops and a repair says so.
- The floor's *Recording* sensor shows whether one runs and when it ends.
- Files: `<config>/presence_paths/recordings/`, one JSON line per second.
  The first line holds the floor's configuration without hosts and names.
  They are never deleted for you.

Replay a recording through the engine on any computer with Python and a copy
of this repository; Home Assistant is not needed:

```
python3 scripts/replay.py <file>            # every change of a place
python3 scripts/replay.py <file> --compare  # only where it differs
```

The replay starts from the counts saved at the start of the recording, so its
first minute can differ from what was recorded.

## AI-assisted development

Built by Chrigu Schneider & Claude, a human and an LLM working together. The
architecture calls and the trade-offs are human; a good share of the
typing, refactors and tests is [Claude Code](https://claude.com/claude-code),
locally and as unattended agents on GitHub (see
[`docs/agent-automation.md`](docs/agent-automation.md)).

AI-assisted commits carry a `Co-Authored-By:` trailer, so the history stays
honest. The badge is there because being upfront about how software gets
made beats pretending otherwise.

If this is useful to you, [a coffee](https://buymeacoffee.com/chriguschneider) is a nice way to say thanks. (Claude doesn't drink coffee. More for me.)

## Contributing

Issues and PRs are welcome. Conventions for humans and AI assistants are in
[`AGENTS.md`](AGENTS.md), decisions in [`docs/adr/`](docs/adr/). The repo
layout and automation come from [repo-standard](https://github.com/chriguschneider/repo-standard).

## Licence

[MIT](LICENSE)
