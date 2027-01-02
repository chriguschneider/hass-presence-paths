"""The picture of a floor behind the plan: storage, checks and the view (ADR-0013).

A floor has one picture for the day and optionally one for the night. The
files lie in the configuration folder, so a backup of Home Assistant holds
them; what they are (type, size, revision, later the two points) is in a
`Store` of its own. Never in the entry's data or options: the update listener
would reload the floor and close its sensor connections.

Only PNG and JPEG are stored and served. A floor plan is private: nothing of a
picture goes into diagnostics, logs, entities or repairs.
"""

from __future__ import annotations

import asyncio
import math
import os
import shutil
import struct
import tempfile
from datetime import timedelta
from pathlib import Path
from typing import Any

import voluptuous as vol
from aiohttp import web
from homeassistant.components import websocket_api
from homeassistant.components.http import HomeAssistantView, require_admin
from homeassistant.components.http.auth import async_sign_path
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.dispatcher import (
    async_dispatcher_connect,
    async_dispatcher_send,
)
from homeassistant.helpers.storage import Store

from .const import DOMAIN, is_floor_entry
from .viewers import SIGNAL_VIEWERS, is_switched_off
from .websocket import may_read

# The limits the owner decided in ADR-0013; the browser scales below them.
MAX_BYTES = 5 * 1024 * 1024
MAX_SIDE = 4096
# How far the ratio width/height of the night may differ from the day's.
RATIO_TOLERANCE = 0.01

DAY = "day"
NIGHT = "night"
KINDS = (DAY, NIGHT)

PNG = "png"
JPEG = "jpeg"
_EXTENSION = {PNG: "png", JPEG: "jpg"}
_CONTENT_TYPE = {PNG: "image/png", JPEG: "image/jpeg"}

PICTURE_STORAGE_VERSION = 1
PICTURES_DIR = (DOMAIN, "pictures")

URL = "/api/silly_walks/picture/{entry_id}"

COMMAND_PICTURE = f"{DOMAIN}/picture"
COMMAND_ALIGN = f"{DOMAIN}/picture/align"

# How long a signed address lives (ADR-0013).
SIGN_FOR = timedelta(hours=24)

# Limits of the two points that fit a picture to the plan. The picture is
# measured in widths (u and v both divided by the width), the plan in metres.
MAX_PLAN_M = 1000.0
MIN_PICTURE_GAP = 0.05
MIN_PLAN_GAP_M = 0.5

# The headers of every picture that is served: never sniffed, never run as a
# document, never shown inline when opened on its own.
RESPONSE_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Content-Disposition": "attachment",
    "Cache-Control": "private, max-age=86400",
}

# PNG: the signature, then the IHDR chunk with width and height as 4-byte
# big-endian numbers (W3C, PNG 3rd edition, 5.2 and 11.2.1,
# https://www.w3.org/TR/png-3/#5PNG-file-signature).
_PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
# JPEG: SOI is FF D8, every segment starts with FF (ITU-T T.81, Annex B,
# https://www.w3.org/Graphics/JPEG/itu-t81.pdf).
_JPEG_SOI = b"\xff\xd8\xff"
# Start-of-frame markers C0 to CF, without DHT (C4), JPG (C8) and DAC (CC)
# (T.81, Table B.1). The frame header holds P (1 byte), Y then X (2 bytes each).
_JPEG_SOF = frozenset(range(0xC0, 0xD0)) - {0xC4, 0xC8, 0xCC}
# Markers without a length: TEM (01) and RST0 to RST7 (D0 to D7) (T.81, B.1.1.3).
_JPEG_STANDALONE = frozenset({0x01, *range(0xD0, 0xD8)})


class PictureError(Exception):
    """A picture that is refused, with the HTTP status that says why."""

    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.message = message


