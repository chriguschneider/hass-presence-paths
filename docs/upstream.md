# Upstream facts

Measured facts about every external system this repo talks to: endpoints,
file formats, units, update cadence, limits, quirks. Agents read this file
before they touch anything that depends on an upstream, and every lookup
table or constant in the code cites a line here, a URL or a fixture.

Write what you **measured**, with the date and how (command, file), not what
a documentation page promises. When the upstream changes, add a dated entry
instead of rewriting history.

## Shelly Presence Gen4 (S4SN-0U61X)

- **Measured:** 2026-12-20 to 2026-12-30, four devices, firmware 2.2.2,
  permanently recorded with a small WebSocket client.
- **Endpoint:** `ws://<host>/rpc`. `Presence.LiveTrack` switches the position
  stream on. It arrives as `NotifyEvent` with component `presence`, event
  `track`.
- **Format and units:** one object per person with `id`, `x`, `y`, `z` in
  metres from the sensor. `x` is sideways, positive to the right as seen in
  the viewing direction; `y` is the distance forward.
- **Cadence and limits:** about one event per second while someone is seen.
  Live tracking runs for 60 s per call and has to be renewed; renewing every
  45 s ran for ten days. At most 6 people (`num_tracks`).
- **Next to Home Assistant:** the stream ran for ten days on a separate
  connection while Home Assistant's Shelly integration used the same devices.
- **Quirks:**
  - Nobody seen means no event, not an empty one. Silence and "offline" look
    the same on the stream; the connection has to be watched separately.
  - A person lying still can stay invisible for tens of minutes, even with the
    highest sensitivity.
  - `id` changes when a person is lost and found again.
  - 99 % of the positions of one device lay within 59 degrees of the viewing
    direction. Next to the sensor there is a blind angle.
  - Two devices disagree by 0.4 to 0.7 m about a walking person.
  - Lying people are reported towards the foot of the bed.
  - A bundle of cables can appear as a person who never moves.
- **Frames, measured 2026-12-30** (`aiohttp` client, authentication off; ids,
  positions and times replaced):
  - Request `{"id":2,"src":"silly_walks","method":"Presence.LiveTrack"}`,
    answer `{"id":2,"src":"shellypresence-aabbccddeeff","dst":"silly_walks","result":null}`.
    A `NotifyStatus` with `presence.live_track` (`interval` 1.00,
    `timer_duration` 60.00) follows.
  - Unknown method: `{"id":3,...,"error":{"code":404,"message":"No handler for Presence.Nope"}}`.
  - Position: `{"src":"shellypresence-aabbccddeeff","dst":"silly_walks","method":"NotifyEvent","params":{"ts":1700000000.43,"events":[{"component":"presence","event":"track","object":[{"id":4,"x":-2.70,"y":4.79,"z":1.10,"minz":0.65,"maxz":0.95}],"ts":1700000000.43}]}}`
  - The same connection carries unrelated events, for example
    `{"component":"script:1","event":"ble.scan_result",...}` several times per
    second and `presencezone:<n>` events. Ignore everything that is not
    component `presence`, event `track`.
  - `Shelly.GetDeviceInfo` returns among others `id`, `mac`, `model`
    (`S4SN-0U61X`), `gen` (4), `ver` (`2.2.2`), `app` (`PresenceG4`), `auth_en`
    (bool) and `name` (may be null).
- **How the integration reads it** (issue #36, 2026-12-31; a decision, not a
  measurement): `Shelly.GetDeviceInfo` once per connection, before
  `Presence.LiveTrack`, only for `ver`, the firmware version named in the log
  when positions cannot be read. An error answer to it does not end the
  connection. `id`, `x`, `y` and `ts` must be readable numbers (`id` an
  integer, not a boolean); `z` is not used and may be missing or odd. A number
  too large for a float makes the event unreadable. Position events keep
  arriving and none can be read for 60 s: the sensor counts as offline until
  one can.
- **Interruptions:** 12 in ten days over four devices (timeout, reset, server
  close). Waiting 10 s and connecting again worked at the first try eight times
  and at the second try four times (all four devices in the same minute, so
  probably the network).
- **Not measured:** a device with authentication on.
- **Not available through Home Assistant:** `aioshelly` does not map
  `Presence.LiveTrack`
  ([aioshelly #1420](https://github.com/home-assistant-libs/aioshelly/issues/1420),
  read on 2026-12-30).
