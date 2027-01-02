"""Diagnostics are downloadable and leak no name, entity id or coordinate."""

from __future__ import annotations

import json
import re
from pathlib import Path
from types import SimpleNamespace

from freezegun.api import FrozenDateTimeFactory
from homeassistant.components.diagnostics import REDACTED
from homeassistant.const import (
    CONF_API_KEY,
    CONF_HOST,
    CONF_LATITUDE,
    CONF_LONGITUDE,
    CONF_NAME,
)
from homeassistant.core import HomeAssistant
from pytest_homeassistant_custom_component.common import MockConfigEntry
from pytest_homeassistant_custom_component.components.diagnostics import (
    get_diagnostics_for_config_entry,
)

from custom_components.silly_walks import diagnostics
from custom_components.silly_walks.const import (
    CONF_ADVANCED,
    CONF_BOX,
    CONF_BOXES,
    CONF_DOOR,
    CONF_DX,
    CONF_DY,
    CONF_EXIT_AFTER,
    CONF_EXIT_AFTER_S,
    CONF_FLOOR_BOX,
    CONF_GUESTS,
    CONF_HEADING,
    CONF_IGNORE,
    CONF_PEOPLE,
    CONF_ROOMS,
    CONF_SENSORS,
    CONF_WITNESSES,
    CONF_X,
    CONF_Y,
    DOMAIN,
    SUBENTRY_PLACE,
    SUBENTRY_ROOM,
    SUBENTRY_SENSOR,
)

from .test_coordinator import whole_second
from .test_model import _box, place, room, sensor

SECRET = "s3cr3t-api-key"
ROOT = Path(__file__).parents[1] / "custom_components" / "silly_walks"


def _text(value: object) -> str:
    return json.dumps(value).lower()


def _populated(hass: HomeAssistant) -> MockConfigEntry:
    """A floor that uses every stored key, with names and numbers to find."""
    entry = MockConfigEntry(
        domain=DOMAIN,
        title="Quokka floor",
        data={
            CONF_NAME: "Quokka floor",
            CONF_API_KEY: SECRET,
            CONF_LATITUDE: 12.3456,
            CONF_LONGITUDE: 65.4321,
            CONF_FLOOR_BOX: _box(0.0, 0.0, 8.25, 6.5),
            CONF_DOOR: "binary_sensor.wombat_door",
            CONF_PEOPLE: ["person.alex", "person.sam"],
            CONF_GUESTS: "input_boolean.platypus_guests",
        },
        subentries_data=[
            sensor(
                "sensor-a",
                "Wallaby ceiling",
                **{
                    CONF_HOST: "192.0.2.10",
                    CONF_X: 1.7771,
                    CONF_Y: 2.8882,
                    CONF_HEADING: 91.5,
                    CONF_DX: 0.1234,
                    CONF_DY: 0.4321,
                    CONF_IGNORE: [_box(3.1111, 0.2222, 4.1111, 1.2222)],
                    CONF_ROOMS: ["room-a", "room-b"],
                },
            ),
            sensor("sensor-b", "Emu wall"),
            place(
                "place-a",
                "Numbat desk",
                **{
                    CONF_BOX: _box(3.3333, 2.4444, 4.3333, 3.4444),
                    CONF_SENSORS: ["sensor-a", "sensor-b"],
                    CONF_WITNESSES: ["binary_sensor.dingo_pc", "switch.dingo_fan"],
                },
            ),
            place("place-b", "Bilby bed", **{CONF_SENSORS: ["sensor-b"]}),
            room(
                "room-a",
                "Quoll lounge",
                [
                    _box(5.5555, 1.6666, 7.5555, 4.1666),
                    _box(7.5555, 1.6666, 8.5555, 4.1666),
                ],
            ),
            room("room-b", "Potoroo loft", [_box(0.0, 0.0, 2.0, 2.0)]),
        ],
    )
    entry.add_to_hass(hass)
    return entry