def picture_type(data: bytes) -> str:
    """PNG or JPEG from the first bytes; the request's Content-Type is not trusted."""
    if data.startswith(_PNG_SIGNATURE):
        return PNG
    if data.startswith(_JPEG_SOI):
        return JPEG
    raise PictureError(415, "Only PNG and JPEG")


def picture_size(kind: str, data: bytes) -> tuple[int, int]:
    """Width and height in pixels, read from the header; (0, 0) when missing."""
    if kind == PNG:
        # 8 signature, 4 length, 4 "IHDR", then width and height.
        if len(data) < 24 or data[12:16] != b"IHDR":
            return 0, 0
        width, height = struct.unpack(">II", data[16:24])
        return width, height
    return _jpeg_size(data)


def _jpeg_size(data: bytes) -> tuple[int, int]:
    pos = 2
    end = len(data)
    while pos < end:
        if data[pos] != 0xFF:
            return 0, 0
        # Fill bytes: any number of FF before a marker (T.81, B.1.1.2).
        while pos < end and data[pos] == 0xFF:
            pos += 1
        if pos >= end:
            return 0, 0
        marker = data[pos]
        pos += 1
        if marker in _JPEG_STANDALONE:
            continue
        if marker in (0xD9, 0xDA):
            # End of image or start of scan before any frame header.
            return 0, 0
        if pos + 2 > end:
            return 0, 0
        (length,) = struct.unpack(">H", data[pos : pos + 2])
        if length < 2:
            return 0, 0
        if marker in _JPEG_SOF:
            if pos + 7 > end:
                return 0, 0
            height, width = struct.unpack(">HH", data[pos + 3 : pos + 7])
            return width, height
        pos += length
    return 0, 0


def check_picture(data: bytes) -> tuple[str, int, int]:
    """Type, width and height of a picture the server may keep."""
    if len(data) > MAX_BYTES:
        raise PictureError(413, "Picture too large")
    kind = picture_type(data)
    width, height = picture_size(kind, data)
    if not (0 < width <= MAX_SIDE and 0 < height <= MAX_SIDE):
        raise PictureError(400, "Picture has no usable size")
    return kind, width, height


def same_ratio(a: dict[str, Any], b: dict[str, Any]) -> bool:
    """Whether two pictures have the same width/height within RATIO_TOLERANCE."""
    ratio_a = a["width"] / a["height"]
    ratio_b = b["width"] / b["height"]
    return abs(ratio_a - ratio_b) <= RATIO_TOLERANCE * ratio_a


def storage_key(entry_id: str) -> str:
    return f"{DOMAIN}.{entry_id}.picture"


def picture_store(hass: HomeAssistant, entry_id: str) -> Store[dict[str, Any]]:
    """One store per floor for the whole run: a second one on the same file
    could answer from what it read earlier."""
    stores: dict[str, Store[dict[str, Any]]] = hass.data.setdefault(
        f"{DOMAIN}_picture_stores", {}
    )
    if entry_id not in stores:
        stores[entry_id] = Store(hass, PICTURE_STORAGE_VERSION, storage_key(entry_id))
    return stores[entry_id]


def signal(entry_id: str) -> str:
    """The dispatcher signal sent after every change of a floor's pictures."""
    return f"{DOMAIN}_picture_{entry_id}"


def _folder(hass: HomeAssistant, entry_id: str) -> Path:
    return Path(hass.config.path(*PICTURES_DIR, entry_id))


def _file(folder: Path, kind: str, picture_kind: str) -> Path:
    return folder / f"{kind}.{_EXTENSION[picture_kind]}"


def _write(folder: Path, kind: str, picture_kind: str, data: bytes) -> None:
    """Write atomically, then drop the same picture in the other type."""
    folder.mkdir(parents=True, exist_ok=True)
    target = _file(folder, kind, picture_kind)
    handle, temporary = tempfile.mkstemp(dir=folder, prefix=f".{kind}.")
    try:
        with os.fdopen(handle, "wb") as file:
            file.write(data)
        os.replace(temporary, target)
    except BaseException:
        Path(temporary).unlink(missing_ok=True)
        raise
    for other in _EXTENSION:
        if other != picture_kind:
            _file(folder, kind, other).unlink(missing_ok=True)


