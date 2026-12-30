"""Sensors are subentries of a floor; the floor's optional parts are reconfigured.

The probe is replaced: these tests never reach the network.
"""

from __future__ import annotations

from collections.abc import Iterator
from types import MappingProxyType
from unittest.mock import AsyncMock, patch

import pytest
from homeassistant.config_entries import (
    SOURCE_RECONFIGURE,
    SOURCE_USER,
    ConfigSubentry,
)
from homeassistant.const import CONF_HOST, CONF_NAME
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.presence_paths.const import (
    CONF_DOOR,
    CONF_DX,
    CONF_DY,
    CONF_FLOOR_BOX,
    CONF_GUESTS,
    CONF_HEADING,
    CONF_IGNORE,
    CONF_PEOPLE,
    CONF_X,
    CONF_X_FROM,
    CONF_X_TO,
    CONF_Y,
    CONF_Y_FROM,
    CONF_Y_TO,
    DOMAIN,
    SUBENTRY_SENSOR,
)
from custom_components.presence_paths.sources.shelly import (
    AuthenticationRequired,
    CannotConnect,
    DeviceInfo,
    LiveTrackNotSupported,
    NotPresenceGen4,
)

# Device ids follow the `src` in docs/upstream.md, with an invented MAC.
STUDY = DeviceInfo(
    id="shellypresence-aabbccddeeff",
    model="S4SN-0U61X",
    firmware="2.2.2",
    name="Study ceiling",
)
HALL = DeviceInfo(
    id="shellypresence-112233445566",
    model="S4SN-0U61X",
    firmware="2.2.2",
    name=None,
)
HOST = "192.0.2.10"  # TEST-NET-1, RFC 5737

POSE = {
    CONF_NAME: "Study",
    CONF_X: 1.5,
    CONF_Y: 2.0,
    CONF_HEADING: 90,
}


@pytest.fixture
def probe() -> Iterator[AsyncMock]:
    with patch(
        "custom_components.presence_paths.config_flow.async_probe",
        new=AsyncMock(return_value=STUDY),
    ) as mock:
        yield mock


@pytest.fixture
async def floor(hass: HomeAssistant, config_entry: MockConfigEntry, mock_upstream):
    assert await hass.config_entries.async_setup(config_entry.entry_id)
    await hass.async_block_till_done()
    return config_entry


def _sensor(device_id: str, **data) -> ConfigSubentry:
    return ConfigSubentry(
        data=MappingProxyType(
            {
                CONF_HOST: HOST,
                CONF_X: 0.0,
                CONF_Y: 0.0,
                CONF_HEADING: 0.0,
                CONF_DX: 0.0,
                CONF_DY: 0.0,
                CONF_IGNORE: [],
                **data,
            }
        ),
        subentry_type=SUBENTRY_SENSOR,
        title="Study",
        unique_id=device_id,
    )


async def _start(hass: HomeAssistant, entry: MockConfigEntry, host: str = HOST):
    result = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_SENSOR), context={"source": SOURCE_USER}
    )
    assert result["type"] is FlowResultType.FORM
    assert result["step_id"] == "user"
    return await hass.config_entries.subentries.async_configure(
        result["flow_id"], {CONF_HOST: host}
    )


def _suggested(result, key: str):
    for field in result["data_schema"].schema:
        if field == key:
            return (field.description or {}).get("suggested_value")
    raise KeyError(key)


async def test_add_sensor(hass: HomeAssistant, floor, probe) -> None:
    result = await _start(hass, floor, f" {HOST} ")
    probe.assert_awaited_once()
    assert probe.await_args.args[1] == HOST
    assert result["step_id"] == "details"
    assert _suggested(result, CONF_NAME) == "Study ceiling"

    result = await hass.config_entries.subentries.async_configure(
        result["flow_id"],
        {
            **POSE,
            CONF_DX: 0.1,
            CONF_IGNORE: [
                {CONF_X_FROM: 3.0, CONF_Y_FROM: 1.0, CONF_X_TO: 2.0, CONF_Y_TO: 0.0}
            ],
        },
    )
    assert result["type"] is FlowResultType.CREATE_ENTRY
    (subentry,) = floor.subentries.values()
    assert subentry.subentry_type == SUBENTRY_SENSOR
    assert subentry.unique_id == STUDY.id
    assert subentry.title == "Study"
    assert dict(subentry.data) == {
        CONF_HOST: HOST,
        CONF_X: 1.5,
        CONF_Y: 2.0,
        CONF_HEADING: 90.0,
        CONF_DX: 0.1,
        CONF_DY: 0.0,
        # Stored from <= to, whatever order it was entered in.
        CONF_IGNORE: [
            {CONF_X_FROM: 2.0, CONF_Y_FROM: 0.0, CONF_X_TO: 3.0, CONF_Y_TO: 1.0}
        ],
    }


