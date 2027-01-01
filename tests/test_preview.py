"""The trial of the last 24 hours, `silly_walks/room/preview` (ADR-0012).

The home, its areas and its entities are invented.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import entity_registry as er
from homeassistant.setup import async_setup_component
from pytest_homeassistant_custom_component.components.recorder.common import (
    async_wait_recording_done,
)

from custom_components.silly_walks import setup_commands
from custom_components.silly_walks.const import DOMAIN

from .test_coordinator import _setup
from .test_model import _box, floor, room, sensor

PREVIEW = f"{DOMAIN}/room/preview"
NOW = datetime(2027, 1, 1, 12, 0, tzinfo=UTC)
DAY = 24 * 3600.0
MINUTE = 60.0


@pytest.fixture(autouse=True)
def auto_enable_custom_integrations(recorder_mock, enable_custom_integrations) -> None:
    """The recorder must be set up before `hass`."""


@pytest.fixture(autouse=True)
async def component(hass: HomeAssistant) -> None:
    assert await async_setup_component(hass, DOMAIN, {})


@pytest.fixture
def kitchen(hass: HomeAssistant) -> str:
    return ar.async_get(hass).async_create("Kitchen").id


async def _call(client, message: dict[str, Any]) -> dict[str, Any]:
    await client.send_json_auto_id(message)
    return await client.receive_json()


def _signal(entity_id: str, role: str = "present", minutes: int = 5) -> dict[str, Any]:
    return {"entity_id": entity_id, "role": role, "minutes": minutes}


async def _record(
    hass: HomeAssistant, freezer, history: list[tuple[float, str, str]]
) -> None:
    """Set states at minutes before now (oldest first), then go back to now."""
    for minutes_ago, entity_id, state in history:
        freezer.move_to(NOW - timedelta(minutes=minutes_ago))
        hass.states.async_set(entity_id, state)
        await async_wait_recording_done(hass)
    freezer.move_to(NOW)


def _rooms_entry(hass: HomeAssistant):
    return hass.config_entries.async_entry_for_domain_unique_id(
        DOMAIN, "silly_walks_rooms"
    )


async def test_motion_and_a_holding_light(
    hass: HomeAssistant, hass_ws_client, freezer, kitchen
) -> None:
    client = await hass_ws_client(hass)
    await _record(
        hass,
        freezer,
        [
            (30 * 60, "binary_sensor.kitchen_motion", "off"),
            (30 * 60, "light.kitchen_light", "off"),
            (180, "binary_sensor.kitchen_motion", "on"),
            (175, "light.kitchen_light", "on"),
            (170, "binary_sensor.kitchen_motion", "off"),
            (150, "light.kitchen_light", "off"),
        ],
    )
    hass.states.async_set(
        "binary_sensor.kitchen_motion", "off", {"device_class": "motion"}
    )
    hass.states.async_set("light.kitchen_light", "off")

    answer = await _call(
        client,
        {
            "type": PREVIEW,
            "area_id": kitchen,
            "signals": [
                _signal("binary_sensor.kitchen_motion"),
                _signal("light.kitchen_light", "holds", 0),
            ],
        },
    )

    assert answer["success"], answer
    result = answer["result"]
    end = NOW.timestamp()
    assert result["end"] == end
    assert result["start"] == end - DAY
    assert result["segments"] == [
        {"from": end - DAY, "to": end - 180 * MINUTE, "state": "empty"},
        {"from": end - 180 * MINUTE, "to": end - 150 * MINUTE, "state": "occupied"},
        {"from": end - 150 * MINUTE, "to": end, "state": "empty"},
    ]
    assert "binary_sensor" not in str(result)
    # Nothing is stored.
    assert _rooms_entry(hass) is None


async def test_the_state_at_start_counts(
    hass: HomeAssistant, hass_ws_client, freezer, kitchen
) -> None:
    client = await hass_ws_client(hass)
    await _record(
        hass,
        freezer,
        [
            (25 * 60, "binary_sensor.kitchen_motion", "on"),
            (24 * 60 - 10, "binary_sensor.kitchen_motion", "off"),
        ],
    )
    hass.states.async_set(
        "binary_sensor.kitchen_motion", "off", {"device_class": "motion"}
    )

    answer = await _call(
        client,
        {
            "type": PREVIEW,
            "area_id": kitchen,
            "signals": [_signal("binary_sensor.kitchen_motion")],
        },
    )

    segments = answer["result"]["segments"]
    start = answer["result"]["start"]
    assert segments[0] == {
        "from": start,
        "to": start + 15 * MINUTE,
        "state": "occupied",
    }
    assert segments[-1]["state"] == "empty"


async def test_unsaved_signals_change_the_answer(
    hass: HomeAssistant, hass_ws_client, freezer, kitchen
) -> None:
    client = await hass_ws_client(hass)
    await _record(
        hass,
        freezer,
        [
            (30 * 60, "binary_sensor.kitchen_motion", "off"),
            (60, "binary_sensor.kitchen_motion", "on"),
            (50, "binary_sensor.kitchen_motion", "off"),
        ],
    )
    hass.states.async_set(
        "binary_sensor.kitchen_motion", "off", {"device_class": "motion"}
    )

    def message(minutes: int) -> dict[str, Any]:
        return {
            "type": PREVIEW,
            "area_id": kitchen,
            "signals": [_signal("binary_sensor.kitchen_motion", minutes=minutes)],
        }

    short = (await _call(client, message(5)))["result"]["segments"]
    long = (await _call(client, message(30)))["result"]["segments"]

    assert short[1]["to"] - short[1]["from"] == 15 * MINUTE
    assert long[1]["to"] - long[1]["from"] == 40 * MINUTE
    assert _rooms_entry(hass) is None


async def test_an_entity_without_history_is_unknown(
    hass: HomeAssistant, hass_ws_client, kitchen
) -> None:
    # Registered but never in a state: the recorder has nothing of it.
    er.async_get(hass).async_get_or_create(
        "binary_sensor",
        "test",
        "kitchen_motion",
        suggested_object_id="kitchen_motion",
        original_device_class="motion",
    )
    client = await hass_ws_client(hass)

    answer = await _call(
        client,
        {
            "type": PREVIEW,
            "area_id": kitchen,
            "signals": [_signal("binary_sensor.kitchen_motion")],
        },
    )

    assert answer["success"], answer
    result = answer["result"]
    assert result["segments"] == [
        {"from": result["start"], "to": result["end"], "state": "unknown"}
    ]


async def test_no_recorder(
    hass: HomeAssistant, hass_ws_client, kitchen, monkeypatch
) -> None:
    monkeypatch.setattr(setup_commands, "recorder_loaded", lambda _hass: False)
    hass.states.async_set(
        "binary_sensor.kitchen_motion", "off", {"device_class": "motion"}
    )
    client = await hass_ws_client(hass)

    answer = await _call(
        client,
        {
            "type": PREVIEW,
            "area_id": kitchen,
            "signals": [_signal("binary_sensor.kitchen_motion")],
        },
    )

    assert answer["error"]["code"] == "no_recorder"


async def test_has_sensor(hass: HomeAssistant, hass_ws_client, mock_upstream) -> None:
    study = ar.async_get(hass).async_create("Study").id
    hass.states.async_set(
        "binary_sensor.study_motion", "off", {"device_class": "motion"}
    )
    top = floor(
        hass,
        sensor("study", "Study"),
        room("study_room", "Study", [_box(0.0, 0.0, 3.0, 3.0)]),
    )
    await _setup(hass, top)
    client = await hass_ws_client(hass)

    answer = await _call(
        client,
        {
            "type": PREVIEW,
            "area_id": study,
            "signals": [_signal("binary_sensor.study_motion")],
        },
    )

    assert answer["error"]["code"] == "has_sensor"


@pytest.mark.parametrize(
    "signals",
    [
        [_signal("sensor.temperature")],
        [{"entity_id": "binary_sensor.kitchen_motion", "role": "boss", "minutes": 5}],
        [_signal("binary_sensor.kitchen_motion", minutes=-1)],
        [
            _signal("binary_sensor.kitchen_motion"),
            _signal("binary_sensor.kitchen_motion"),
        ],
        ["binary_sensor.kitchen_motion"],
    ],
)
async def test_invalid_signals(
    hass: HomeAssistant, hass_ws_client, kitchen, signals: list[Any]
) -> None:
    hass.states.async_set(
        "binary_sensor.kitchen_motion", "off", {"device_class": "motion"}
    )
    hass.states.async_set("sensor.temperature", "20")
    client = await hass_ws_client(hass)

    answer = await _call(
        client, {"type": PREVIEW, "area_id": kitchen, "signals": signals}
    )

    assert answer["error"]["code"] == "invalid_format"


async def test_unknown_area(hass: HomeAssistant, hass_ws_client) -> None:
    client = await hass_ws_client(hass)
    answer = await _call(client, {"type": PREVIEW, "area_id": "nowhere", "signals": []})
    assert answer["error"]["code"] == "not_found"


async def test_not_admin(
    hass: HomeAssistant, hass_ws_client, hass_admin_user, kitchen
) -> None:
    hass_admin_user.groups = []
    hass_admin_user.invalidate_cache()
    client = await hass_ws_client(hass)

    answer = await _call(client, {"type": PREVIEW, "area_id": kitchen, "signals": []})

    assert answer["error"]["code"] == "unauthorized"
    assert _rooms_entry(hass) is None