def _read(path: Path) -> bytes | None:
    try:
        return path.read_bytes()
    except FileNotFoundError:
        return None


def _remove_folder(folder: Path) -> None:
    shutil.rmtree(folder, ignore_errors=True)


def _remove_empty_parents(hass: HomeAssistant) -> None:
    """Drop `silly_walks/pictures` and `silly_walks` when nothing is left in them."""
    pictures = Path(hass.config.path(*PICTURES_DIR))
    for folder in (pictures, pictures.parent):
        try:
            folder.rmdir()
        except OSError:
            # Missing, or not empty (recordings stay).
            return


def _locks(hass: HomeAssistant) -> dict[str, asyncio.Lock]:
    return hass.data.setdefault(f"{DOMAIN}_picture_locks", {})


def _removed(hass: HomeAssistant) -> set[str]:
    """Floors whose removal has begun; a write that waited for the lock stops."""
    return hass.data.setdefault(f"{DOMAIN}_picture_removed", set())


def _check_present(hass: HomeAssistant, entry_id: str) -> None:
    """Inside the floor's lock: a floor that is going or gone takes no write, or
    its folder and store would be written again after the removal."""
    if (
        entry_id in _removed(hass)
        or hass.config_entries.async_get_entry(entry_id) is None
    ):
        raise PictureError(404, "The floor has no picture")


def _floor(hass: HomeAssistant, entry_id: str) -> ConfigEntry:
    """The floor entry with this id; looked up before any path is built."""
    entry = hass.config_entries.async_get_entry(entry_id)
    if entry is None or entry.domain != DOMAIN or not is_floor_entry(entry):
        raise web.HTTPNotFound
    return entry


def _cache(hass: HomeAssistant) -> dict[str, dict[str, Any]]:
    """What the stores hold, for code that cannot wait for a read."""
    return hass.data.setdefault(f"{DOMAIN}_picture_cache", {})


def picture_meta(hass: HomeAssistant, entry_id: str) -> dict[str, Any]:
    """The floor's stored picture data as last loaded or saved; empty before."""
    return _cache(hass).get(entry_id) or {}


async def _load(hass: HomeAssistant, entry_id: str) -> dict[str, Any]:
    """The floor's store: `revision`, `day`, `night` and `points`."""
    stored = await picture_store(hass, entry_id).async_load() or {}
    _cache(hass)[entry_id] = stored
    return stored


async def async_load(hass: HomeAssistant, entry_id: str) -> None:
    """Read the floor's picture data once, so the overview can tell at once."""
    await _load(hass, entry_id)


async def _save(hass: HomeAssistant, entry_id: str, stored: dict[str, Any]) -> None:
    await picture_store(hass, entry_id).async_save(stored)
    _cache(hass)[entry_id] = stored


async def async_save_picture(
    hass: HomeAssistant, entry_id: str, kind: str, data: bytes
) -> dict[str, Any]:
    """Check and keep a picture of a floor; raises PictureError."""
    picture_kind, width, height = check_picture(data)
    meta: dict[str, Any] = {"type": picture_kind, "width": width, "height": height}
    async with _locks(hass).setdefault(entry_id, asyncio.Lock()):
        _check_present(hass, entry_id)
        stored = dict(await _load(hass, entry_id))
        revision = int(stored.get("revision", 0))
        day = stored.get(DAY)
        if kind == NIGHT:
            if day is None:
                raise PictureError(400, "A night picture needs a day picture")
            if not same_ratio(day, meta):
                raise PictureError(400, "The night picture has another ratio")
            meta["fits"] = True
        else:
            night = stored.get(NIGHT)
            if day is not None and not same_ratio(day, meta):
                # Points are fractions of the picture: they fit one ratio only.
                stored.pop("points", None)
            if night is not None:
                stored[NIGHT] = {**night, "fits": same_ratio(night, meta)}
        folder = _folder(hass, entry_id)
        await hass.async_add_executor_job(_write, folder, kind, picture_kind, data)
        stored[kind] = meta
        stored["revision"] = revision + 1
        await _save(hass, entry_id, stored)
    async_dispatcher_send(hass, signal(entry_id))
    return stored


