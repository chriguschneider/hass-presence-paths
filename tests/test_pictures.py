"""The picture of a floor: storage, upload and delivery (ADR-0013).

The pictures are synthetic: a header with a size and, for the round trip, a
tiny valid PNG. No real floor plan is in this repo.
"""

from __future__ import annotations

import json
import logging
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
    other = MockConfigEntry(domain="other_domain")
    other.add_to_hass(hass)
    client = await hass_client()
    for entry_id in ("nope", "../../secrets", rooms.entry_id, other.entry_id):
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
    for leaked in ("picture", "1234", "617", "day.png"):
        assert leaked not in dumped
    ours = [
        record.getMessage().lower()
        for record in caplog.records
        if record.name.startswith("custom_components.silly_walks")
    ]
    assert not [line for line in ours if "picture" in line or "1234" in line]
