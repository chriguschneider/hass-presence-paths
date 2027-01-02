"""The picture of a floor: storage, upload and delivery (ADR-0013).

The pictures are synthetic: a header with a size and, for the round trip, a
tiny valid PNG. No real floor plan is in this repo.
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
import struct
import zlib
from collections.abc import AsyncIterator
from datetime import timedelta
from pathlib import Path
from unittest.mock import patch

import pytest
from homeassistant.components.http.auth import async_sign_path
from homeassistant.core import HomeAssistant
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from pytest_homeassistant_custom_component.common import MockConfigEntry, MockUser
from pytest_homeassistant_custom_component.components.diagnostics import (
    get_diagnostics_for_config_entry,
)

from custom_components.silly_walks import pictures
from custom_components.silly_walks.const import CONF_ENTRY_TYPE, DOMAIN, ENTRY_ROOMS

from .conftest import FakeUpstream
from .test_coordinator import _setup
from .test_websocket import _flat


def _chunk(kind: bytes, body: bytes) -> bytes:
    crc = zlib.crc32(kind + body)
    return struct.pack(">I", len(body)) + kind + body + struct.pack(">I", crc)


def png(width: int, height: int, pixels: bool = True) -> bytes:
    """A PNG of one grey; only the header when `pixels` is False."""
    header = struct.pack(">IIBBBBB", width, height, 8, 0, 0, 0, 0)
    data = b"\x89PNG\r\n\x1a\n" + _chunk(b"IHDR", header)
    if pixels:
        rows = b"".join(b"\x00" + b"\x80" * width for _ in range(height))
        data += _chunk(b"IDAT", zlib.compress(rows)) + _chunk(b"IEND", b"")
    return data


def jpeg(width: int, height: int, marker: int = 0xC0) -> bytes:
    """A JPEG with an APP0 segment, fill bytes and a frame header, no scan."""
    app0 = (
        b"\xff\xe0"
        + struct.pack(">H", 16)
        + b"JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00"
    )
    frame = struct.pack(">HBHHB", 11, 8, height, width, 1) + b"\x01\x11\x00"
    return b"\xff\xd8" + app0 + b"\xff\xff" + bytes([marker]) + frame + b"\xff\xd9"


SVG = (
    b'<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10">'
    b"<script>alert(1)</script></svg>"
)


@pytest.fixture(autouse=True)
def config_dir(hass: HomeAssistant, tmp_path: Path) -> Path:
    """Pictures go into a folder of this test, never into the shared one."""
    hass.config.config_dir = str(tmp_path)
    return tmp_path


@pytest.fixture
async def entry(hass: HomeAssistant, mock_upstream: FakeUpstream) -> MockConfigEntry:
    floor = _flat(hass)
    await _setup(hass, floor)
    return floor


def _url(entry_id: str, kind: str | None = None) -> str:
    url = f"/api/silly_walks/picture/{entry_id}"
    return url if kind is None else f"{url}/{kind}"


def _folder(config_dir: Path, entry_id: str) -> Path:
    return config_dir / "silly_walks" / "pictures" / entry_id


async def _upload(client, entry_id: str, kind: str, data: bytes, status: int = 200):
    response = await client.post(_url(entry_id, kind), data=data)
    assert response.status == status, await response.text()
    return response


# --- pure checks ----------------------------------------------------------


def test_sizes_from_the_headers() -> None:
    assert pictures.check_picture(png(640, 480)) == ("png", 640, 480)
    assert pictures.check_picture(jpeg(1024, 768)) == ("jpeg", 1024, 768)
    # A progressive frame (SOF2) is a frame header as well.
    assert pictures.check_picture(jpeg(300, 200, 0xC2)) == ("jpeg", 300, 200)
    assert pictures.picture_size("jpeg", b"\xff\xd8\xff") == (0, 0)
    # DHT (C4) is no frame header: no size is found before the end.
    assert pictures.picture_size("jpeg", jpeg(300, 200, 0xC4)) == (0, 0)


def test_ratio_within_one_percent() -> None:
    day = {"width": 1000, "height": 500}
    assert pictures.same_ratio(day, {"width": 2000, "height": 1000})
    assert pictures.same_ratio(day, {"width": 1990, "height": 1000})
    assert not pictures.same_ratio(day, {"width": 1970, "height": 1000})


# --- upload and download ---------------------------------------------------


async def test_upload_and_download_round_trip(
    hass: HomeAssistant, hass_client, entry: MockConfigEntry, config_dir: Path
) -> None:
    client = await hass_client()
    picture = png(8, 4)
    response = await _upload(client, entry.entry_id, "day", picture)
    assert await response.json() == {"revision": 1}
    assert (_folder(config_dir, entry.entry_id) / "day.png").read_bytes() == picture

    response = await client.get(_url(entry.entry_id, "day"))
    assert response.status == 200
    assert await response.read() == picture
    assert response.headers["Content-Type"] == "image/png"
    assert response.headers["X-Content-Type-Options"] == "nosniff"
    assert response.headers["Content-Security-Policy"] == "default-src 'none'; sandbox"
    assert response.headers["Content-Disposition"] == "attachment"
    assert response.headers["Cache-Control"] == "private, max-age=86400"

    stored = await pictures.picture_store(hass, entry.entry_id).async_load()
    assert stored == {
        "revision": 1,
        "day": {"type": "png", "width": 8, "height": 4},
    }
    # Nothing of it in the entry itself.
    assert "picture" not in json.dumps({**entry.data, **entry.options})


async def test_a_jpeg_replaces_the_png(
    hass_client, entry: MockConfigEntry, config_dir: Path
) -> None:
    client = await hass_client()
    await _upload(client, entry.entry_id, "day", png(8, 4))
    picture = jpeg(80, 40)
    response = await _upload(client, entry.entry_id, "day", picture)
    assert await response.json() == {"revision": 2}
    folder = _folder(config_dir, entry.entry_id)
    assert sorted(path.name for path in folder.iterdir()) == ["day.jpg"]

    response = await client.get(_url(entry.entry_id, "day"))
    assert response.headers["Content-Type"] == "image/jpeg"
    assert await response.read() == picture


async def test_no_picture_yet(hass_client, entry: MockConfigEntry) -> None:
    client = await hass_client()
    for kind in ("day", "night"):
        assert (await client.get(_url(entry.entry_id, kind))).status == 404


# --- rejections ----------------------------------------------------------


async def test_too_large_by_its_length(hass_client, entry: MockConfigEntry) -> None:
    client = await hass_client()
    data = png(8, 4) + b"\x00" * pictures.MAX_BYTES
    await _upload(client, entry.entry_id, "day", data, 413)


async def test_too_large_without_a_length(
    hass_client, entry: MockConfigEntry, config_dir: Path
) -> None:
    client = await hass_client()

    async def body() -> AsyncIterator[bytes]:
        # Chunked: no Content-Length, so only reading can find the limit.
        yield png(8, 4, pixels=False)
        for _ in range(6):
            yield b"\x00" * (1024 * 1024)

    await _upload(client, entry.entry_id, "day", body(), 413)
    assert not _folder(config_dir, entry.entry_id).exists()


@pytest.mark.parametrize(
    "data",
    [SVG, b"GIF89a\x01\x00\x01\x00", b"", b"<?xml version='1.0'?><svg/>"],
    ids=["svg", "gif", "empty", "xml"],
)
async def test_neither_png_nor_jpeg(
    hass_client, entry: MockConfigEntry, config_dir: Path, data: bytes
) -> None:
    client = await hass_client()
    # The Content-Type of the request is not trusted.
    response = await client.post(
        _url(entry.entry_id, "day"), data=data, headers={"Content-Type": "image/png"}
    )
    assert response.status == 415
    assert not _folder(config_dir, entry.entry_id).exists()


@pytest.mark.parametrize(
    "data",
    [
        png(0, 10, pixels=False),
        png(10, 0, pixels=False),
        png(4097, 10, pixels=False),
        png(10, 4097, pixels=False),
        jpeg(5000, 100),
        jpeg(0, 100),
        b"\x89PNG\r\n\x1a\n\x00\x00",
        b"\xff\xd8\xff\xe0\x00",
    ],
    ids=[
        "png-no-width",
        "png-no-height",
        "png-wide",
        "png-high",
        "jpeg-wide",
        "jpeg-no-width",
        "png-cut",
        "jpeg-cut",
    ],
)
async def test_no_usable_size(hass_client, entry: MockConfigEntry, data: bytes) -> None:
    client = await hass_client()
    await _upload(client, entry.entry_id, "day", data, 400)


async def test_largest_side_is_allowed(hass_client, entry: MockConfigEntry) -> None:
    client = await hass_client()
    await _upload(client, entry.entry_id, "day", png(4096, 4096, pixels=False))


async def test_unknown_entry_rooms_entry_and_kind(
    hass: HomeAssistant, hass_client, entry: MockConfigEntry
) -> None:
    rooms = MockConfigEntry(domain=DOMAIN, data={CONF_ENTRY_TYPE: ENTRY_ROOMS})
    rooms.add_to_hass(hass)
    household = MockConfigEntry(domain=DOMAIN, data={CONF_ENTRY_TYPE: "household"})
    household.add_to_hass(hass)
    other = MockConfigEntry(domain="other_domain")
    other.add_to_hass(hass)
    client = await hass_client()
    for entry_id in (
        "nope",
        "../../secrets",
        rooms.entry_id,
        household.entry_id,
        other.entry_id,
    ):
        assert (await client.post(_url(entry_id, "day"), data=png(8, 4))).status == 404
        assert (await client.get(_url(entry_id, "day"))).status == 404
        assert (await client.delete(_url(entry_id))).status == 404
    for kind in ("evening", "day.png"):
        response = await client.post(_url(entry.entry_id, kind), data=png(8, 4))
        assert response.status == 404
        assert (await client.get(_url(entry.entry_id, kind))).status == 404


# --- day and night ---------------------------------------------------------


async def test_night_needs_a_day(hass_client, entry: MockConfigEntry) -> None:
    client = await hass_client()
    await _upload(client, entry.entry_id, "night", png(8, 4), 400)


async def test_night_needs_the_same_ratio(
    hass: HomeAssistant, hass_client, entry: MockConfigEntry
) -> None:
    client = await hass_client()
    await _upload(client, entry.entry_id, "day", png(1000, 500, pixels=False))
    await _upload(client, entry.entry_id, "night", png(1000, 600, pixels=False), 400)
    # Within 1 %, and another size.
    await _upload(client, entry.entry_id, "night", png(1990, 1000, pixels=False))
    stored = await pictures.picture_store(hass, entry.entry_id).async_load()
    assert stored["night"] == {
        "type": "png",
        "width": 1990,
        "height": 1000,
        "fits": True,
    }
    assert stored["revision"] == 2


async def test_a_day_of_another_ratio_keeps_the_night_and_drops_the_points(
    hass: HomeAssistant, hass_client, entry: MockConfigEntry, config_dir: Path
) -> None:
    client = await hass_client()
    await _upload(client, entry.entry_id, "day", png(1000, 500, pixels=False))
    await _upload(client, entry.entry_id, "night", png(1000, 500, pixels=False))
    store = pictures.picture_store(hass, entry.entry_id)
    points = [{"picture": [0.1, 0.1], "plan": [0.0, 0.0]}]
    await store.async_save({**(await store.async_load()), "points": points})

    # The same ratio keeps both.
    await _upload(client, entry.entry_id, "day", png(2000, 1000, pixels=False))
    stored = await store.async_load()
    assert stored["points"] == points
    assert stored["night"]["fits"] is True

    await _upload(client, entry.entry_id, "day", png(1000, 1000, pixels=False))
    stored = await store.async_load()
    assert "points" not in stored
    assert stored["night"]["fits"] is False
    assert (_folder(config_dir, entry.entry_id) / "night.png").exists()


# --- rights ----------------------------------------------------------------


async def test_a_non_admin_can_neither_upload_nor_delete(
    hass_client,
    hass_read_only_access_token: str,
    entry: MockConfigEntry,
    config_dir: Path,
) -> None:
    admin = await hass_client()
    await _upload(admin, entry.entry_id, "day", png(8, 4))
    reader = await hass_client(hass_read_only_access_token)

    await _upload(reader, entry.entry_id, "day", jpeg(80, 40), 401)
    assert (await reader.delete(_url(entry.entry_id))).status == 401
    assert (_folder(config_dir, entry.entry_id) / "day.png").exists()
    # Reading is allowed: the user may read the floor's *Occupied*.
    assert (await reader.get(_url(entry.entry_id, "day"))).status == 200


async def test_get_without_the_right_to_read(
    hass_client, hass_admin_user: MockUser, entry: MockConfigEntry
) -> None:
    client = await hass_client()
    await _upload(client, entry.entry_id, "day", png(8, 4))
    # No group: not an admin, and no entity may be read.
    hass_admin_user.groups = []
    hass_admin_user.invalidate_cache()
    assert (await client.get(_url(entry.entry_id, "day"))).status == 401


async def test_get_without_a_token(
    hass_client, hass_client_no_auth, entry: MockConfigEntry
) -> None:
    await _upload(await hass_client(), entry.entry_id, "day", png(8, 4))
    client = await hass_client_no_auth()
    assert (await client.get(_url(entry.entry_id, "day"))).status == 401
    assert (
        await client.post(_url(entry.entry_id, "day"), data=png(8, 4))
    ).status == 401
    assert (await client.delete(_url(entry.entry_id))).status == 401


async def test_get_with_a_signed_path(
    hass: HomeAssistant,
    hass_client,
    hass_client_no_auth,
    hass_access_token: str,
    entry: MockConfigEntry,
) -> None:
    picture = png(8, 4)
    await _upload(await hass_client(), entry.entry_id, "day", picture)
    refresh_token = hass.auth.async_validate_access_token(hass_access_token)
    assert refresh_token is not None
    path = async_sign_path(
        hass,
        _url(entry.entry_id, "day"),
        timedelta(minutes=5),
        refresh_token_id=refresh_token.id,
    )
    client = await hass_client_no_auth()
    response = await client.get(path)
    assert response.status == 200
    assert await response.read() == picture


# --- delete and removal ----------------------------------------------------


async def test_delete_removes_pictures_points_and_folder(
    hass: HomeAssistant, hass_client, entry: MockConfigEntry, config_dir: Path
) -> None:
    client = await hass_client()
    await _upload(client, entry.entry_id, "day", png(8, 4))
    await _upload(client, entry.entry_id, "night", png(8, 4))

    response = await client.delete(_url(entry.entry_id))
    assert response.status == 204
    assert not _folder(config_dir, entry.entry_id).exists()
    for kind in ("day", "night"):
        assert (await client.get(_url(entry.entry_id, kind))).status == 404
    stored = await pictures.picture_store(hass, entry.entry_id).async_load()
    # The revision goes on, so a browser never takes a cached picture for a new one.
    assert stored == {"revision": 3}
    response = await _upload(client, entry.entry_id, "day", png(8, 4))
    assert await response.json() == {"revision": 4}


async def test_removing_the_floor_leaves_no_file(
    hass: HomeAssistant,
    hass_client,
    hass_storage,
    entry: MockConfigEntry,
    config_dir: Path,
) -> None:
    client = await hass_client()
    await _upload(client, entry.entry_id, "day", png(8, 4))
    await hass.async_block_till_done()
    key = pictures.storage_key(entry.entry_id)
    assert key in hass_storage

    assert await hass.config_entries.async_remove(entry.entry_id)
    await hass.async_block_till_done()
    assert key not in hass_storage
    # It was the last entry: the empty folders go as well.
    assert not (config_dir / "silly_walks").exists()


async def test_an_upload_that_waited_for_the_removal_writes_nothing(
    hass: HomeAssistant,
    hass_storage,
    entry: MockConfigEntry,
    config_dir: Path,
) -> None:
    lock = pictures._locks(hass).setdefault(entry.entry_id, asyncio.Lock())
    await lock.acquire()
    remove = hass.async_create_task(
        pictures.async_remove_entry(hass, entry.entry_id, True)
    )
    save = hass.async_create_task(
        pictures.async_save_picture(hass, entry.entry_id, "day", png(8, 4))
    )
    await asyncio.sleep(0)
    lock.release()
    await remove
    with pytest.raises(pictures.PictureError):
        await save
    assert not _folder(config_dir, entry.entry_id).exists()
    assert pictures.storage_key(entry.entry_id) not in hass_storage


async def test_a_closed_connection_leaves_no_listener(
    hass: HomeAssistant, hass_ws_client, entry: MockConfigEntry
) -> None:
    release = asyncio.Event()
    real = pictures.async_load

    async def slow(hass_: HomeAssistant, entry_id: str) -> None:
        await release.wait()
        await real(hass_, entry_id)

    ws = await hass_ws_client(hass)
    with patch.object(pictures, "async_load", slow):
        await ws.send_json_auto_id(
            {"type": pictures.COMMAND_PICTURE, "entry_id": entry.entry_id}
        )
        await asyncio.sleep(0.05)
        await ws.close()
        await asyncio.sleep(0.05)
        release.set()
        await hass.async_block_till_done()
    assert pictures.signal(entry.entry_id) not in hass.data.get("dispatcher", {})


async def test_removing_one_floor_keeps_the_folders_of_others(
    hass: HomeAssistant, hass_client, entry: MockConfigEntry, config_dir: Path
) -> None:
    client = await hass_client()
    rooms = MockConfigEntry(domain=DOMAIN, data={CONF_ENTRY_TYPE: ENTRY_ROOMS})
    rooms.add_to_hass(hass)
    await _upload(client, entry.entry_id, "day", png(8, 4))
    recordings = config_dir / "silly_walks" / "recordings"
    recordings.mkdir()

    assert await hass.config_entries.async_remove(entry.entry_id)
    await hass.async_block_till_done()
    assert not _folder(config_dir, entry.entry_id).exists()
    assert (config_dir / "silly_walks" / "pictures").exists()

    assert await hass.config_entries.async_remove(rooms.entry_id)
    await hass.async_block_till_done()
    assert not (config_dir / "silly_walks" / "pictures").exists()
    # Recordings are not pictures: the folder above stays.
    assert recordings.exists()


# --- no reload, the signal, privacy ------------------------------------------


async def test_uploading_does_not_reload_the_entry(
    hass: HomeAssistant, hass_client, entry: MockConfigEntry
) -> None:
    client = await hass_client()
    coordinator = entry.runtime_data.coordinator
    data, options = dict(entry.data), dict(entry.options)
    with patch.object(hass.config_entries, "async_reload") as reload:
        await _upload(client, entry.entry_id, "day", png(8, 4))
        await _upload(client, entry.entry_id, "night", png(8, 4))
        assert (await client.delete(_url(entry.entry_id))).status == 204
        await hass.async_block_till_done()
    reload.assert_not_called()
    assert entry.runtime_data.coordinator is coordinator
    assert dict(entry.data) == data
    assert dict(entry.options) == options


async def test_every_change_sends_the_signal(
    hass: HomeAssistant, hass_client, entry: MockConfigEntry
) -> None:
    calls: list[None] = []
    async_dispatcher_connect(
        hass, f"silly_walks_picture_{entry.entry_id}", lambda: calls.append(None)
    )
    client = await hass_client()
    await _upload(client, entry.entry_id, "day", png(8, 4))
    await _upload(client, entry.entry_id, "night", png(8, 4))
    await _upload(client, entry.entry_id, "night", png(8, 8), 400)
    await client.delete(_url(entry.entry_id))
    await hass.async_block_till_done()
    assert len(calls) == 3


async def test_nothing_of_a_picture_in_diagnostics_or_logs(
    hass: HomeAssistant,
    hass_client,
    entry: MockConfigEntry,
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG, logger="custom_components.silly_walks")
    client = await hass_client()
    await _upload(client, entry.entry_id, "day", png(1234, 617, pixels=False))
    await _upload(client, entry.entry_id, "night", png(1234, 617, pixels=False))
    await client.delete(_url(entry.entry_id))
    await _upload(client, entry.entry_id, "day", png(1234, 617, pixels=False))

    dumped = json.dumps(
        await get_diagnostics_for_config_entry(hass, hass_client, entry)
    ).lower()
    # Timestamps ("since": 8888944.801234) can contain the digits by chance, so
    # the size is only looked for as a whole number, not inside a longer one.
    for leaked in ("picture", "day.png"):
        assert leaked not in dumped
    for size in ("1234", "617"):
        assert not re.search(rf"(?<![\d.]){size}(?![\d.])", dumped)
    ours = [
        record.getMessage().lower()
        for record in caplog.records
        if record.name.startswith("custom_components.silly_walks")
    ]
    assert not [
        line
        for line in ours
        if "picture" in line or re.search(r"(?<![\d.])1234(?![\d.])", line)
    ]


# --- the commands of card and page (ADR-0013, 2/6) -----------------------------

POINTS = [
    {"picture": [0.1, 0.1], "plan": [0.0, 0.0]},
    {"picture": [0.9, 0.4], "plan": [8.0, 3.0]},
]
NOTHING = {"day": None, "night": None, "points": None}


async def _subscribe(ws, entry_id: str) -> int:
    await ws.send_json_auto_id({"type": "silly_walks/picture", "entry_id": entry_id})
    result = await ws.receive_json()
    assert result["success"], result
    return result["id"]


async def _event(ws, msg_id: int) -> dict:
    msg = await ws.receive_json()
    assert msg["id"] == msg_id and msg["type"] == "event", msg
    return msg["event"]


async def _align(ws, entry_id: str, points) -> dict:
    await ws.send_json_auto_id(
        {"type": "silly_walks/picture/align", "entry_id": entry_id, "points": points}
    )
    return await ws.receive_json()


async def test_subscription_follows_upload_align_and_delete(
    hass: HomeAssistant,
    hass_client,
    hass_client_no_auth,
    hass_ws_client,
    entry: MockConfigEntry,
) -> None:
    ws = await hass_ws_client(hass)
    msg_id = await _subscribe(ws, entry.entry_id)
    assert await _event(ws, msg_id) == NOTHING

    client = await hass_client()
    picture = png(8, 4)
    await _upload(client, entry.entry_id, "day", picture)
    first = await _event(ws, msg_id)
    assert first["night"] is None and first["points"] is None
    assert first["day"]["width"] == 8 and first["day"]["height"] == 4
    # A signed address loads without a header.
    response = await (await hass_client_no_auth()).get(first["day"]["url"])
    assert response.status == 200
    assert await response.read() == picture

    await _upload(client, entry.entry_id, "night", png(16, 8))
    second = await _event(ws, msg_id)
    assert second["night"]["width"] == 16
    night = await (await hass_client_no_auth()).get(second["night"]["url"])
    assert night.status == 200

    # The signal is sent before the result; either may arrive first.
    await ws.send_json_auto_id(
        {
            "type": "silly_walks/picture/align",
            "entry_id": entry.entry_id,
            "points": POINTS,
        }
    )
    messages = [await ws.receive_json(), await ws.receive_json()]
    assert sorted(m["type"] for m in messages) == ["event", "result"]
    assert all(m["success"] for m in messages if m["type"] == "result")
    assert (
        next(m for m in messages if m["type"] == "event")["event"]["points"] == POINTS
    )

    # A replaced picture has a new address; the points stay for the same ratio.
    await _upload(client, entry.entry_id, "day", png(8, 4))
    third = await _event(ws, msg_id)
    assert third["day"]["url"] != second["day"]["url"]
    assert third["points"] == POINTS

    # Another ratio: the night does not fit and the points are gone.
    await _upload(client, entry.entry_id, "day", png(8, 8))
    fourth = await _event(ws, msg_id)
    assert fourth["night"] is None and fourth["points"] is None

    assert (await client.delete(_url(entry.entry_id))).status == 204
    assert await _event(ws, msg_id) == NOTHING


async def test_subscription_of_unknown_and_unreadable_floors(
    hass: HomeAssistant,
    hass_ws_client,
    hass_admin_user: MockUser,
    entry: MockConfigEntry,
) -> None:
    ws = await hass_ws_client(hass)
    await ws.send_json_auto_id({"type": "silly_walks/picture", "entry_id": "nope"})
    assert (await ws.receive_json())["error"]["code"] == "not_found"

    hass_admin_user.groups = []
    hass_admin_user.invalidate_cache()
    await ws.send_json_auto_id(
        {"type": "silly_walks/picture", "entry_id": entry.entry_id}
    )
    assert (await ws.receive_json())["error"]["code"] == "unauthorized"


async def test_subscription_sends_nothing_after_the_right_is_gone(
    hass: HomeAssistant,
    hass_ws_client,
    hass_admin_user: MockUser,
    entry: MockConfigEntry,
) -> None:
    ws = await hass_ws_client(hass)
    msg_id = await _subscribe(ws, entry.entry_id)
    await _event(ws, msg_id)
    hass_admin_user.groups = []
    hass_admin_user.invalidate_cache()
    await pictures.async_delete_pictures(hass, entry.entry_id)
    await hass.async_block_till_done()
    # Only the pong comes back: no picture event for a user who may not read.
    await ws.send_json_auto_id({"type": "ping"})
    assert (await ws.receive_json())["type"] == "pong"


async def test_align_is_for_admins_only(
    hass: HomeAssistant,
    hass_client,
    hass_ws_client,
    hass_read_only_access_token: str,
    entry: MockConfigEntry,
) -> None:
    await _upload(await hass_client(), entry.entry_id, "day", png(8, 4))
    reader = await hass_ws_client(hass, hass_read_only_access_token)
    result = await _align(reader, entry.entry_id, POINTS)
    assert result["error"]["code"] == "unauthorized"
    stored = await pictures.picture_store(hass, entry.entry_id).async_load()
    assert "points" not in stored


async def test_align_keeps_the_points_and_reloads_nothing(
    hass: HomeAssistant, hass_client, hass_ws_client, entry: MockConfigEntry
) -> None:
    await _upload(await hass_client(), entry.entry_id, "day", png(8, 4))
    ws = await hass_ws_client(hass)
    with patch.object(hass.config_entries, "async_reload") as reload:
        assert (await _align(ws, entry.entry_id, POINTS))["success"]
    reload.assert_not_called()
    assert entry.state.value == "loaded"
    stored = await pictures.picture_store(hass, entry.entry_id).async_load()
    assert stored["points"] == POINTS
    assert "points" not in json.dumps({**entry.data, **entry.options})


@pytest.mark.parametrize(
    "points",
    [
        "no",
        [],
        POINTS[:1],
        [*POINTS, POINTS[0]],
        [POINTS[0], {"picture": [0.5, 0.2]}],
        [POINTS[0], {"picture": [0.5, 0.2], "plan": [3, 3], "extra": 1}],
        [POINTS[0], {"picture": [0.5], "plan": [3, 3]}],
        [POINTS[0], {"picture": [0.5, 0.2], "plan": ["3", 3]}],
        [POINTS[0], {"picture": [True, 0.2], "plan": [3, 3]}],
        # u beyond the width, v beyond height/width (0.5 for 8x4), negative.
        [POINTS[0], {"picture": [1.01, 0.2], "plan": [3, 3]}],
        [POINTS[0], {"picture": [0.5, 0.51], "plan": [3, 3]}],
        [POINTS[0], {"picture": [-0.1, 0.2], "plan": [3, 3]}],
        [POINTS[0], {"picture": [0.5, 0.2], "plan": [1000.5, 3]}],
        [POINTS[0], {"picture": [0.5, 0.2], "plan": [3, -1000.5]}],
        # Picture points closer than 0.05; plan points closer than 0.5 m.
        [POINTS[0], {"picture": [0.13, 0.13], "plan": [3, 3]}],
        [POINTS[0], {"picture": [0.5, 0.2], "plan": [0.3, 0.3]}],
    ],
)
async def test_align_rejects(
    hass: HomeAssistant,
    hass_client,
    hass_ws_client,
    entry: MockConfigEntry,
    points,
) -> None:
    await _upload(await hass_client(), entry.entry_id, "day", png(8, 4))
    ws = await hass_ws_client(hass)
    with patch.object(hass.config_entries, "async_reload") as reload:
        result = await _align(ws, entry.entry_id, points)
    assert not result["success"], result
    reload.assert_not_called()
    stored = await pictures.picture_store(hass, entry.entry_id).async_load()
    assert "points" not in stored


@pytest.mark.parametrize("bad", [float("inf"), float("-inf"), float("nan")])
def test_points_must_be_finite(bad: float) -> None:
    # JSON cannot carry these over the WebSocket; the check still refuses them.
    for points in (
        [POINTS[0], {"picture": [0.5, 0.2], "plan": [bad, 3]}],
        [POINTS[0], {"picture": [bad, 0.2], "plan": [3, 3]}],
    ):
        with pytest.raises(ValueError):
            pictures.check_points(points, 8, 4)


async def test_align_edges_are_allowed(
    hass: HomeAssistant, hass_client, hass_ws_client, entry: MockConfigEntry
) -> None:
    await _upload(await hass_client(), entry.entry_id, "day", png(8, 4))
    ws = await hass_ws_client(hass)
    edges = [
        {"picture": [0, 0], "plan": [-1000, -1000]},
        {"picture": [1, 0.5], "plan": [1000, 1000]},
    ]
    assert (await _align(ws, entry.entry_id, edges))["success"]


async def test_align_needs_a_picture_and_a_floor(
    hass: HomeAssistant, hass_ws_client, entry: MockConfigEntry
) -> None:
    ws = await hass_ws_client(hass)
    assert (await _align(ws, entry.entry_id, POINTS))["error"]["code"] == "not_found"
    assert (await _align(ws, "nope", POINTS))["error"]["code"] == "not_found"