async def async_delete_pictures(hass: HomeAssistant, entry_id: str) -> None:
    """Remove both pictures and the points; the revision goes on counting, so a
    browser never shows a cached picture for a new one."""
    async with _locks(hass).setdefault(entry_id, asyncio.Lock()):
        _check_present(hass, entry_id)
        revision = int((await _load(hass, entry_id)).get("revision", 0))
        await hass.async_add_executor_job(_remove_folder, _folder(hass, entry_id))
        await _save(hass, entry_id, {"revision": revision + 1})
    async_dispatcher_send(hass, signal(entry_id))


async def async_remove_entry(hass: HomeAssistant, entry_id: str, last: bool) -> None:
    """A floor is gone: its folder and store go; with the last entry, the
    empty folders above."""
    _removed(hass).add(entry_id)
    async with _locks(hass).setdefault(entry_id, asyncio.Lock()):
        await hass.async_add_executor_job(_remove_folder, _folder(hass, entry_id))
        await picture_store(hass, entry_id).async_remove()
        hass.data.get(f"{DOMAIN}_picture_stores", {}).pop(entry_id, None)
        _cache(hass).pop(entry_id, None)
    _locks(hass).pop(entry_id, None)
    if last:
        await async_remove_empty_folders(hass)
    async_dispatcher_send(hass, signal(entry_id))


async def async_remove_empty_folders(hass: HomeAssistant) -> None:
    """The last entry is gone: drop the folders of pictures that are empty."""
    await hass.async_add_executor_job(_remove_empty_parents, hass)


async def _read_body(request: web.Request) -> bytes:
    """The raw body, at most MAX_BYTES; stops reading above the limit."""
    if request.content_length is not None and request.content_length > MAX_BYTES:
        raise PictureError(413, "Picture too large")
    chunks: list[bytes] = []
    size = 0
    async for chunk in request.content.iter_chunked(64 * 1024):
        size += len(chunk)
        if size > MAX_BYTES:
            raise PictureError(413, "Picture too large")
        chunks.append(chunk)
    return b"".join(chunks)


def _error(error: PictureError) -> web.Response:
    return web.json_response({"message": error.message}, status=error.status)


class PictureView(HomeAssistantView):
    """`/api/silly_walks/picture/{entry_id}/{day|night}`: read and upload."""

    url = URL + "/{kind}"
    name = "api:silly_walks:picture"
    requires_auth = True

    async def get(self, request: web.Request, entry_id: str, kind: str) -> web.Response:
        hass: HomeAssistant = request.app["hass"]
        # Also for an address signed before the user was switched off.
        if is_switched_off(hass, request["hass_user"]):
            raise web.HTTPUnauthorized
        if kind not in KINDS:
            raise web.HTTPNotFound
        entry = _floor(hass, entry_id)
        if not may_read(hass, request["hass_user"], entry.entry_id):
            raise web.HTTPUnauthorized
        meta = (await _load(hass, entry.entry_id)).get(kind)
        if meta is None:
            raise web.HTTPNotFound
        path = _file(_folder(hass, entry.entry_id), kind, meta["type"])
        data = await hass.async_add_executor_job(_read, path)
        if data is None:
            raise web.HTTPNotFound
        return web.Response(
            body=data,
            content_type=_CONTENT_TYPE[meta["type"]],
            headers=RESPONSE_HEADERS,
        )

    @require_admin
    async def post(
        self, request: web.Request, entry_id: str, kind: str
    ) -> web.Response:
        hass: HomeAssistant = request.app["hass"]
        if kind not in KINDS:
            raise web.HTTPNotFound
        entry = _floor(hass, entry_id)
        try:
            data = await _read_body(request)
            stored = await async_save_picture(hass, entry.entry_id, kind, data)
        except PictureError as error:
            return _error(error)
        return web.json_response({"revision": stored["revision"]})


