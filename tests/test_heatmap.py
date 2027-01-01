"""The opt-in heat map of a floor: option, storage, button, WebSocket (#56).

Alex walks through an invented study; the heat map collects sums per cell
only while the floor's option is on (ADR-0007).
"""

from __future__ import annotations

import json
from collections.abc import Iterator
from datetime import datetime
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.config_entries import SOURCE_RECONFIGURE
from homeassistant.const import (
    CONF_NAME,
    EVENT_HOMEASSISTANT_STOP,
    EntityCategory,
    Platform,
)
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util
from pytest_homeassistant_custom_component.common import MockConfigEntry, MockUser
from pytest_homeassistant_custom_component.components.diagnostics import (
    get_diagnostics_for_config_entry,
)

from custom_components.silly_walks.const import (
    CONF_DX,
    CONF_HEADING,
    CONF_HEAT_MAP,
    CONF_IGNORE,
    CONF_ROOMS,
    CONF_X,
    CONF_X_FROM,
    CONF_X_TO,
    CONF_Y_FROM,
    CONF_Y_TO,
    DOMAIN,
    SUBENTRY_SENSOR,
)
from custom_components.silly_walks.coordinator import (
    IntegrationCoordinator,
    heat_map_storage_key,
    storage_key,
)
from custom_components.silly_walks.sources.shelly import DeviceInfo

from .conftest import FakeUpstream
from .test_coordinator import AT_DESK, AWAY, _desk, _run, _setup, _study, whole_second
from .test_model import _box, room

# A date nobody would mistake for today, to find it in a dump.
OLD_SINCE = "2026-03-14"


def _floor(hass: HomeAssistant, heat_map: bool = True) -> MockConfigEntry:
    return _study(hass, _desk(), **({CONF_HEAT_MAP: True} if heat_map else {}))


def _today() -> str:
    return dt_util.now().date().isoformat()


def _saved(hass_storage: dict[str, Any], entry: MockConfigEntry) -> dict[str, Any]:
    return hass_storage[heat_map_storage_key(entry)]["data"]


def _button(hass: HomeAssistant, entry: MockConfigEntry) -> str | None:
    return er.async_get(hass).async_get_entity_id(
        Platform.BUTTON, DOMAIN, f"{entry.entry_id}_delete_heat_map"
    )


def _store_heat_map(
    hass_storage: dict[str, Any], entry: MockConfigEntry, data: dict[str, Any]
) -> None:
    key = heat_map_storage_key(entry)
    hass_storage[key] = {"version": 1, "minor_version": 1, "key": key, "data": data}


async def _walk(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, upstream: FakeUpstream
) -> None:
    """Alex sits at the desk, then walks away from it."""
    await _run(hass, freezer, 5, upstream, AT_DESK)
    await _run(hass, freezer, 3, upstream, AWAY)


async def test_off_by_default_and_nothing_written(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    hass_storage: dict[str, Any],
    mock_upstream: FakeUpstream,
) -> None:
    entry = _floor(hass, heat_map=False)
    coordinator = await _setup(hass, entry)
    assert coordinator.heat_map is None
    assert _button(hass, entry) is None

    await _walk(hass, freezer, mock_upstream)
    await _run(hass, freezer, 3600, every=60)
    hass.bus.async_fire(EVENT_HOMEASSISTANT_STOP)
    await hass.async_block_till_done()
    assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()

    assert heat_map_storage_key(entry) not in hass_storage
    # The floor's own snapshot is still written.
    assert storage_key(entry) in hass_storage


async def test_collected_and_stored_when_on(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    hass_storage: dict[str, Any],
    mock_upstream: FakeUpstream,
) -> None:
    freezer.move_to(whole_second())
    entry = _floor(hass)
    coordinator = await _setup(hass, entry)
    assert coordinator.heat_map is not None
    assert coordinator.heat_map_since == _today()

    await _walk(hass, freezer, mock_upstream)
    assert coordinator.heat_map.cell_count > 0
    assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()

    saved = _saved(hass_storage, entry)
    assert set(saved) == {"since", "map"}
    assert saved["since"] == _today()
    assert saved["map"] == coordinator.heat_map.snapshot()
    assert sum(stay for stay, _walks in saved["map"]["cells"].values()) > 0
    assert sum(walks for _stay, walks in saved["map"]["cells"].values()) > 0
    # Sums per cell: no position, no time.
    raw = json.dumps(saved)
    for value in (*AT_DESK, *AWAY):
        assert str(value) not in raw
    assert str(int(dt_util.utcnow().timestamp())) not in raw


