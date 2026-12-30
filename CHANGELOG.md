# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).
Release tags carry a `v` prefix (e.g. `v0.1.0`); the release workflow turns
an annotated tag into a GitHub release using the matching section below as
release notes.

## [Unreleased]

### Added

- Add, change and remove Shelly Presence Gen4 sensors on a floor's page:
  the host is checked first and every problem is explained next to it, then
  the sensor's position, viewing direction, correction and ignore boxes.
  The same sensor cannot be on two floors.
- Change a floor: its box, a door contact, the people who live here and a
  switch for people without a phone, such as guests or children. Every part
  is optional and can be emptied again.
- Diagnostics leave out each sensor's host and device id.

### Under the hood

- A client that keeps live tracking running on a Shelly Presence Gen4 and
  hands over every position; not wired into the integration yet.
- The engine decides for the whole floor in one step: sensor positions to
  paths, places and the floor with its door contact; recorded steps replay
  exactly. Not wired into the integration yet.

## [v0.0.1] — 2026-12-30

### Added

- Repository scaffold from `repo-standard`: conventions (`AGENTS.md`), ADR
  process, CI, release workflow and opt-in agent automation.
- An empty integration that can be added once per floor.

[Unreleased]: https://github.com/chriguschneider/hass-presence-paths/compare/v0.0.1...HEAD
[v0.0.1]: https://github.com/chriguschneider/hass-presence-paths/releases/tag/v0.0.1
