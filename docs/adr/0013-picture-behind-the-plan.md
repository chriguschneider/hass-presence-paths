# ADR-0013: A picture of the home behind the plan

- **Status:** Accepted
- **Date:** 2027-01-02

## Context

The plan of a floor is boxes typed in as numbers (ADR-0008). People find their
home faster on a picture of it: a floor plan, a drawing, a photo from above.
A picture is an upload from a browser, so it can carry code (an SVG with a
script) and data nobody meant to share (the location in a photo). A floor plan
is private, like positions (ADR-0002).

Two facts of the code shape the decision:

- Every change of a floor entry's data or options reloads the floor
  (`__init__.py`, `_async_update_listener`): all sensor connections close.
- `/local` (`www`) and Home Assistant's `image_upload` hand a file to whoever
  knows its address.

## Decision

**What.** Per floor (the config entry of a floor, not the "Rooms" entry) one
picture for the day and optionally one for the night (the dark theme), seen
straight from above. The user may choose PNG, JPG or SVG. It lies behind the
plan on the page and on the card; without a picture the plan is as before. It
is fitted with two known points. Drawing rooms on the page is a later stage
(#189).

**Storage.** Files in the configuration folder,
`<config>/silly_walks/pictures/<entry_id>/day.<png|jpg>` and
`night.<png|jpg>`, so they are part of a Home Assistant backup. Their type,
size in pixels, a revision and later the two points are in a `Store` of their
own, `silly_walks.<entry_id>.picture` (`pictures.py`). **Never in the entry's
data or options:** the update listener would reload the floor. The revision
counts every change, also a removal, so an address with it is never a cached
older picture.

**Delivery.** Only through a view of the integration,
`/api/silly_walks/picture/{entry_id}/{day|night}`, `requires_auth = True` (a
bearer token or a signed path). Never `/local` or `www`, and not Home
Assistant's `image_upload`.

**Rights.** Reading: who may read the floor's *Occupied*
(`websocket.may_read`), the same as for live positions (ADR-0007). Uploading
(`POST`) and removing (`DELETE /api/silly_walks/picture/{entry_id}`): admins
only (`require_admin`).

**No code from a picture.** The server stores and serves **only PNG and
JPEG**, recognised by their first bytes; the request's `Content-Type` is not
trusted. An SVG is drawn into a canvas by the browser that uploads it (through
an `<img>`, where scripts do not run) and sent as PNG; the SVG file is never
sent or stored. The frontend shows a picture only as an image (`<img>`, or an
SVG `<image>` element in the plan), never inline, as `<object>`, `<iframe>` or
through `innerHTML`. Every answer carries `X-Content-Type-Options: nosniff`,
`Content-Security-Policy: default-src 'none'; sandbox`,
`Content-Disposition: attachment` and `Cache-Control: private, max-age=86400`.

**Limits.** The browser takes files up to 20 MB, scales to at most 4096 px on
the longer side and re-encodes (this also drops location data of a photo).
The server takes at most 5 MB (413) and 0 < side ≤ 4096 px (400), read from
the PNG `IHDR` or the JPEG frame header, without a new dependency.

**Day and night.** A night needs a day and the same ratio width/height within
1 %. A new day of another ratio keeps the night, marked as not fitting, and
drops the two points; a day of the same ratio keeps both.

**Fitting.** The step that fits the picture draws its own outline of the rooms
for tapping, an exception to ADR-0011 "the plan on the page is the card".

**Privacy.** A floor plan is private. It is never in diagnostics, logs,
entities or repairs. Removing a floor deletes its folder and store; removing
the last entry also removes the empty folders `silly_walks/pictures` and
`silly_walks`.

**Every change** sends the dispatcher signal `silly_walks_picture_<entry_id>`.

## Consequences

- A picture needs no reload, and uploading closes no sensor connection.
- A backup of Home Assistant holds the pictures; a restored backup shows them.
- The frontend has to sign the address or send a token; a plain `<img src>`
  without one gets 401.
- SVG arrives as a PNG: it is no longer sharp when zoomed beyond 4096 px.
- The server does not decode the picture. A file with a valid header and
  broken pixels is stored; the browser shows nothing for it.

Decided by the owner on 2027-01-02 (#254). Written by Claude for the
maintainer.