async def test_restored_after_a_reload(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    hass_storage: dict[str, Any],
    mock_upstream: FakeUpstream,
) -> None:
    entry = _floor(hass)
    _store_heat_map(hass_storage, entry, {"since": OLD_SINCE, "map": {}})
    coordinator = await _setup(hass, entry)
    assert coordinator.heat_map_since == OLD_SINCE
    await _walk(hass, freezer, mock_upstream)
    before = coordinator.heat_map.snapshot()

    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    coordinator = entry.runtime_data.coordinator
    assert coordinator.heat_map.snapshot() == before
    assert coordinator.heat_map_since == OLD_SINCE


async def test_a_broken_file_starts_again(
    hass: HomeAssistant, hass_storage: dict[str, Any], mock_upstream: FakeUpstream
) -> None:
    entry = _floor(hass)
    _store_heat_map(hass_storage, entry, {"since": "yesterday", "map": [1, 2]})
    coordinator = await _setup(hass, entry)
    assert coordinator.heat_map.cell_count == 0
    assert coordinator.heat_map_since == _today()


async def test_the_button_deletes_and_saves(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    hass_storage: dict[str, Any],
    mock_upstream: FakeUpstream,
) -> None:
    entry = _floor(hass)
    _store_heat_map(hass_storage, entry, {"since": OLD_SINCE, "map": {}})
    coordinator = await _setup(hass, entry)
    await _walk(hass, freezer, mock_upstream)
    assert coordinator.heat_map.cell_count > 0

    entity_id = _button(hass, entry)
    assert entity_id is not None
    assert er.async_get(hass).async_get(entity_id).entity_category is (
        EntityCategory.CONFIG
    )
    await hass.services.async_call(
        "button", "press", {"entity_id": entity_id}, blocking=True
    )

    assert coordinator.heat_map.cell_count == 0
    assert coordinator.heat_map_since == _today()
    # Saved at once, without waiting for the 30 minutes.
    saved = _saved(hass_storage, entry)
    assert saved["since"] == _today()
    assert saved["map"]["cells"] == {}


async def test_switching_off_deletes_the_file_and_the_button(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    hass_storage: dict[str, Any],
    mock_upstream: FakeUpstream,
) -> None:
    entry = _floor(hass)
    await _setup(hass, entry)
    await _walk(hass, freezer, mock_upstream)
    hass.bus.async_fire(EVENT_HOMEASSISTANT_STOP)
    await hass.async_block_till_done()
    assert heat_map_storage_key(entry) in hass_storage
    assert _button(hass, entry) is not None

    # The update listener reloads the floor.
    hass.config_entries.async_update_entry(entry, data={CONF_NAME: "Top floor"})
    await hass.async_block_till_done()

    assert entry.runtime_data.coordinator.heat_map is None
    assert heat_map_storage_key(entry) not in hass_storage
    assert _button(hass, entry) is None


async def test_removing_the_floor_deletes_it(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    hass_storage: dict[str, Any],
    mock_upstream: FakeUpstream,
) -> None:
    entry = _floor(hass)
    await _setup(hass, entry)
    await _walk(hass, freezer, mock_upstream)
    assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()
    assert heat_map_storage_key(entry) in hass_storage

    assert await hass.config_entries.async_remove(entry.entry_id)
    await hass.async_block_till_done()
    assert heat_map_storage_key(entry) not in hass_storage