async def test_device_without_name_suggests_nothing(
    hass: HomeAssistant, floor, probe
) -> None:
    probe.return_value = HALL
    result = await _start(hass, floor)
    assert _suggested(result, CONF_NAME) is None


@pytest.mark.parametrize(
    ("error", "key"),
    [
        (CannotConnect(), "cannot_connect"),
        (AuthenticationRequired(), "auth_enabled"),
        (NotPresenceGen4(), "not_presence_gen4"),
        (LiveTrackNotSupported(), "no_live_track"),
        (RuntimeError(), "unknown"),
    ],
)
async def test_probe_errors_are_shown_at_the_host(
    hass: HomeAssistant, floor, probe, error, key
) -> None:
    probe.side_effect = error
    result = await _start(hass, floor)
    assert result["type"] is FlowResultType.FORM
    assert result["step_id"] == "user"
    assert result["errors"] == {CONF_HOST: key}

    probe.side_effect = None
    result = await hass.config_entries.subentries.async_configure(
        result["flow_id"], {CONF_HOST: HOST}
    )
    assert result["step_id"] == "details"


async def test_same_sensor_twice_on_any_floor(
    hass: HomeAssistant, floor, probe
) -> None:
    other = MockConfigEntry(
        domain=DOMAIN,
        title="Ground floor",
        data={CONF_NAME: "Ground floor"},
        subentries_data=[
            {
                "data": dict(_sensor(STUDY.id).data),
                "subentry_type": SUBENTRY_SENSOR,
                "title": "Study",
                "unique_id": STUDY.id,
            }
        ],
    )
    other.add_to_hass(hass)

    result = await _start(hass, floor)
    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "already_configured"
    assert not floor.subentries


@pytest.mark.parametrize(
    ("box", "error"),
    [
        (
            {CONF_X_FROM: 1.0, CONF_Y_FROM: 0.0, CONF_X_TO: 1.0, CONF_Y_TO: 2.0},
            "box_no_area",
        ),
        (
            {CONF_X_FROM: 0.0, CONF_Y_FROM: 2.0, CONF_X_TO: 1.0, CONF_Y_TO: 2.0},
            "box_no_area",
        ),
    ],
)
async def test_ignore_box_without_area(
    hass: HomeAssistant, floor, probe, box, error
) -> None:
    result = await _start(hass, floor)
    result = await hass.config_entries.subentries.async_configure(
        result["flow_id"], {**POSE, CONF_IGNORE: [box]}
    )
    assert result["type"] is FlowResultType.FORM
    assert result["errors"] == {CONF_IGNORE: error}
    assert not floor.subentries


async def _reconfigure(hass: HomeAssistant, entry, subentry_id: str):
    return await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_SENSOR),
        context={"source": SOURCE_RECONFIGURE, "subentry_id": subentry_id},
    )


async def test_reconfigure_changes_everything(
    hass: HomeAssistant, floor, probe
) -> None:
    subentry = _sensor(
        STUDY.id,
        **{
            CONF_DX: 0.3,
            CONF_IGNORE: [
                {CONF_X_FROM: 0.0, CONF_Y_FROM: 0.0, CONF_X_TO: 1.0, CONF_Y_TO: 1.0}
            ],
        },
    )
    hass.config_entries.async_add_subentry(floor, subentry)
    await hass.async_block_till_done()

    result = await _reconfigure(hass, floor, subentry.subentry_id)
    assert result["step_id"] == "reconfigure"
    assert _suggested(result, CONF_HOST) == HOST

    result = await hass.config_entries.subentries.async_configure(
        result["flow_id"], {CONF_HOST: "192.0.2.20"}
    )
    assert result["step_id"] == "details"
    assert _suggested(result, CONF_NAME) == "Study"
    assert _suggested(result, CONF_DX) == 0.3

    # dx and the ignore boxes are emptied: dx falls back to 0, no boxes.
    result = await hass.config_entries.subentries.async_configure(
        result["flow_id"], {**POSE, CONF_NAME: "Desk corner", CONF_HEADING: 180}
    )
    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "reconfigure_successful"
    changed = floor.subentries[subentry.subentry_id]
    assert changed.title == "Desk corner"
    assert changed.unique_id == STUDY.id
    assert dict(changed.data) == {
        CONF_HOST: "192.0.2.20",
        CONF_X: 1.5,
        CONF_Y: 2.0,
        CONF_HEADING: 180.0,
        CONF_DX: 0.0,
        CONF_DY: 0.0,
        CONF_IGNORE: [],
    }


