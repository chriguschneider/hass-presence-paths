# ADR-0002: Positions come from Shelly Presence Gen4 over the local network

- **Status:** Accepted
- **Date:** 2026-12-30

## Context

Following people needs positions, several times a minute, per person. Home
Assistant's Shelly integration exposes only occupancy and a count per zone.
The Shelly Presence Gen4 pushes positions once per second when live tracking
is switched on (`docs/upstream.md`). PIR sensors, distance-only radars and
sensors that report zones cannot say where someone is.

Positions of people at home are among the most private data a house has.

## Decision

- Version 1 reads one source: Shelly Presence Gen4 on Wi-Fi, over its local
  WebSocket RPC. Sources sit behind one small interface in `sources/`, so a
  second one (for example ESPHome radars with x/y) can be added by a new ADR.
- The client calls only `Shelly.GetDeviceInfo`, `Presence.GetConfig` and
  `Presence.LiveTrack`. It never writes device configuration.
- Nothing leaves the local network: no cloud service, no telemetry, and no
  AI model takes part in deciding whether a place is occupied.
- Positions are not stored by default. A recording is made only when the user
  starts one, stays in the config folder, and is never part of diagnostics.
- Home Assistant's own Shelly entities keep working next to this.

## Consequences

- It works without internet and stops only with the sensor or the host.
- Sensors in Zigbee mode are not supported: they send no positions.
- Live tracking runs permanently on every configured sensor.

## Amendment 2026-12-31 (ADR-0007)

Positions also go to an open map card, once per second, and are not kept.
With the heat map switched on for a floor, sums per cell of 0.1 m are stored:
seconds stayed, walks through, sensors that saw it. They hold no time, no
path and no person, so they are not positions in the sense of this ADR.
Decided by: owner.