async def test_written_at_most_every_30_minutes(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    hass_storage: dict[str, Any],
    mock_upstream: FakeUpstream,
) -> None:
    entry = _floor(hass)
    await _setup(hass, entry)
    await _walk(hass, freezer, mock_upstream)
    await _run(hass, freezer, 29 * 60, every=60)
    assert heat_map_storage_key(entry) not in hass_storage
    await _run(hass, freezer, 2 * 60, every=60)
    first = json.dumps(_saved(hass_storage, entry))

    # Nothing seen: nothing changed, nothing written.
    await _run(hass, freezer, 60 * 60, every=60)
    assert json.dumps(_saved(hass_storage, entry)) == first

    await _walk(hass, freezer, mock_upstream)
    await _run(hass, freezer, 29 * 60, every=60)
    assert json.dumps(_saved(hass_storage, entry)) == first
    await _run(hass, freezer, 2 * 60, every=60)
    assert json.dumps(_saved(hass_storage, entry)) != first


async def test_written_when_home_assistant_stops(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    hass_storage: dict[str, Any],
    mock_upstream: FakeUpstream,
) -> None:
    entry = _floor(hass)
    coordinator = await _setup(hass, entry)
    await _walk(hass, freezer, mock_upstream)
    assert heat_map_storage_key(entry) not in hass_storage

    hass.bus.async_fire(EVENT_HOMEASSISTANT_STOP)
    await hass.async_block_till_done()
    assert _saved(hass_storage, entry)["map"] == coordinator.heat_map.snapshot()


async def _day(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    upstream: FakeUpstream,
    start: datetime,
    heat_map: bool,
    hass_storage: dict[str, Any],
) -> tuple[Any, Any]:
    """One floor through the same scene; its published state and snapshot."""
    freezer.move_to(start)
    entry = _floor(hass, heat_map=heat_map)
    coordinator: IntegrationCoordinator = await _setup(hass, entry)
    await _walk(hass, freezer, upstream)
    await _run(hass, freezer, 30)
    data = coordinator.data
    assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()
    snapshot = hass_storage[storage_key(entry)]["data"]
    assert await hass.config_entries.async_remove(entry.entry_id)
    await hass.async_block_till_done()
    return data, snapshot


async def test_the_floor_is_the_same_with_and_without_it(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    hass_storage: dict[str, Any],
    mock_upstream: FakeUpstream,
) -> None:
    start = whole_second()
    off = await _day(hass, freezer, mock_upstream, start, False, hass_storage)
    on = await _day(hass, freezer, mock_upstream, start, True, hass_storage)
    assert off[0]["places"]["desk"]["occupied"] is True
    assert on == off


# WebSocket


async def _ask(client, entry_id: str) -> dict[str, Any]:
    await client.send_json_auto_id(
        {"type": "silly_walks/heat_map", "entry_id": entry_id}
    )
    return await client.receive_json()


async def test_websocket_disabled(
    hass: HomeAssistant, hass_ws_client, mock_upstream: FakeUpstream
) -> None:
    entry = _floor(hass, heat_map=False)
    await _setup(hass, entry)
    result = await _ask(await hass_ws_client(hass), entry.entry_id)
    assert result["success"], result
    assert result["result"] == {"enabled": False}


async def test_websocket_enabled(
    hass: HomeAssistant,
    hass_ws_client,
    freezer: FrozenDateTimeFactory,
    hass_storage: dict[str, Any],
    mock_upstream: FakeUpstream,
) -> None:
    entry = _floor(hass)
    _store_heat_map(hass_storage, entry, {"since": OLD_SINCE, "map": {}})
    coordinator = await _setup(hass, entry)
    await _walk(hass, freezer, mock_upstream)

    result = await _ask(await hass_ws_client(hass), entry.entry_id)
    assert result["success"], result
    answer = result["result"]
    assert answer == {
        "enabled": True,
        "since": OLD_SINCE,
        "moved": False,
        **json.loads(json.dumps(coordinator.heat_map.view())),
    }
    assert answer["cell_m"] == 0.1
    assert answer["cells"]
    assert set(answer["coverage"]) == {"study"}


async def test_websocket_not_found(
    hass: HomeAssistant, hass_ws_client, mock_upstream: FakeUpstream
) -> None:
    entry = _floor(hass)
    await _setup(hass, entry)
    assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()
    client = await hass_ws_client(hass)
    other = MockConfigEntry(domain="other_domain")
    other.add_to_hass(hass)

    for entry_id in ("nope", other.entry_id, entry.entry_id):
        result = await _ask(client, entry_id)
        assert not result["success"]
        assert result["error"]["code"] == "not_found"