async def test_diagnostics_leave_out_names_entity_ids_and_coordinates(
    hass: HomeAssistant, hass_client, freezer: FrozenDateTimeFactory, mock_upstream
) -> None:
    # Whole seconds: a random fraction could spell a coordinate.
    freezer.move_to(whole_second())
    entry = _populated(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    result = await get_diagnostics_for_config_entry(hass, hass_client, entry)

    dumped = json.dumps(result).lower()
    for leaked in (
        SECRET,
        "quokka",
        "wallaby",
        "emu",
        "numbat",
        "bilby",
        "wombat",
        "platypus",
        "dingo",
        "alex",
        "sam",
        "192.0.2.10",
        "aabbccddeeff",
        "shellypresence",
        "12.3456",
        "65.4321",
        "1.7771",
        "2.8882",
        "91.5",
        "0.1234",
        "0.4321",
        "3.1111",
        "0.2222",
        "3.3333",
        "2.4444",
        "quoll",
        "potoroo",
        "5.5555",
        "1.6666",
    ):
        assert leaked not in dumped, leaked
    assert result["unlisted_keys"] == [CONF_API_KEY, CONF_LATITUDE, CONF_LONGITUDE]
    assert result["entry"]["data"][CONF_API_KEY] == REDACTED
    assert result["entry"]["data"][CONF_LATITUDE] == REDACTED
    assert result["entry"]["data"][CONF_LONGITUDE] == REDACTED


async def test_diagnostics_keep_counts_domains_sizes_and_numbering(
    hass: HomeAssistant, hass_client, mock_upstream
) -> None:
    entry = _populated(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    result = await get_diagnostics_for_config_entry(hass, hass_client, entry)

    assert result["entry"]["title"] == "floor"
    data = result["entry"]["data"]
    assert CONF_NAME not in data
    assert data[CONF_FLOOR_BOX] == {"width_m": 8.25, "depth_m": 6.5}
    assert data[CONF_DOOR] == "binary_sensor"
    assert data[CONF_PEOPLE] == ["person", "person"]
    assert data[CONF_GUESTS] == "input_boolean"

    by_id = {item["id"]: item for item in result["subentries"]}
    assert by_id["sensor-a"]["title"] == "sensor 1"
    assert by_id["sensor-b"]["title"] == "sensor 2"
    assert by_id["place-a"]["title"] == "place 1"
    assert by_id["place-b"]["title"] == "place 2"
    desk = by_id["place-a"]["data"]
    assert desk[CONF_BOX] == {"width_m": 1.0, "depth_m": 1.0}
    assert desk[CONF_WITNESSES] == ["binary_sensor", "switch"]
    assert desk[CONF_SENSORS] == ["sensor-a", "sensor-b"]
    assert desk[CONF_EXIT_AFTER_S] == 900.0
    assert by_id["sensor-a"]["data"] == {
        CONF_IGNORE: [{"width_m": 1.0, "depth_m": 1.0}],
        # Subentry ids as stored, no name.
        CONF_ROOMS: ["room-a", "room-b"],
    }
    assert by_id["room-a"]["title"] == "room 1"
    assert by_id["room-b"]["title"] == "room 2"
    assert by_id["room-a"]["data"] == {
        CONF_BOXES: [
            {"width_m": 2.0, "depth_m": 2.5},
            {"width_m": 1.0, "depth_m": 2.5},
        ]
    }
    # Places and sensors of the coordinator data are the same ids.
    assert set(result["coordinator"]["data"]["places"]) == {"place-a", "place-b"}


async def test_diagnostics_tell_the_state_of_each_sensor(
    hass: HomeAssistant, hass_client, mock_upstream
) -> None:
    entry = _populated(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    mock_upstream["Wallaby ceiling"].set_connected(False)

    result = await get_diagnostics_for_config_entry(hass, hass_client, entry)

    by_id = {item["id"]: item for item in result["subentries"]}
    down = by_id["sensor-a"]["connection"]
    up = by_id["sensor-b"]["connection"]
    assert down["connected"] is False
    assert down["connected_since"] is None
    assert up["connected"] is True
    assert re.fullmatch(r"\d{4}-\d\d-\d\dT.*", up["connected_since"])
    # The fake source has no firmware and counts no events.
    assert set(up) == {
        "connected",
        "unreadable",
        "connected_since",
        "firmware",
        "events_read",
        "events_unreadable",
    }
    assert "connection" not in by_id["place-a"]


async def test_unknown_keys_are_redacted_and_named(
    hass: HomeAssistant, hass_client, mock_upstream
) -> None:
    entry = MockConfigEntry(
        domain=DOMAIN,
        title="Floor",
        data={CONF_NAME: "Floor", "new_key": "kangaroo"},
        options={"new_option": "koala"},
        subentries_data=[
            sensor("sensor-a", "Study", **{"new_sensor_key": "echidna"}),
            place("place-a", "Desk", **{"new_place_key": "wallaroo"}),
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    result = await get_diagnostics_for_config_entry(hass, hass_client, entry)

    assert result["unlisted_keys"] == [
        "new_key",
        "new_place_key",
        "new_sensor_key",
        "options.new_option",
    ]
    dumped = _text(result)
    for word in ("kangaroo", "koala", "echidna", "wallaroo"):
        assert word not in dumped


async def test_diagnostics_do_not_fail_on_broken_data(hass: HomeAssistant) -> None:
    """The file is what a user sends when something is broken."""
    unknown = {
        "data": {"note": "pangolin-data"},
        "subentry_id": "odd-a",
        "subentry_type": "burrow",
        "title": "Pangolin title",
        "unique_id": None,
    }
    entry = MockConfigEntry(
        domain=DOMAIN,
        title="Floor",
        data={
            CONF_NAME: "Floor",
            CONF_FLOOR_BOX: "stoat-box",
            CONF_DOOR: "stoatdoor",
            CONF_PEOPLE: ["stoatperson", 7],
            CONF_GUESTS: ["stoat-guests"],
        },
        subentries_data=[
            sensor("sensor-a", "Study", **{CONF_IGNORE: "stoat-ignore"}),
            sensor("sensor-b", "Hall", **{CONF_IGNORE: ["stoat-box", 5]}),
            place(
                "place-a",
                "Desk",
                **{
                    CONF_BOX: {"x_from": 0.0, "y_from": 0.0, "x_to": 1.0},
                    CONF_WITNESSES: "stoat-witness",
                },
            ),
            place(
                "place-b",
                "Bed",
                **{
                    CONF_BOX: {
                        "x_from": "stoat-wide",
                        "y_from": 0.0,
                        "x_to": 1.0,
                        "y_to": 1.0,
                    },
                    CONF_WITNESSES: ["stoatwitness", None, 3],
                },
            ),
            place("place-c", "Sofa", **{CONF_BOX: None}),
            # A number that is not there: float(None) is a TypeError.
            place(
                "place-d",
                "Shelf",
                **{CONF_BOX: {"x_from": 0.0, "y_from": 0.0, "x_to": None, "y_to": 1.0}},
            ),
            room("room-a", "Den", "stoat-boxes"),
            unknown,
        ],
    )
    entry.add_to_hass(hass)
    # Set up would refuse such data; the file must still be made from it.
    entry.runtime_data = SimpleNamespace(
        coordinator=SimpleNamespace(
            sources={},
            heat_map=None,
            last_update_success=False,
            last_exception=None,
            update_interval=None,
            data=None,
        )
    )

    result = json.loads(
        json.dumps(await diagnostics.async_get_config_entry_diagnostics(hass, entry))
    )

    data = result["entry"]["data"]
    assert data[CONF_FLOOR_BOX] is None
    assert data[CONF_DOOR] is None
    assert data[CONF_PEOPLE] == [None, None]
    assert data[CONF_GUESTS] is None
    by_id = {item["id"]: item for item in result["subentries"]}
    assert by_id["sensor-a"]["data"][CONF_IGNORE] == []
    assert by_id["sensor-b"]["data"][CONF_IGNORE] == [None, None]
    assert by_id["place-a"]["data"][CONF_BOX] is None
    assert by_id["place-a"]["data"][CONF_WITNESSES] == []
    assert by_id["place-b"]["data"][CONF_BOX] is None
    assert by_id["place-b"]["data"][CONF_WITNESSES] == [None, None, None]
    assert by_id["place-c"]["data"][CONF_BOX] is None
    assert by_id["place-d"]["data"][CONF_BOX] is None
    assert by_id["room-a"]["data"][CONF_BOXES] == []
    assert by_id["odd-a"] == {"type": "burrow", "id": "odd-a", "title": REDACTED}
    assert result["unlisted_keys"] == ["subentry type burrow"]
    dumped = _text(result)
    for word in ("stoat", "pangolin"):
        assert word not in dumped


def test_every_stored_key_has_a_rule() -> None:
    """A new `CONF_*` in const.py fails here until it is dealt with.

    Either the diagnostics get a rule for it (shown as safe, reduced or left
    out), or it is listed below as not stored.
    """
    not_stored = {
        # Form fields that are turned into other keys before they are stored.
        CONF_ADVANCED,
        CONF_EXIT_AFTER,
        "x_from",
        "y_from",
        "x_to",
        "y_to",
    }
    constants = re.findall(
        r'^CONF_\w+ = "(\w+)"', (ROOT / "const.py").read_text(), re.MULTILINE
    )
    ruled = {
        *diagnostics.FLOOR_RULES,
        *diagnostics.SENSOR_RULES,
        *diagnostics.PLACE_RULES,
        *diagnostics.ROOM_RULES,
        *diagnostics.ROOMS_RULES,
        *diagnostics.SIGNAL_ROOM_KEYS,
        *diagnostics.HOUSEHOLD_RULES,
        *diagnostics.PERSON_KEYS,
    }
    missing = set(constants) - ruled - not_stored
    assert not missing, f"no diagnostics rule for {sorted(missing)}"


def test_every_subentry_type_has_rules() -> None:
    assert set(diagnostics.SUBENTRY_RULES) == {
        SUBENTRY_SENSOR,
        SUBENTRY_PLACE,
        SUBENTRY_ROOM,
    }
    assert CONF_HOST in diagnostics.SENSOR_RULES


async def test_household_diagnostics_count_sleep_and_tell_no_name(
    hass: HomeAssistant,
) -> None:
    """Per mode how many people, and only domains of bed, signs and against."""
    from custom_components.silly_walks.const import (
        CONF_AWAY_MINUTES,
        CONF_ENTRY_TYPE,
        ENTRY_HOUSEHOLD,
        HOUSEHOLD_TITLE,
        HOUSEHOLD_UNIQUE_ID,
        SUBENTRY_PERSON,
    )

    def person(entity_id: str, title: str, **data: object) -> dict:
        return {
            "data": {"person": entity_id, "color": "#c2185b", **data},
            "subentry_type": SUBENTRY_PERSON,
            "title": title,
            "unique_id": entity_id,
        }

    entry = MockConfigEntry(
        domain=DOMAIN,
        title=HOUSEHOLD_TITLE,
        unique_id=HOUSEHOLD_UNIQUE_ID,
        data={
            CONF_ENTRY_TYPE: ENTRY_HOUSEHOLD,
            CONF_AWAY_MINUTES: 5,
            "night_start": "21:17",
            "night_end": "07:43",
            "earliest_wake": "04:51",
            "latest_wake": "11:29",
        },
        subentries_data=[
            person(
                "person.alex",
                "Alex",
                sleep_mode="signs",
                bed_entity="binary_sensor.alex_bed_zone",
                sleep_signs=["switch.alex_phone_charging", "binary_sensor.alex_watch"],
                sleep_against=["light.alex_lamp"],
                sleep_room="study_area",
            ),
            person("person.robin", "Robin"),
            person("person.sam", "Sam", sleep_entity="schedule.sam_bedtime"),
        ],
    )
    entry.add_to_hass(hass)
    result = await diagnostics.async_get_config_entry_diagnostics(hass, entry)
    assert result["sleep"] == {
        "modes": {"none": 1, "entity": 1, "signs": 1},
        "bed_domains": ["binary_sensor"],
        "sign_domains": ["binary_sensor", "switch"],
        "against_domains": ["light"],
    }
    assert result["unlisted_keys"] == []
    dumped = _text(result)
    for word in (
        "alex",
        "robin",
        "sam",
        "study",
        "person.",
        "_zone",
        "charging",
        "lamp",
        "21:17",
        "07:43",
        "04:51",
        "11:29",
    ):
        assert word not in dumped