class PicturesView(HomeAssistantView):
    """`/api/silly_walks/picture/{entry_id}`: remove both pictures."""

    url = URL
    name = "api:silly_walks:pictures"
    requires_auth = True

    @require_admin
    async def delete(self, request: web.Request, entry_id: str) -> web.Response:
        hass: HomeAssistant = request.app["hass"]
        entry = _floor(hass, entry_id)
        await async_delete_pictures(hass, entry.entry_id)
        return web.Response(status=204)


def overview_picture(hass: HomeAssistant, entry_id: str) -> dict[str, bool] | None:
    """What the overview says of a floor's picture: no address, name or size."""
    stored = picture_meta(hass, entry_id)
    if stored.get(DAY) is None:
        return None
    night = stored.get(NIGHT)
    return {
        "night": night is not None,
        "night_fits": night is not None and bool(night.get("fits")),
        "aligned": stored.get("points") is not None,
    }


def picture_message(
    hass: HomeAssistant, entry_id: str, refresh_token_id: str | None
) -> dict[str, Any]:
    """Addresses an image element can load, and the two points."""
    stored = picture_meta(hass, entry_id)
    revision = int(stored.get("revision", 0))

    def item(kind: str) -> dict[str, Any] | None:
        meta = stored.get(kind)
        if meta is None or (kind == NIGHT and not meta.get("fits")):
            return None
        # The revision is in the signed address: a replaced picture has a new one.
        path = f"{URL.format(entry_id=entry_id)}/{kind}?v={revision}"
        return {
            "url": async_sign_path(
                hass, path, SIGN_FOR, refresh_token_id=refresh_token_id
            ),
            "width": meta["width"],
            "height": meta["height"],
        }

    day = item(DAY)
    return {
        "day": day,
        "night": item(NIGHT) if day is not None else None,
        "points": stored.get("points") if day is not None else None,
    }


def _number(value: Any) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError("Not a number")
    if not math.isfinite(value):
        raise ValueError("Not finite")
    return float(value)


def _pair(value: Any) -> tuple[float, float]:
    if not isinstance(value, (list, tuple)) or len(value) != 2:
        raise ValueError("Not a pair")
    return _number(value[0]), _number(value[1])


def check_points(points: Any, width: int, height: int) -> list[dict[str, list[float]]]:
    """The two points that fit the picture to the plan; raises ValueError."""
    if not isinstance(points, list) or len(points) != 2:
        raise ValueError("Exactly two points")
    checked = []
    for point in points:
        if not isinstance(point, dict) or set(point) != {"picture", "plan"}:
            raise ValueError("A point has a picture and a plan part")
        u, v = _pair(point["picture"])
        x, y = _pair(point["plan"])
        if not (0 <= u <= 1 and 0 <= v <= height / width):
            raise ValueError("Picture point outside the picture")
        if abs(x) > MAX_PLAN_M or abs(y) > MAX_PLAN_M:
            raise ValueError("Plan point too far away")
        checked.append({"picture": [u, v], "plan": [x, y]})
    first, second = checked
    if math.dist(first["picture"], second["picture"]) < MIN_PICTURE_GAP:
        raise ValueError("Picture points too close")
    if math.dist(first["plan"], second["plan"]) < MIN_PLAN_GAP_M:
        raise ValueError("Plan points too close")
    return checked