async def test_websocket_unauthorized(
    hass: HomeAssistant,
    hass_ws_client,
    hass_admin_user: MockUser,
    mock_upstream: FakeUpstream,
) -> None:
    entry = _floor(hass)
    await _setup(hass, entry)
    hass_admin_user.groups = []
    hass_admin_user.invalidate_cache()

    result = await _ask(await hass_ws_client(hass), entry.entry_id)
    assert not result["success"]
    assert result["error"]["code"] == "unauthorized"


# Diagnostics


async def test_diagnostics_say_on_and_how_many_cells_only(
    hass: HomeAssistant,
    hass_client,
    freezer: FrozenDateTimeFactory,
    hass_storage: dict[str, Any],
    mock_upstream: FakeUpstream,
) -> None:
    entry = _floor(hass)
    _store_heat_map(hass_storage, entry, {"since": OLD_SINCE, "map": {}})
    coordinator = await _setup(hass, entry)
    await _walk(hass, freezer, mock_upstream)
    count = coordinator.heat_map.cell_count
    assert count > 0

    result = await get_diagnostics_for_config_entry(hass, hass_client, entry)

    assert result["heat_map"] == {"enabled": True, "cells": count}
    assert result["entry"]["data"][CONF_HEAT_MAP] is True
    assert result["unlisted_keys"] == []
    dumped = json.dumps(result)
    assert OLD_SINCE not in dumped
    for key in coordinator.heat_map.snapshot()["cells"]:
        assert f'"{key}"' not in dumped
    assert '"coverage"' not in dumped


async def test_diagnostics_with_it_off(
    hass: HomeAssistant, hass_client, mock_upstream: FakeUpstream
) -> None:
    entry = _floor(hass, heat_map=False)
    await _setup(hass, entry)
    result = await get_diagnostics_for_config_entry(hass, hass_client, entry)
    assert result["heat_map"] == {"enabled": False, "cells": None}


# A moved sensor (ADR-0007, amendment of 2027-01-01)


@pytest.fixture
def probe() -> Iterator[AsyncMock]:
    """The sensor's form finds the study sensor at its host."""
    device = DeviceInfo(
        id="shellypresence-study", model="S4SN-0U61X", firmware="2.2.2", name=None
    )
    with patch(
        "custom_components.silly_walks.config_flow.async_probe",
        new=AsyncMock(return_value=device),
    ) as mock:
        yield mock


async def _change_sensor(
    hass: HomeAssistant,
    entry: MockConfigEntry,
    rooms: list[str] | None = None,
    **changes: Any,
) -> None:
    """Change the study sensor with its form; the floor reloads."""
    subentry = entry.subentries["study"]
    result = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_SENSOR),
        context={"source": SOURCE_RECONFIGURE, "subentry_id": "study"},
    )
    result = await hass.config_entries.subentries.async_configure(
        result["flow_id"], {"host": subentry.data["host"]}
    )
    assert result["step_id"] == "details"
    data = {
        CONF_NAME: subentry.title,
        **{k: v for k, v in subentry.data.items() if k not in ("host", CONF_ROOMS)},
        **changes,
    }
    result = await hass.config_entries.subentries.async_configure(
        result["flow_id"], data
    )
    if rooms is not None:
        assert result["step_id"] == "rooms"
        result = await hass.config_entries.subentries.async_configure(
            result["flow_id"], {CONF_ROOMS: rooms}
        )
    assert result["type"] is FlowResultType.ABORT, result
    assert result["reason"] == "reconfigure_successful"
    await hass.async_block_till_done()


