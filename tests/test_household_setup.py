"""The commands that set up people and the home (ADR-0010, #285).

Every person and entity in here is invented.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest
from homeassistant.core import HomeAssistant

from custom_components.silly_walks.const import (
    CONF_AWAY_MINUTES,
    CONF_SLEEP_ENTITY,
    DOMAIN,
    HOUSEHOLD_UNIQUE_ID,
    PERSON_COLORS,
)
from custom_components.silly_walks.household_runtime import household_of

from .test_household_entities import ALEX, ROBIN, _person, _start

SAM = "person.sam"
SLEEP = "input_boolean.alex_sleeps"


@pytest.fixture(autouse=True)
def config_dir(hass: HomeAssistant, tmp_path: Path) -> Path:
    hass.config.config_dir = str(tmp_path)
    return tmp_path


async def _send(client, type_: str, **fields: Any) -> dict[str, Any]:
    await client.send_json_auto_id({"type": f"silly_walks/household/{type_}", **fields})
    return await client.receive_json()


def _entry(hass: HomeAssistant):
    return hass.config_entries.async_entry_for_domain_unique_id(
        DOMAIN, HOUSEHOLD_UNIQUE_ID
    )


def _states(hass: HomeAssistant) -> None:
    hass.states.async_set(ALEX, "home", {"friendly_name": "Alex"})
    hass.states.async_set(ROBIN, "home", {"friendly_name": "Robin"})
    hass.states.async_set(SAM, "not_home", {"friendly_name": "Sam"})
    hass.states.async_set(SLEEP, "off", {"friendly_name": "Alex sleeps"})
    hass.states.async_set("sensor.hall_lux", "3")


async def test_setup_answers_for_an_invented_home(
    hass: HomeAssistant, hass_ws_client
) -> None:
    _states(hass)
    await _start(hass, _person(ALEX, "Alex"))
    client = await hass_ws_client(hass)
    res = await _send(client, "setup")
    assert res["success"]
    out = res["result"]
    assert out["away_minutes"] == 5
    assert [p["name"] for p in out["people"]] == ["Alex"]
    assert out["people"][0]["person"] == ALEX
    assert out["people"][0]["sleep_entity"] is None
    assert out["people"][0]["can_stay_behind"] is False
    assert [p["entity_id"] for p in out["persons"]] == [ROBIN, SAM]
    assert [c["entity_id"] for c in out["sleep_candidates"]] == [SLEEP]
    assert out["colors"] == list(PERSON_COLORS)


async def test_setup_without_an_entry_is_empty(
    hass: HomeAssistant, hass_ws_client
) -> None:
    _states(hass)
    assert await async_setup(hass)
    client = await hass_ws_client(hass)
    res = await _send(client, "setup")
    assert res["success"]
    assert res["result"]["people"] == []
    assert len(res["result"]["persons"]) == 3
    assert _entry(hass) is None


async def async_setup(hass: HomeAssistant) -> bool:
    from homeassistant.setup import async_setup_component

    return await async_setup_component(hass, DOMAIN, {})


async def test_no_admin_gets_unauthorized(
    hass: HomeAssistant, hass_ws_client, hass_read_only_access_token
) -> None:
    _states(hass)
    await _start(hass, _person(ALEX, "Alex"))
    client = await hass_ws_client(hass, hass_read_only_access_token)
    for type_, fields in (
        ("setup", {}),
        ("person/save", {"person": ROBIN}),
        ("person/remove", {"person_id": "x"}),
        ("save", {"away_minutes": 3}),
    ):
        res = await _send(client, type_, **fields)
        assert not res["success"]
        assert res["error"]["code"] == "unauthorized"
    assert len(_entry(hass).subentries) == 1


async def test_first_save_creates_the_entry_once(
    hass: HomeAssistant, hass_ws_client
) -> None:
    _states(hass)
    assert await async_setup(hass)
    client = await hass_ws_client(hass)
    assert _entry(hass) is None

    res = await _send(client, "person/save", person=ALEX)
    assert res["success"]
    entry = _entry(hass)
    assert entry is not None
    alex_id = res["result"]["id"]
    sub = entry.subentries[alex_id]
    assert sub.title == "Alex"
    assert sub.data["color"] == PERSON_COLORS[0]

    res = await _send(client, "person/save", person=ROBIN)
    assert res["success"]
    assert _entry(hass) is entry
    assert entry.subentries[res["result"]["id"]].data["color"] == PERSON_COLORS[1]
    assert len(hass.config_entries.async_entries(DOMAIN)) == 1


async def test_a_person_swapped_out_can_be_added_again(
    hass: HomeAssistant, hass_ws_client
) -> None:
    _states(hass)
    assert await async_setup(hass)
    client = await hass_ws_client(hass)

    res = await _send(client, "person/save", person=ALEX)
    alex_id = res["result"]["id"]
    res = await _send(client, "person/save", person_id=alex_id, person=SAM)
    assert res["success"]
    entry = _entry(hass)
    assert entry.subentries[alex_id].unique_id == SAM

    res = await _send(client, "person/save", person=ALEX)
    assert res["success"]
    assert len(entry.subentries) == 2


async def test_a_change_reaches_the_entities_without_a_reload(
    hass: HomeAssistant, hass_ws_client
) -> None:
    _states(hass)
    entry = await _start(hass, _person(ALEX, "Alex"))
    coordinator = household_of(hass)
    client = await hass_ws_client(hass)

    res = await _send(client, "person/save", person=ROBIN, sleep_entity=SLEEP)
    assert res["success"]
    await hass.async_block_till_done()
    assert household_of(hass) is coordinator
    assert len(coordinator.data.people) == 2

    robin_id = res["result"]["id"]
    res = await _send(
        client,
        "person/save",
        person_id=robin_id,
        person=ROBIN,
        color=PERSON_COLORS[5],
        can_stay_behind=True,
        sleep_entity=None,
    )
    assert res["success"] and res["result"] == {"id": robin_id}
    sub = entry.subentries[robin_id]
    assert sub.data["color"] == PERSON_COLORS[5]
    assert sub.data["can_stay_behind"] is True
    assert sub.data[CONF_SLEEP_ENTITY] is None

    res = await _send(client, "save", away_minutes=12)
    assert res["success"] and res["result"] == {}
    await hass.async_block_till_done()
    assert entry.data[CONF_AWAY_MINUTES] == 12
    assert household_of(hass) is coordinator
    res = await _send(client, "setup")
    assert res["result"]["away_minutes"] == 12

    res = await _send(client, "person/remove", person_id=robin_id)
    assert res["success"] and res["result"] == {}
    await hass.async_block_till_done()
    assert robin_id not in entry.subentries
    assert len(coordinator.data.people) == 1


@pytest.mark.parametrize(
    ("fields", "code"),
    [
        ({"person": "sensor.hall_lux"}, "invalid_format"),
        ({"person": "person.nobody"}, "not_found"),
        ({"person": ALEX}, "invalid_format"),  # added twice
        ({"person": ROBIN, "color": "#123456"}, "invalid_format"),
        ({"person": ROBIN, "can_stay_behind": "yes"}, "invalid_format"),
        ({"person": ROBIN, "sleep_entity": "sensor.hall_lux"}, "invalid_format"),
        ({"person": ROBIN, "sleep_entity": "switch.nothing"}, "not_found"),
        ({"person": ROBIN, "sleep_entity": "nodot"}, "invalid_format"),
        ({"person": ROBIN, "person_id": "unknown"}, "not_found"),
    ],
)
async def test_save_rejections_store_nothing(
    hass: HomeAssistant, hass_ws_client, fields: dict[str, Any], code: str
) -> None:
    _states(hass)
    entry = await _start(hass, _person(ALEX, "Alex"))
    client = await hass_ws_client(hass)
    before = {k: dict(v.data) for k, v in entry.subentries.items()}
    res = await _send(client, "person/save", **fields)
    assert not res["success"]
    assert res["error"]["code"] == code
    assert {k: dict(v.data) for k, v in entry.subentries.items()} == before


async def test_sleep_entity_of_silly_walks_or_disabled_is_rejected(
    hass: HomeAssistant, hass_ws_client
) -> None:
    from homeassistant.helpers import entity_registry as er

    _states(hass)
    await _start(hass, _person(ALEX, "Alex"))
    registry = er.async_get(hass)
    ours = registry.async_get_or_create("switch", DOMAIN, "home_holidays")
    off = registry.async_get_or_create(
        "switch",
        "other",
        "off",
        disabled_by=er.RegistryEntryDisabler.USER,
    )
    hass.states.async_set(ours.entity_id, "off")
    client = await hass_ws_client(hass)
    for entity_id in (ours.entity_id, off.entity_id):
        res = await _send(client, "person/save", person=ROBIN, sleep_entity=entity_id)
        assert not res["success"]
        assert res["error"]["code"] == "invalid_format"
    res = await _send(client, "setup")
    assert [c["entity_id"] for c in res["result"]["sleep_candidates"]] == [SLEEP]


async def test_at_most_twenty_people(hass: HomeAssistant, hass_ws_client) -> None:
    _states(hass)
    people = [_person(f"person.p{i}", f"P{i}") for i in range(20)]
    for i in range(20):
        hass.states.async_set(f"person.p{i}", "home")
    await _start(hass, *people)
    client = await hass_ws_client(hass)
    res = await _send(client, "person/save", person=ALEX)
    assert not res["success"]
    assert res["error"]["code"] == "invalid_format"


@pytest.mark.parametrize("minutes", [-1, 61, 2.5, "5", True, None])
async def test_save_rejects_bad_minutes(
    hass: HomeAssistant, hass_ws_client, minutes: Any
) -> None:
    _states(hass)
    entry = await _start(hass, _person(ALEX, "Alex"))
    client = await hass_ws_client(hass)
    res = await _send(client, "save", away_minutes=minutes)
    assert not res["success"]
    assert res["error"]["code"] == "invalid_format"
    assert entry.data[CONF_AWAY_MINUTES] == 5


async def test_remove_unknown_is_not_found(hass: HomeAssistant, hass_ws_client) -> None:
    _states(hass)
    await _start(hass, _person(ALEX, "Alex"))
    client = await hass_ws_client(hass)
    res = await _send(client, "person/remove", person_id="unknown")
    assert not res["success"]
    assert res["error"]["code"] == "not_found"


BED = "binary_sensor.alex_bed"
PHONE = "switch.alex_phone_charging"
DESK = "binary_sensor.alex_desk"
LAMP = "light.alex_lamp"


def _sleep_states(hass: HomeAssistant) -> None:
    _states(hass)
    for entity_id in (BED, PHONE, DESK, LAMP):
        hass.states.async_set(entity_id, "off")


async def test_an_old_subentry_reads_as_before(
    hass: HomeAssistant, hass_ws_client
) -> None:
    _sleep_states(hass)
    alex = _person(ALEX, "Alex")
    robin = _person(ROBIN, "Robin")
    alex["data"][CONF_SLEEP_ENTITY] = SLEEP
    await _start(hass, alex, robin)
    client = await hass_ws_client(hass)
    res = await _send(client, "setup")
    by_name = {p["name"]: p for p in res["result"]["people"]}
    assert by_name["Alex"]["sleep_mode"] == "entity"
    assert by_name["Robin"]["sleep_mode"] == "none"
    assert by_name["Robin"]["sleep_signs"] == []
    assert by_name["Robin"]["bed_entity"] is None
    assert res["result"]["night_start"] == "20:00"
    assert res["result"]["night_end"] == "08:00"
    assert res["result"]["earliest_wake"] == "05:30"
    assert res["result"]["latest_wake"] == "12:00"
    assert [c["entity_id"] for c in res["result"]["bed_candidates"]] == [
        BED,
        DESK,
        SLEEP,
    ]
    assert LAMP in [c["entity_id"] for c in res["result"]["against_candidates"]]
    assert LAMP not in [c["entity_id"] for c in res["result"]["sign_candidates"]]


async def test_signs_are_saved_and_each_key_keeps_the_others(
    hass: HomeAssistant, hass_ws_client
) -> None:
    _sleep_states(hass)
    entry = await _start(hass, _person(ALEX, "Alex"))
    alex_id = next(iter(entry.subentries))
    client = await hass_ws_client(hass)
    res = await _send(
        client,
        "person/save",
        person_id=alex_id,
        person=ALEX,
        sleep_entity=SLEEP,
        sleep_mode="signs",
        bed_entity=BED,
        sleep_signs=[PHONE, PHONE],
        sleep_against=[DESK, LAMP],
    )
    assert res["success"], res
    data = entry.subentries[alex_id].data
    assert data["sleep_mode"] == "signs"
    assert data["bed_entity"] == BED
    assert data["sleep_signs"] == [PHONE]
    assert data["sleep_against"] == [DESK, LAMP]

    # One key alone changes only itself.
    res = await _send(
        client, "person/save", person_id=alex_id, person=ALEX, color=PERSON_COLORS[3]
    )
    assert res["success"]
    data = entry.subentries[alex_id].data
    assert data["sleep_mode"] == "signs"
    assert data["sleep_signs"] == [PHONE]
    assert data["sleep_against"] == [DESK, LAMP]

    # Changing the mode keeps the entries, so going back is one step.
    res = await _send(
        client, "person/save", person_id=alex_id, person=ALEX, sleep_mode="entity"
    )
    assert res["success"]
    data = entry.subentries[alex_id].data
    assert data["sleep_mode"] == "entity"
    assert data["bed_entity"] == BED
    assert data["sleep_signs"] == [PHONE]
    assert data[CONF_SLEEP_ENTITY] == SLEEP
    res = await _send(
        client, "person/save", person_id=alex_id, person=ALEX, sleep_mode="none"
    )
    assert res["success"]
    res = await _send(
        client, "person/save", person_id=alex_id, person=ALEX, sleep_mode="signs"
    )
    assert res["success"]
    res = await _send(client, "setup")
    person = res["result"]["people"][0]
    assert person["sleep_mode"] == "signs"
    assert person["sleep_against"] == [DESK, LAMP]


@pytest.mark.parametrize(
    ("fields", "code"),
    [
        ({"sleep_mode": "signs"}, "invalid_format"),  # no bed, no sign
        ({"sleep_mode": "signs", "bed_entity": BED}, "invalid_format"),
        ({"sleep_mode": "signs", "sleep_signs": [PHONE]}, "invalid_format"),
        ({"sleep_mode": "dreaming"}, "invalid_format"),
        ({"bed_entity": PHONE}, "invalid_format"),  # a switch is no bed
        ({"bed_entity": "binary_sensor.nothing"}, "not_found"),
        ({"bed_entity": "nodot"}, "invalid_format"),
        ({"sleep_signs": [LAMP]}, "invalid_format"),  # a light is no sign
        (
            {"sleep_signs": [f"switch.s{i}" for i in range(6)]},
            "invalid_format",
        ),
        (
            {"sleep_against": [f"light.l{i}" for i in range(6)]},
            "invalid_format",
        ),
        ({"sleep_against": ["sensor.hall_lux"]}, "invalid_format"),
        ({"sleep_against": ["light.nothing"]}, "not_found"),
        ({"sleep_room": "no-such-room"}, "not_found"),
        ({"sleep_signs": "switch.a"}, "invalid_format"),
    ],
)
async def test_sleep_rejections_store_nothing(
    hass: HomeAssistant, hass_ws_client, fields: dict[str, Any], code: str
) -> None:
    _sleep_states(hass)
    entry = await _start(hass, _person(ALEX, "Alex"))
    client = await hass_ws_client(hass)
    before = {k: dict(v.data) for k, v in entry.subentries.items()}
    res = await _send(client, "person/save", person=ROBIN, **fields)
    assert not res["success"]
    alex_id = next(iter(entry.subentries))
    res = await _send(client, "person/save", person_id=alex_id, person=ALEX, **fields)
    assert not res["success"]
    assert res["error"]["code"] == code
    assert {k: dict(v.data) for k, v in entry.subentries.items()} == before
    assert len(entry.subentries) == 1


async def test_entities_of_the_household_and_disabled_ones_are_refused(
    hass: HomeAssistant, hass_ws_client
) -> None:
    from homeassistant.helpers import entity_registry as er

    _sleep_states(hass)
    entry = await _start(hass, _person(ALEX, "Alex"))
    registry = er.async_get(hass)
    ours = registry.async_get_or_create(
        "switch", DOMAIN, "home_holidays", config_entry=entry
    )
    place = registry.async_get_or_create(
        "binary_sensor", DOMAIN, "some_place", suggested_object_id="desk_place"
    )
    off = registry.async_get_or_create(
        "binary_sensor",
        "other",
        "off",
        disabled_by=er.RegistryEntryDisabler.USER,
    )
    for entity_id in (ours.entity_id, place.entity_id):
        hass.states.async_set(entity_id, "off")
    client = await hass_ws_client(hass)
    alex_id = next(iter(entry.subentries))
    for entity_id in (ours.entity_id, off.entity_id):
        res = await _send(
            client,
            "person/save",
            person_id=alex_id,
            person=ALEX,
            sleep_against=[entity_id],
        )
        assert res["error"]["code"] == "invalid_format"
    # A place of Silly Walks (of a floor) is read like any entity.
    res = await _send(
        client,
        "person/save",
        person_id=alex_id,
        person=ALEX,
        bed_entity=place.entity_id,
    )
    assert res["success"], res
    res = await _send(client, "setup")
    ids = [c["entity_id"] for c in res["result"]["bed_candidates"]]
    assert place.entity_id in ids
    assert off.entity_id not in ids
    assert ours.entity_id not in [
        c["entity_id"] for c in res["result"]["against_candidates"]
    ]


async def test_the_room_of_the_moon_is_an_area_or_a_drawn_room(
    hass: HomeAssistant, hass_ws_client
) -> None:
    from homeassistant.helpers import area_registry as ar

    _sleep_states(hass)
    entry = await _start(hass, _person(ALEX, "Alex"))
    area = ar.async_get(hass).async_create("Study")
    alex_id = next(iter(entry.subentries))
    client = await hass_ws_client(hass)
    res = await _send(
        client, "person/save", person_id=alex_id, person=ALEX, sleep_room=area.id
    )
    assert res["success"], res
    assert entry.subentries[alex_id].data["sleep_room"] == area.id
    res = await _send(
        client, "person/save", person_id=alex_id, person=ALEX, sleep_room=None
    )
    assert res["success"]
    assert entry.subentries[alex_id].data["sleep_room"] is None


async def test_the_times_are_saved_in_the_right_order_only(
    hass: HomeAssistant, hass_ws_client
) -> None:
    _states(hass)
    entry = await _start(hass, _person(ALEX, "Alex"))
    client = await hass_ws_client(hass)

    res = await _send(client, "save", night_start="21:30")
    assert res["success"]
    assert entry.data["night_start"] == "21:30"
    assert entry.data[CONF_AWAY_MINUTES] == 5
    res = await _send(client, "save", away_minutes=7)
    assert res["success"]
    assert entry.data["night_start"] == "21:30"
    res = await _send(
        client, "save", earliest_wake="04:00", night_end="07:00", latest_wake="10:15"
    )
    assert res["success"]
    res = await _send(client, "setup")
    out = res["result"]
    assert (out["night_start"], out["night_end"]) == ("21:30", "07:00")
    assert (out["earliest_wake"], out["latest_wake"]) == ("04:00", "10:15")
    assert out["away_minutes"] == 7

    before = dict(entry.data)
    for fields in (
        {"earliest_wake": "07:00"},  # not before night_end
        {"latest_wake": "06:59"},  # before night_end
        {"latest_wake": "21:30"},  # not before night_start
        {"night_start": "10:15"},
        {"night_end": "04:00"},
        {"night_start": "25:00"},
        {"night_start": "8:00"},
        {"night_start": "20:60"},
        {"night_start": 2000},
        {"night_end": "10:15", "latest_wake": "10:15", "earliest_wake": "10:15"},
    ):
        res = await _send(client, "save", **fields)
        assert not res["success"], fields
        assert res["error"]["code"] == "invalid_format"
        assert dict(entry.data) == before
    # night_end equal to latest_wake is allowed.
    res = await _send(client, "save", latest_wake="07:00")
    assert res["success"]


async def _stored_person(hass: HomeAssistant, **data: Any):
    _sleep_states(hass)
    alex = _person(ALEX, "Alex")
    alex["data"].update(data)
    entry = await _start(hass, alex)
    return entry, next(iter(entry.subentries))


async def test_signs_in_use_a_deleted_sleep_entity_blocks_nothing(
    hass: HomeAssistant, hass_ws_client
) -> None:
    entry, alex_id = await _stored_person(
        hass,
        sleep_mode="signs",
        bed_entity=BED,
        sleep_signs=[PHONE],
        **{CONF_SLEEP_ENTITY: "input_boolean.gone"},
    )
    client = await hass_ws_client(hass)
    for fields in (
        {"color": PERSON_COLORS[2]},
        {"can_stay_behind": True},
        {"sleep_signs": [PHONE, DESK]},
        {"sleep_mode": "none"},
        {"sleep_mode": "signs"},
    ):
        res = await _send(
            client, "person/save", person_id=alex_id, person=ALEX, **fields
        )
        assert res["success"], (fields, res)
    assert entry.subentries[alex_id].data[CONF_SLEEP_ENTITY] == "input_boolean.gone"
    # Choosing the way and the new entity in one command works.
    res = await _send(
        client,
        "person/save",
        person_id=alex_id,
        person=ALEX,
        sleep_mode="entity",
        sleep_entity=SLEEP,
    )
    assert res["success"], res
    assert entry.subentries[alex_id].data[CONF_SLEEP_ENTITY] == SLEEP


async def test_entity_in_use_a_deleted_bed_or_sign_blocks_nothing(
    hass: HomeAssistant, hass_ws_client
) -> None:
    _entry_, alex_id = await _stored_person(
        hass,
        sleep_mode="entity",
        bed_entity="binary_sensor.gone_bed",
        sleep_signs=["switch.gone_sign"],
        **{CONF_SLEEP_ENTITY: SLEEP},
    )
    client = await hass_ws_client(hass)
    for fields in ({"color": PERSON_COLORS[2]}, {"sleep_entity": SLEEP}):
        res = await _send(
            client, "person/save", person_id=alex_id, person=ALEX, **fields
        )
        assert res["success"], (fields, res)
    # A newly sent entity that does not exist is still refused.
    res = await _send(
        client,
        "person/save",
        person_id=alex_id,
        person=ALEX,
        sleep_entity="input_boolean.nothing",
    )
    assert res["error"]["code"] == "not_found"


async def test_a_deleted_room_does_not_block_a_colour(
    hass: HomeAssistant, hass_ws_client
) -> None:
    entry, alex_id = await _stored_person(hass, sleep_room="gone-room")
    client = await hass_ws_client(hass)
    res = await _send(
        client, "person/save", person_id=alex_id, person=ALEX, color=PERSON_COLORS[2]
    )
    assert res["success"], res
    assert entry.subentries[alex_id].data["sleep_room"] == "gone-room"
    res = await _send(
        client, "person/save", person_id=alex_id, person=ALEX, sleep_room="other"
    )
    assert res["error"]["code"] == "not_found"