async def test_reconfigure_refuses_another_device(
    hass: HomeAssistant, floor, probe
) -> None:
    subentry = _sensor(STUDY.id)
    hass.config_entries.async_add_subentry(floor, subentry)
    await hass.async_block_till_done()
    probe.return_value = HALL

    result = await _reconfigure(hass, floor, subentry.subentry_id)
    result = await hass.config_entries.subentries.async_configure(
        result["flow_id"], {CONF_HOST: "192.0.2.30"}
    )
    assert result["type"] is FlowResultType.FORM
    assert result["errors"] == {CONF_HOST: "wrong_device"}
    assert floor.subentries[subentry.subentry_id].data[CONF_HOST] == HOST


async def test_reconfigure_shows_probe_errors(
    hass: HomeAssistant, floor, probe
) -> None:
    subentry = _sensor(STUDY.id)
    hass.config_entries.async_add_subentry(floor, subentry)
    await hass.async_block_till_done()
    probe.side_effect = AuthenticationRequired()

    result = await _reconfigure(hass, floor, subentry.subentry_id)
    result = await hass.config_entries.subentries.async_configure(
        result["flow_id"], {CONF_HOST: HOST}
    )
    assert result["errors"] == {CONF_HOST: "auth_enabled"}


FLOOR_PARTS = {
    CONF_X_FROM: 0.0,
    CONF_Y_FROM: 0.0,
    CONF_X_TO: 8.0,
    CONF_Y_TO: 6.0,
    CONF_DOOR: "binary_sensor.front_door",
    CONF_PEOPLE: ["person.alex", "person.sam"],
    CONF_GUESTS: "input_boolean.guests",
}


async def test_floor_reconfigure_sets_and_empties_the_optional_parts(
    hass: HomeAssistant, floor
) -> None:
    result = await floor.start_reconfigure_flow(hass)
    assert result["type"] is FlowResultType.FORM
    assert result["step_id"] == "reconfigure"
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], FLOOR_PARTS
    )
    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "reconfigure_successful"
    assert dict(floor.data) == {
        CONF_NAME: "Top floor",
        CONF_FLOOR_BOX: {
            CONF_X_FROM: 0.0,
            CONF_Y_FROM: 0.0,
            CONF_X_TO: 8.0,
            CONF_Y_TO: 6.0,
        },
        CONF_DOOR: "binary_sensor.front_door",
        CONF_PEOPLE: ["person.alex", "person.sam"],
        CONF_GUESTS: "input_boolean.guests",
    }
    await hass.async_block_till_done()

    result = await floor.start_reconfigure_flow(hass)
    assert _suggested(result, CONF_X_TO) == 8.0
    assert _suggested(result, CONF_DOOR) == "binary_sensor.front_door"
    # An emptied field is missing from what the form sends.
    result = await hass.config_entries.flow.async_configure(result["flow_id"], {})
    assert result["reason"] == "reconfigure_successful"
    assert dict(floor.data) == {CONF_NAME: "Top floor"}


async def test_floor_reconfigure_reloads_once(
    hass: HomeAssistant, floor, caplog: pytest.LogCaptureFixture
) -> None:
    """The update listener reloads; a second reload would only disturb."""
    assert floor.update_listeners
    result = await floor.start_reconfigure_flow(hass)
    with patch.object(
        hass.config_entries, "async_reload", wraps=hass.config_entries.async_reload
    ) as reload:
        await hass.config_entries.flow.async_configure(result["flow_id"], FLOOR_PARTS)
        await hass.async_block_till_done()
    assert reload.call_count == 1
    assert "has an update listener" not in caplog.text


@pytest.mark.parametrize(
    ("box", "error"),
    [
        (
            {CONF_X_FROM: 0.0, CONF_Y_FROM: 0.0, CONF_X_TO: 0.0, CONF_Y_TO: 6.0},
            "box_no_area",
        ),
        ({CONF_X_FROM: 0.0, CONF_X_TO: 8.0}, "box_incomplete"),
    ],
)
async def test_floor_box_is_refused(hass: HomeAssistant, floor, box, error) -> None:
    result = await floor.start_reconfigure_flow(hass)
    result = await hass.config_entries.flow.async_configure(result["flow_id"], box)
    assert result["type"] is FlowResultType.FORM
    assert result["errors"] == {"base": error}
    assert CONF_FLOOR_BOX not in floor.data