@pytest.mark.parametrize(
    "changes",
    [{CONF_X: 0.5}, {CONF_HEADING: 180.0}, {CONF_DX: 0.05}],
    ids=["position", "direction", "correction"],
)
async def test_a_moved_sensor_is_in_the_answer_and_the_file(
    hass: HomeAssistant,
    hass_ws_client,
    freezer: FrozenDateTimeFactory,
    hass_storage: dict[str, Any],
    mock_upstream: FakeUpstream,
    probe: AsyncMock,
    changes: dict[str, Any],
) -> None:
    entry = _floor(hass)
    _store_heat_map(hass_storage, entry, {"since": OLD_SINCE, "map": {}})
    coordinator = await _setup(hass, entry)
    await _walk(hass, freezer, mock_upstream)
    stay = coordinator.heat_map.view()["cells"]
    assert coordinator.heat_map.moved is False

    await _change_sensor(hass, entry, **changes)
    coordinator = entry.runtime_data.coordinator
    assert coordinator.heat_map.moved is True
    # What the sensor saw before is dropped, the stay and the walks are not.
    assert coordinator.heat_map.view()["coverage"] == {}
    assert coordinator.heat_map.view()["cells"] == stay

    result = await _ask(await hass_ws_client(hass), entry.entry_id)
    assert result["success"], result
    assert result["result"]["moved"] is True
    assert result["result"]["since"] == OLD_SINCE

    # Nobody was seen since; the next save still writes the flag.
    assert "moved" not in _saved(hass_storage, entry)["map"]
    assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()
    saved = _saved(hass_storage, entry)
    assert saved["map"]["moved"] is True
    assert saved["since"] == OLD_SINCE


async def test_moved_back_stays_moved_and_the_button_resets_it(
    hass: HomeAssistant,
    hass_ws_client,
    freezer: FrozenDateTimeFactory,
    hass_storage: dict[str, Any],
    mock_upstream: FakeUpstream,
    probe: AsyncMock,
) -> None:
    entry = _floor(hass)
    coordinator = await _setup(hass, entry)
    await _walk(hass, freezer, mock_upstream)
    await _change_sensor(hass, entry, **{CONF_HEADING: 180.0})
    await _change_sensor(hass, entry, **{CONF_HEADING: 90.0})
    coordinator = entry.runtime_data.coordinator
    assert coordinator.heat_map.moved is True

    await hass.services.async_call(
        "button", "press", {"entity_id": _button(hass, entry)}, blocking=True
    )
    assert coordinator.heat_map.moved is False
    assert "moved" not in _saved(hass_storage, entry)["map"]
    result = await _ask(await hass_ws_client(hass), entry.entry_id)
    assert result["result"]["moved"] is False


async def test_ignore_boxes_and_rooms_are_no_move(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    hass_storage: dict[str, Any],
    mock_upstream: FakeUpstream,
    probe: AsyncMock,
) -> None:
    entry = _study(
        hass,
        _desk(),
        room("room_study", "Study", [_box(0.0, 0.0, 5.0, 5.0)]),
        **{CONF_HEAT_MAP: True},
    )
    coordinator = await _setup(hass, entry)
    await _walk(hass, freezer, mock_upstream)
    coverage = coordinator.heat_map.view()["coverage"]
    assert coverage

    box = {CONF_X_FROM: 4.0, CONF_Y_FROM: 4.0, CONF_X_TO: 5.0, CONF_Y_TO: 5.0}
    await _change_sensor(hass, entry, rooms=["room_study"], **{CONF_IGNORE: [box]})
    coordinator = entry.runtime_data.coordinator
    assert entry.subentries["study"].data[CONF_ROOMS] == ["room_study"]
    assert coordinator.heat_map.moved is False
    assert coordinator.heat_map.view()["coverage"] == coverage
    await _change_sensor(hass, entry, rooms=[], **{CONF_IGNORE: []})
    assert entry.runtime_data.coordinator.heat_map.moved is False


async def test_diagnostics_say_nothing_of_a_moved_sensor(
    hass: HomeAssistant,
    hass_client,
    freezer: FrozenDateTimeFactory,
    mock_upstream: FakeUpstream,
    probe: AsyncMock,
) -> None:
    entry = _floor(hass)
    await _setup(hass, entry)
    await _walk(hass, freezer, mock_upstream)
    await _change_sensor(hass, entry, **{CONF_X: 0.5})
    coordinator = entry.runtime_data.coordinator
    assert coordinator.heat_map.moved is True

    result = await get_diagnostics_for_config_entry(hass, hass_client, entry)
    assert result["heat_map"] == {
        "enabled": True,
        "cells": coordinator.heat_map.cell_count,
    }
    assert "moved" not in json.dumps(result)