async def async_save_points(hass: HomeAssistant, entry_id: str, points: Any) -> None:
    """Keep the two points; no reload, only the signal. Raises PictureError."""
    async with _locks(hass).setdefault(entry_id, asyncio.Lock()):
        _check_present(hass, entry_id)
        stored = dict(await _load(hass, entry_id))
        day = stored.get(DAY)
        if day is None:
            raise PictureError(404, "The floor has no picture")
        try:
            stored["points"] = check_points(points, day["width"], day["height"])
        except ValueError as error:
            raise PictureError(400, str(error)) from error
        await _save(hass, entry_id, stored)
    async_dispatcher_send(hass, signal(entry_id))


def _readable_entry(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> ConfigEntry | None:
    """The floor the user may read, else the error is sent (as `silly_walks/live`)."""
    if is_switched_off(hass, connection.user):
        connection.send_error(msg["id"], websocket_api.ERR_UNAUTHORIZED, "Unauthorized")
        return None
    entry = hass.config_entries.async_get_entry(msg["entry_id"])
    if entry is None or entry.domain != DOMAIN or not is_floor_entry(entry):
        connection.send_error(msg["id"], websocket_api.ERR_NOT_FOUND, "Floor not found")
        return None
    if not may_read(hass, connection.user, entry.entry_id):
        connection.send_error(msg["id"], websocket_api.ERR_UNAUTHORIZED, "Unauthorized")
        return None
    return entry


@websocket_api.websocket_command(
    {vol.Required("type"): COMMAND_PICTURE, vol.Required("entry_id"): str}
)
@websocket_api.async_response
async def ws_picture(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Subscribe to the pictures of a floor: at once, then after every change."""
    msg_id = msg["id"]
    entry = _readable_entry(hass, connection, msg)
    if entry is None:
        return
    entry_id = entry.entry_id
    ready = False

    @callback
    def send() -> None:
        if not ready:
            return
        # The floor may be gone and the right may have gone since the start.
        if hass.config_entries.async_get_entry(entry_id) is None:
            return
        if is_switched_off(hass, connection.user):
            return
        if not may_read(hass, connection.user, entry_id):
            return
        connection.send_message(
            websocket_api.event_message(
                msg_id, picture_message(hass, entry_id, connection.refresh_token_id)
            )
        )

    switched_off = False

    @callback
    def viewers_changed() -> None:
        # Switched on again, the addresses come at once (ADR-0015); a change
        # for somebody else sends nothing.
        nonlocal switched_off
        was_off, switched_off = switched_off, is_switched_off(hass, connection.user)
        if was_off and not switched_off:
            send()

    unsubs = [
        async_dispatcher_connect(hass, signal(entry_id), send),
        async_dispatcher_connect(hass, SIGNAL_VIEWERS, viewers_changed),
    ]

    @callback
    def unsubscribe() -> None:
        while unsubs:
            unsubs.pop()()

    # Closing the connection calls every unsubscribe in `subscriptions`.
    # Registered before the first await: a connection that closes while the
    # store is read must still remove the listeners.
    connection.subscriptions[msg_id] = unsubscribe
    await async_load(hass, entry_id)
    ready = True
    connection.send_result(msg_id)
    send()


@websocket_api.websocket_command(
    {
        vol.Required("type"): COMMAND_ALIGN,
        vol.Required("entry_id"): str,
        vol.Required("points"): list,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_align(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Save the two points that fit the picture to the plan (admins only)."""
    entry = _readable_entry(hass, connection, msg)
    if entry is None:
        return
    try:
        await async_save_points(hass, entry.entry_id, msg["points"])
    except PictureError as error:
        code = (
            websocket_api.ERR_NOT_FOUND
            if error.status == 404
            else websocket_api.ERR_INVALID_FORMAT
        )
        connection.send_error(msg["id"], code, error.message)
        return
    connection.send_result(msg["id"])


def async_setup_pictures(hass: HomeAssistant) -> None:
    """Register the views and commands once per run of Home Assistant."""
    websocket_api.async_register_command(hass, ws_picture)
    websocket_api.async_register_command(hass, ws_align)
    hass.http.register_view(PictureView())
    hass.http.register_view(PicturesView())
