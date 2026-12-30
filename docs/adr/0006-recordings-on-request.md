# ADR-0006: Recordings are made on request, by an admin, as JSON lines

- **Status:** Accepted
- **Date:** 2026-12-30

## Context

ADR-0002 allows positions on disk only in a recording the user started, and
ADR-0003 wants a wrong decision to become a replayable scene. Issue #14 asks
for the way to make one. A recording shows when people sleep, work and leave
the house; it must not be started by accident, by a guest account, or grow
until the disk is full.

## Decision

- Two actions, `presence_paths.start_recording` (a floor, a duration from
  1 min to 24 h, 1 h by default) and `presence_paths.stop_recording`, are
  registered with `async_register_admin_service`: a non-admin user is
  refused. Nothing starts a recording on its own.
- A recording is a file `<config>/presence_paths/recordings/<entry id>_<UTC
  start>.jsonl`, readable by its owner only. The first line holds the format
  number, the floor's configuration as the engine sees it (ids and numbers:
  no host, no name, no device id, no entity id) and the engine's snapshot.
  Every further line holds one step's input (time, sightings in sensor
  coordinates, home, witnesses, offline, door) and every change of the
  floor or a place with its reason. The format lives in
  `engine/recording.py`, shared by the writer and `scripts/replay.py`.
- Lines are appended in the executor, one write at a time.
- A recording ends at its end time, on `stop_recording`, on a restart or
  reload of the floor, and at 200 MB, which also raises a repair issue.
- A diagnostic sensor *Recording* per floor says whether one runs and when
  it ends. Recordings are never part of diagnostics and are not deleted by
  the integration.

## Consequences

- A user can attach a recording to a private report, and `scripts/replay.py
  --compare` turns it into a check of a rule change.
- The replay starts from the saved counts, not from the paths that existed
  when the recording started, so its first minute can differ.
- A change of the engine's configuration or of the step input changes the
  format: `FORMAT` in `engine/recording.py` goes up with it.
