# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).
Release tags carry a `v` prefix (e.g. `v0.1.0`); the release workflow turns
an annotated tag into a GitHub release using the matching section below as
release notes.

## [Unreleased]

### Under the hood

- A client that keeps live tracking running on a Shelly Presence Gen4 and
  hands over every position; not wired into the integration yet.

## [v0.0.1] — 2026-12-30

### Added

- Repository scaffold from `repo-standard`: conventions (`AGENTS.md`), ADR
  process, CI, release workflow and opt-in agent automation.
- An empty integration that can be added once per floor.

[Unreleased]: https://github.com/chriguschneider/hass-presence-paths/compare/v0.0.1...HEAD
[v0.0.1]: https://github.com/chriguschneider/hass-presence-paths/releases/tag/v0.0.1
