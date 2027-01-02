"""The last 24 hours of the home, a person or a room, `silly_walks/timeline`.

People, rooms and states are invented.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.setup import async_setup_component
from pytest_homeassistant_custom_component.components.recorder.common import (
    async_wait_recording_done,
)

from custom_components.silly_walks import timeline
from custom_components.silly_walks.const import DOMAIN

from .test_coordinator import _setup as _setup_floor
from .test_household_entities import (
    ALEX,
    ALEX_STATUS,
    HOME_STATUS,
    _person,
)
from .test_household_entities import _start as _start_household
from .test_model import _box, floor, room, sensor
from .test_signal_rooms import _area, _entry, _signal, _subentry_id
from .test_signal_rooms import _room as _signal_room
from .test_signal_rooms import _start as _start_rooms

TIMELINE = f"{DOMAIN}/timeline"
NOW = datetime(2027, 1, 1, 12, 0, tzinfo=UTC)
END = NOW.timestamp()
START = END - 24 * 3600.0
MINUTE = 60.0


@pytest.fixture(autouse=True)
def auto_enable_custom_integrations(recorder_mock, enable_custom_integrations) -> None:
    """The recorder must be set up before `hass`."""


@pytest.fixture(autouse=True)
def config_dir(hass: HomeAssistant, tmp_path: Path) -> Path:
    hass.config.config_dir = str(tmp_path)
    return tmp_path


@pytest.fixture(autouse=True)
async def component(hass: HomeAssistant, freezer) -> None:
    freezer.move_to(NOW)
    assert await async_setup_component(hass, DOMAIN, {})


async def _call(client, **fields: Any) -> dict[str, Any]:
    await client.send_json_auto_id({"type": TIMELINE, **fields})
    return await client.receive_json()


async def _record(
    hass: HomeAssistant, freezer, entity_id: str, history: list[tuple[float, str]]
) -> None:
    """Set states at minutes before now (oldest first), then go back to now."""
    for minutes_ago, state in history:
        freezer.move_to(NOW - timedelta(minutes=minutes_ago))
        hass.states.async_set(entity_id, state)
        await async_wait_recording_done(hass)
    freezer.move_to(NOW)
    await async_wait_recording_done(hass)


def _seg(low: float, high: float, state: str) -> dict[str, Any]:
    return {"from": low, "to": high, "state": state}


async def test_home(hass: HomeAssistant, hass_ws_client, freezer) -> None:
    await _start_household(hass, _person(ALEX, "Alex"))
    # The entity existed for the whole day, but said nothing before 10 hours ago.
    await _record(
        hass,
        freezer,
        HOME_STATUS,
        [
            (600, "home"),
            (500, "home"),
            (400, "asleep"),
            (300, "unavailable"),
            (290, "unknown"),
            (200, "away"),
            (100, "holidays"),
            (50, "nonsense"),
        ],
    )
    client = await hass_ws_client(hass)

    answer = await _call(client, kind="home")

    assert answer["success"], answer
    result = answer["result"]
    assert (result["start"], result["end"]) == (START, END)
    assert result["segments"] == [
        _seg(START, END - 600 * MINUTE, "unknown"),
        _seg(END - 600 * MINUTE, END - 400 * MINUTE, "home"),
        _seg(END - 400 * MINUTE, END - 300 * MINUTE, "asleep"),
        _seg(END - 300 * MINUTE, END - 200 * MINUTE, "unknown"),
        _seg(END - 200 * MINUTE, END - 100 * MINUTE, "away"),
        _seg(END - 100 * MINUTE, END - 50 * MINUTE, "holidays"),
        _seg(END - 50 * MINUTE, END, "unknown"),
    ]
    assert "sensor." not in str(result)


async def test_person(hass: HomeAssistant, hass_ws_client, freezer) -> None:
    # Set up two days ago, so the entity's own first state is before the window.
    freezer.move_to(NOW - timedelta(days=2))
    entry = await _start_household(hass, _person(ALEX, "Alex"))
    freezer.move_to(NOW)
    alex = next(iter(entry.subentries))
    await _record(
        hass, freezer, ALEX_STATUS, [(1500, "home"), (900, "asleep"), (60, "away")]
    )
    client = await hass_ws_client(hass)

    answer = await _call(client, kind="person", subject=alex)

    assert answer["success"], answer
    assert answer["result"]["segments"] == [
        _seg(START, END - 900 * MINUTE, "home"),
        _seg(END - 900 * MINUTE, END - 60 * MINUTE, "asleep"),
        _seg(END - 60 * MINUTE, END, "away"),
    ]
    assert "sensor." not in str(answer)


async def test_the_state_at_start_counts(
    hass: HomeAssistant, hass_ws_client, freezer
) -> None:
    # Set up two days ago, so the entity's own first state is before the window.
    freezer.move_to(NOW - timedelta(days=2))
    await _start_household(hass, _person(ALEX, "Alex"))
    freezer.move_to(NOW)
    await _record(hass, freezer, HOME_STATUS, [(1500, "away"), (1200, "home")])
    client = await hass_ws_client(hass)

    segments = (await _call(client, kind="home"))["result"]["segments"]

    assert segments == [
        _seg(START, END - 1200 * MINUTE, "away"),
        _seg(END - 1200 * MINUTE, END, "home"),
    ]


async def test_a_signal_room_by_its_area(
    hass: HomeAssistant, hass_ws_client, freezer
) -> None:
    area = _area(hass, "Kitchen")
    entry = _entry(
        hass, _signal_room(area, "Kitchen", _signal("binary_sensor.kitchen_motion"))
    )
    await _start_rooms(hass, entry)
    entity_id = er.async_get(hass).async_get_entity_id(
        "binary_sensor", DOMAIN, f"{_subentry_id(entry, area)}_occupied"
    )
    assert entity_id is not None
    await _record(
        hass,
        freezer,
        entity_id,
        [(300, "off"), (200, "on"), (150, "unavailable"), (100, "on"), (50, "off")],
    )
    client = await hass_ws_client(hass)

    answer = await _call(client, kind="room", subject=area)

    assert answer["success"], answer
    assert answer["result"]["segments"] == [
        _seg(START, END - 300 * MINUTE, "unknown"),
        _seg(END - 300 * MINUTE, END - 200 * MINUTE, "empty"),
        _seg(END - 200 * MINUTE, END - 150 * MINUTE, "occupied"),
        _seg(END - 150 * MINUTE, END - 100 * MINUTE, "unknown"),
        _seg(END - 100 * MINUTE, END - 50 * MINUTE, "occupied"),
        _seg(END - 50 * MINUTE, END, "empty"),
    ]
    assert "binary_sensor" not in str(answer)


async def test_a_floor_and_a_drawn_room_by_their_ids(
    hass: HomeAssistant, hass_ws_client, freezer, mock_upstream
) -> None:
    top = floor(
        hass,
        sensor("study", "Study"),
        room("study_room", "Study", [_box(0.0, 0.0, 3.0, 3.0)]),
    )
    await _setup_floor(hass, top)
    registry = er.async_get(hass)
    client = await hass_ws_client(hass)
    ids = [top.entry_id, *top.subentries]
    for subject in ids:
        entity_id = registry.async_get_entity_id(
            "binary_sensor", DOMAIN, f"{subject}_occupied"
        )
        if entity_id is None:
            continue
        await _record(hass, freezer, entity_id, [(60, "on")])
        answer = await _call(client, kind="room", subject=subject)
        assert answer["success"], answer
        assert answer["result"]["segments"][-1] == _seg(
            END - 60 * MINUTE, END, "occupied"
        )
        assert answer["result"]["segments"][0]["state"] == "unknown"


async def test_an_entity_without_history_is_unknown(
    hass: HomeAssistant, hass_ws_client
) -> None:
    await _start_household(hass, _person(ALEX, "Alex"))
    hass.states.async_remove(HOME_STATUS)
    await async_wait_recording_done(hass)
    client = await hass_ws_client(hass)

    result = (await _call(client, kind="home"))["result"]

    assert result["segments"][0]["from"] == START
    assert result["segments"][-1]["to"] == END


async def test_not_found(hass: HomeAssistant, hass_ws_client) -> None:
    client = await hass_ws_client(hass)
    # No household at all.
    assert (await _call(client, kind="home"))["error"]["code"] == "not_found"
    assert (await _call(client, kind="room", subject="nowhere"))["error"]["code"] == (
        "not_found"
    )
    assert (await _call(client, kind="room"))["error"]["code"] == "not_found"

    await _start_household(hass, _person(ALEX, "Alex"))
    assert (await _call(client, kind="person", subject="nobody"))["error"]["code"] == (
        "not_found"
    )
    assert (await _call(client, kind="person"))["error"]["code"] == "not_found"


async def test_not_found_without_an_entity(hass: HomeAssistant, hass_ws_client) -> None:
    entry = await _start_household(hass, _person(ALEX, "Alex"))
    registry = er.async_get(hass)
    alex = next(iter(entry.subentries))
    entity_id = registry.async_get_entity_id("sensor", DOMAIN, f"{alex}_status")
    assert entity_id is not None
    registry.async_remove(entity_id)
    client = await hass_ws_client(hass)

    assert (await _call(client, kind="person", subject=alex))["error"]["code"] == (
        "not_found"
    )


async def test_invalid_kind(hass: HomeAssistant, hass_ws_client) -> None:
    client = await hass_ws_client(hass)
    assert (await _call(client, kind="garden"))["error"]["code"] == "invalid_format"


async def test_no_recorder(
    hass: HomeAssistant, hass_ws_client, monkeypatch: pytest.MonkeyPatch
) -> None:
    await _start_household(hass, _person(ALEX, "Alex"))
    monkeypatch.setattr(timeline, "recorder_loaded", lambda _hass: False)
    client = await hass_ws_client(hass)

    assert (await _call(client, kind="home"))["error"]["code"] == "no_recorder"


async def test_a_user_without_the_right(
    hass: HomeAssistant, hass_ws_client, hass_admin_user
) -> None:
    await _start_household(hass, _person(ALEX, "Alex"))
    hass_admin_user.groups = []
    hass_admin_user.invalidate_cache()
    client = await hass_ws_client(hass)

    assert (await _call(client, kind="home"))["error"]["code"] == "unauthorized"


async def test_a_user_without_the_right_is_no_admin_only_rule(
    hass: HomeAssistant, hass_ws_client, hass_read_only_access_token: str
) -> None:
    """Not for admins only: a reader of the entity may ask."""
    await _start_household(hass, _person(ALEX, "Alex"))
    client = await hass_ws_client(hass, hass_read_only_access_token)

    answer = await _call(client, kind="home")

    assert answer["success"], answer
