"""The commands that read and save rooms from signals and areas (ADR-0012).

The home, its areas and its entities are invented.
"""

from __future__ import annotations

from typing import Any

import pytest
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import floor_registry as fr
from homeassistant.setup import async_setup_component
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.silly_walks.config_flow import async_ensure_rooms_entry
from custom_components.silly_walks.const import (
    CONF_ENTRY_TYPE,
    CONF_HIDDEN_AREAS,
    CONF_HIDDEN_FLOORS,
    CONF_OUTDOOR_AREAS,
    CONF_PERSON,
    CONF_PLAIN,
    CONF_SIGNALS,
    DOMAIN,
    ENTRY_HOUSEHOLD,
    HOUSEHOLD_UNIQUE_ID,
    ROOMS_UNIQUE_ID,
    SUBENTRY_PERSON,
    SUBENTRY_SIGNAL_ROOM,
)
from custom_components.silly_walks.engine.signals import SIGNALS_MAX
from custom_components.silly_walks.pictures import DAY

from .test_coordinator import _setup
from .test_model import _box, floor, room, sensor

ROOM = f"{DOMAIN}/room"
ROOM_SAVE = f"{DOMAIN}/room/save"
AREAS = f"{DOMAIN}/areas"
AREAS_SAVE = f"{DOMAIN}/areas/save"
TAKE = f"{DOMAIN}/areas/take_detectors"
PAGE_SAVE = f"{DOMAIN}/page/save"
PROGRESS = f"{DOMAIN}/setup/progress"
PROGRESS_SAVE = f"{DOMAIN}/setup/progress/save"

ALL = (
    {"type": ROOM, "area_id": "x"},
    {"type": ROOM_SAVE, "area_id": "x", "signals": []},
    {"type": AREAS},
    {
        "type": AREAS_SAVE,
        "hidden_floors": [],
        "hidden_areas": [],
        "outdoor_areas": [],
    },
    {"type": TAKE},
    {"type": PAGE_SAVE, "plain": True},
    {"type": PROGRESS},
    {"type": PROGRESS_SAVE, "step": 2, "left_out": [], "done": False},
)


@pytest.fixture(autouse=True)
async def component(hass: HomeAssistant) -> None:
    assert await async_setup_component(hass, DOMAIN, {})


def _entity(
    hass: HomeAssistant,
    entity_id: str,
    state: str = "off",
    area_id: str | None = None,
    device_class: str | None = None,
    **registry: Any,
) -> None:
    domain, name = entity_id.split(".")
    entry = er.async_get(hass).async_get_or_create(
        domain, "test", name, suggested_object_id=name, **registry
    )
    assert entry.entity_id == entity_id
    if area_id is not None:
        er.async_get(hass).async_update_entity(entity_id, area_id=area_id)
    attributes = {"device_class": device_class} if device_class else {}
    hass.states.async_set(entity_id, state, attributes)


@pytest.fixture
def home(hass: HomeAssistant) -> dict[str, str]:
    """Ground floor with Kitchen and Study, Garden without a floor."""
    floors = fr.async_get(hass)
    areas = ar.async_get(hass)
    ground = floors.async_create("Ground", level=0)
    attic = floors.async_create("Attic", level=2)
    kitchen = areas.async_create("Kitchen", floor_id=ground.floor_id)
    study = areas.async_create("Study", floor_id=ground.floor_id)
    loft = areas.async_create("Loft", floor_id=attic.floor_id)
    garden = areas.async_create("Garden")
    _entity(
        hass, "binary_sensor.kitchen_motion", area_id=kitchen.id, device_class="motion"
    )
    _entity(hass, "binary_sensor.study_motion", area_id=study.id, device_class="motion")
    _entity(hass, "light.kitchen_light", area_id=kitchen.id)
    _entity(hass, "button.doorbell", "unknown")
    _entity(hass, "sensor.temperature", "20")
    _entity(
        hass,
        "binary_sensor.off_motion",
        device_class="motion",
        disabled_by=er.RegistryEntryDisabler.USER,
    )
    _entity(
        hass,
        "binary_sensor.hidden_motion",
        device_class="motion",
        hidden_by=er.RegistryEntryHider.USER,
    )
    _entity(
        hass,
        "binary_sensor.diag_motion",
        device_class="motion",
        entity_category=er.EntityCategory.DIAGNOSTIC,
    )
    return {
        "ground": ground.floor_id,
        "attic": attic.floor_id,
        "kitchen": kitchen.id,
        "study": study.id,
        "loft": loft.id,
        "garden": garden.id,
    }


def _rooms_entry(hass: HomeAssistant):
    return hass.config_entries.async_entry_for_domain_unique_id(DOMAIN, ROOMS_UNIQUE_ID)


def _stored(hass: HomeAssistant) -> dict[str, list[dict[str, Any]]]:
    entry = _rooms_entry(hass)
    if entry is None:
        return {}
    return {
        s.unique_id: list(s.data[CONF_SIGNALS])
        for s in entry.subentries.values()
        if s.subentry_type == SUBENTRY_SIGNAL_ROOM
    }


async def _call(client, message: dict[str, Any]) -> dict[str, Any]:
    await client.send_json_auto_id(message)
    return await client.receive_json()


def _signal(entity_id: str, role: str = "present", minutes: int = 5) -> dict[str, Any]:
    return {"entity_id": entity_id, "role": role, "minutes": minutes}


# -- rights -----------------------------------------------------------------------


@pytest.mark.parametrize("message", ALL, ids=[m["type"] for m in ALL])
async def test_no_admin_no_answer_no_change(
    hass: HomeAssistant,
    hass_ws_client,
    hass_admin_user,
    home,
    message: dict[str, Any],
) -> None:
    hass_admin_user.groups = []
    hass_admin_user.invalidate_cache()
    client = await hass_ws_client(hass)
    if "area_id" in message:
        message = {**message, "area_id": home["kitchen"]}

    answer = await _call(client, message)

    assert answer["success"] is False
    assert answer["error"]["code"] == "unauthorized"
    assert _rooms_entry(hass) is None


# -- room ---------------------------------------------------------------------------


async def test_room_answers_candidates_with_defaults(
    hass: HomeAssistant, hass_ws_client, home
) -> None:
    client = await hass_ws_client(hass)

    answer = await _call(client, {"type": ROOM, "area_id": home["kitchen"]})

    assert answer["success"]
    result = answer["result"]
    assert result["name"] == "Kitchen"
    assert result["drawn"] is False
    assert result["signals"] == []
    by_id = {c["entity_id"]: c for c in result["candidates"]}
    # The temperature is no signal; disabled, hidden and diagnostic are left out.
    assert sorted(by_id) == [
        "binary_sensor.kitchen_motion",
        "binary_sensor.study_motion",
        "button.doorbell",
        "light.kitchen_light",
    ]
    assert by_id["binary_sensor.kitchen_motion"] == {
        "entity_id": "binary_sensor.kitchen_motion",
        "role": "present",
        "minutes": 5,
        "min_minutes": 0,
        "detector": True,
        "domain": "binary_sensor",
        "device_class": "motion",
        "here": True,
    }
    assert by_id["binary_sensor.study_motion"]["here"] is False
    assert by_id["light.kitchen_light"]["role"] == "holds"
    assert by_id["light.kitchen_light"]["minutes"] == 0
    assert by_id["light.kitchen_light"]["detector"] is False
    assert by_id["button.doorbell"]["minutes"] == 30
    assert by_id["button.doorbell"]["min_minutes"] == 1


async def test_room_here_follows_the_device(
    hass: HomeAssistant, hass_ws_client, home, device_registry
) -> None:
    other = MockConfigEntry(domain="test")
    other.add_to_hass(hass)
    device = device_registry.async_get_or_create(
        config_entry_id=other.entry_id, identifiers={("test", "1")}, name="Lamp"
    )
    device_registry.async_update_device(device.id, area_id=home["study"])
    _entity(
        hass,
        "binary_sensor.lamp_motion",
        device_class="motion",
        device_id=device.id,
        config_entry=other,
    )
    client = await hass_ws_client(hass)

    answer = await _call(client, {"type": ROOM, "area_id": home["study"]})

    by_id = {c["entity_id"]: c for c in answer["result"]["candidates"]}
    assert by_id["binary_sensor.lamp_motion"]["here"] is True


async def test_room_unknown_area(hass: HomeAssistant, hass_ws_client, home) -> None:
    client = await hass_ws_client(hass)
    answer = await _call(client, {"type": ROOM, "area_id": "nowhere"})
    assert answer["error"]["code"] == "not_found"


async def test_room_drawn_claims_the_area(
    hass: HomeAssistant, hass_ws_client, home, mock_upstream
) -> None:
    top = floor(
        hass,
        sensor("study", "Study"),
        room("study_room", "Study", [_box(0.0, 0.0, 3.0, 3.0)]),
    )
    await _setup(hass, top)
    client = await hass_ws_client(hass)

    study = await _call(client, {"type": ROOM, "area_id": home["study"]})
    kitchen = await _call(client, {"type": ROOM, "area_id": home["kitchen"]})

    assert study["result"]["drawn"] is True
    assert kitchen["result"]["drawn"] is False


async def test_room_save_then_read(hass: HomeAssistant, hass_ws_client, home) -> None:
    client = await hass_ws_client(hass)
    signals = [
        _signal("binary_sensor.kitchen_motion", "present", 7),
        _signal("light.kitchen_light", "holds", 0),
    ]

    saved = await _call(
        client, {"type": ROOM_SAVE, "area_id": home["kitchen"], "signals": signals}
    )
    await hass.async_block_till_done()

    assert saved["success"] and saved["result"] == {}
    assert _stored(hass) == {home["kitchen"]: signals}
    entry = _rooms_entry(hass)
    assert entry.state is ConfigEntryState.LOADED
    assert [s.title for s in entry.subentries.values()] == ["Kitchen"]

    answer = await _call(client, {"type": ROOM, "area_id": home["kitchen"]})
    shown = answer["result"]["signals"]
    assert [(s["entity_id"], s["role"], s["minutes"]) for s in shown] == [
        ("binary_sensor.kitchen_motion", "present", 7),
        ("light.kitchen_light", "holds", 0),
    ]
    assert shown[0]["detector"] is True
    # A saved signal stays among the candidates: the page filters by choice.
    assert "binary_sensor.kitchen_motion" in {
        c["entity_id"] for c in answer["result"]["candidates"]
    }


async def test_room_save_again_replaces_and_an_empty_list_is_stored(
    hass: HomeAssistant, hass_ws_client, home
) -> None:
    client = await hass_ws_client(hass)
    first = [_signal("binary_sensor.kitchen_motion")]
    await _call(
        client, {"type": ROOM_SAVE, "area_id": home["kitchen"], "signals": first}
    )
    await _call(client, {"type": ROOM_SAVE, "area_id": home["kitchen"], "signals": []})
    await hass.async_block_till_done()

    assert _stored(hass) == {home["kitchen"]: []}
    assert len(_rooms_entry(hass).subentries) == 1


async def test_first_save_makes_the_entry_once_and_reloads_no_floor(
    hass: HomeAssistant, hass_ws_client, home, mock_upstream
) -> None:
    top = floor(hass, sensor("study", "Study"))
    coordinator = await _setup(hass, top)
    sources = len(mock_upstream.created)
    client = await hass_ws_client(hass)
    assert _rooms_entry(hass) is None

    for area in ("kitchen", "study"):
        await _call(
            client,
            {
                "type": ROOM_SAVE,
                "area_id": home[area],
                "signals": [_signal(f"binary_sensor.{area}_motion")],
            },
        )
    await hass.async_block_till_done()

    assert len(hass.config_entries.async_entries(DOMAIN)) == 2
    assert top.state is ConfigEntryState.LOADED
    assert top.runtime_data.coordinator is coordinator
    assert len(mock_upstream.created) == sources
    # The entity follows the save, without a reload.
    registry = er.async_get(hass)
    for subentry_id in _rooms_entry(hass).subentries:
        assert registry.async_get_entity_id(
            "binary_sensor", DOMAIN, f"{subentry_id}_occupied"
        )


async def test_page_save_makes_the_entry_keeps_the_value_and_reloads_no_floor(
    hass: HomeAssistant, hass_ws_client, home, mock_upstream
) -> None:
    top = floor(hass, sensor("study", "Study"))
    coordinator = await _setup(hass, top)
    sources = len(mock_upstream.created)
    client = await hass_ws_client(hass)
    assert _rooms_entry(hass) is None

    answer = await _call(client, {"type": PAGE_SAVE, "plain": True})
    await hass.async_block_till_done()

    assert answer["success"] and answer["result"] == {}
    assert _rooms_entry(hass).data[CONF_PLAIN] is True
    assert top.state is ConfigEntryState.LOADED
    assert top.runtime_data.coordinator is coordinator
    assert len(mock_upstream.created) == sources

    # Saving the areas afterwards keeps it.
    await _call(
        client,
        {
            "type": AREAS_SAVE,
            "hidden_floors": [],
            "hidden_areas": [],
            "outdoor_areas": [],
        },
    )
    assert _rooms_entry(hass).data[CONF_PLAIN] is True
    await _call(client, {"type": PAGE_SAVE, "plain": False})
    assert _rooms_entry(hass).data[CONF_PLAIN] is False


async def test_page_save_wants_a_bool(
    hass: HomeAssistant, hass_ws_client, home
) -> None:
    client = await hass_ws_client(hass)
    answer = await _call(client, {"type": PAGE_SAVE, "plain": "yes"})
    assert not answer["success"]
    assert _rooms_entry(hass) is None


# -- step by step --------------------------------------------------------------------


async def test_progress_before_and_after_saving_reloads_no_floor(
    hass: HomeAssistant, hass_ws_client, home, mock_upstream
) -> None:
    top = floor(hass, sensor("study", "Study"))
    coordinator = await _setup(hass, top)
    sources = len(mock_upstream.created)
    client = await hass_ws_client(hass)

    before = await _call(client, {"type": PROGRESS})
    assert before["result"] == {
        "step": 1,
        "left_out": [],
        "done": False,
        "started": False,
        "fresh": True,
    }

    saved = await _call(
        client,
        {
            "type": PROGRESS_SAVE,
            "step": 6,
            "left_out": ["people", "picture"],
            "done": True,
        },
    )
    await hass.async_block_till_done()
    assert saved["success"] and saved["result"] == {}

    after = await _call(client, {"type": PROGRESS})
    assert after["result"] == {
        "step": 6,
        "left_out": ["people", "picture"],
        "done": True,
        "started": True,
        "fresh": True,
    }
    assert top.state is ConfigEntryState.LOADED
    assert top.runtime_data.coordinator is coordinator
    assert len(mock_upstream.created) == sources


async def test_fresh_is_false_with_a_room_from_signals(
    hass: HomeAssistant, hass_ws_client, home
) -> None:
    client = await hass_ws_client(hass)
    await _call(client, {"type": ROOM_SAVE, "area_id": home["kitchen"], "signals": []})
    answer = await _call(client, {"type": PROGRESS})
    assert answer["result"]["fresh"] is False
    assert answer["result"]["started"] is False


async def test_fresh_is_false_with_a_person(
    hass: HomeAssistant, hass_ws_client, home
) -> None:
    MockConfigEntry(
        domain=DOMAIN,
        unique_id=HOUSEHOLD_UNIQUE_ID,
        data={CONF_ENTRY_TYPE: ENTRY_HOUSEHOLD},
        subentries_data=[
            {
                "data": {CONF_PERSON: "person.alex"},
                "subentry_type": SUBENTRY_PERSON,
                "title": "Alex",
                "unique_id": "person.alex",
            }
        ],
    ).add_to_hass(hass)
    client = await hass_ws_client(hass)
    answer = await _call(client, {"type": PROGRESS})
    assert answer["result"]["fresh"] is False


async def test_fresh_is_false_with_a_picture(
    hass: HomeAssistant, hass_ws_client, home, mock_upstream
) -> None:
    top = floor(hass, sensor("study", "Study"))
    await _setup(hass, top)
    hass.data[f"{DOMAIN}_picture_cache"] = {top.entry_id: {DAY: {"fits": True}}}
    client = await hass_ws_client(hass)
    answer = await _call(client, {"type": PROGRESS})
    assert answer["result"]["fresh"] is False


@pytest.mark.parametrize(
    "stored",
    [
        "x",
        {"step": 0, "left_out": [], "done": False},
        {"step": 7, "left_out": [], "done": False},
        {"step": True, "left_out": [], "done": False},
        {"step": 2, "left_out": ["nope"], "done": False},
        {"step": 2, "left_out": ["rooms", "rooms"], "done": False},
        {"step": 2, "left_out": [], "done": "no"},
        {"step": 2, "left_out": [], "done": 1},
        {"step": 2, "done": False},
    ],
)
async def test_stored_progress_of_another_shape_reads_as_not_started(
    hass: HomeAssistant, hass_ws_client, home, stored
) -> None:
    entry = await async_ensure_rooms_entry(hass)
    hass.config_entries.async_update_entry(entry, data={**entry.data, "setup": stored})
    client = await hass_ws_client(hass)
    answer = await _call(client, {"type": PROGRESS})
    assert answer["result"]["started"] is False
    assert answer["result"]["step"] == 1


@pytest.mark.parametrize(
    "message",
    [
        {"step": 0, "left_out": [], "done": False},
        {"step": 7, "left_out": [], "done": False},
        {"step": True, "left_out": [], "done": False},
        {"step": "2", "left_out": [], "done": False},
        {"step": 2, "left_out": ["nope"], "done": False},
        {"step": 2, "left_out": ["rooms", "rooms"], "done": False},
        {"step": 2, "left_out": "rooms", "done": False},
        {"step": 2, "left_out": [], "done": "yes"},
        {"step": 2, "left_out": []},
    ],
)
async def test_progress_save_rejects_and_stores_nothing(
    hass: HomeAssistant, hass_ws_client, home, message
) -> None:
    client = await hass_ws_client(hass)
    answer = await _call(client, {"type": PROGRESS_SAVE, **message})
    assert not answer["success"]
    assert answer["error"]["code"] == "invalid_format"
    assert _rooms_entry(hass) is None


_MOTION = "binary_sensor.kitchen_motion"


@pytest.mark.parametrize(
    "signals",
    [
        [_signal(_MOTION), _signal(_MOTION)],
        [_signal(f"light.l{i}", "holds", 0) for i in range(SIGNALS_MAX + 1)],
        [_signal("sensor.temperature")],
        [_signal("cover.garage")],
        [_signal(_MOTION, "sometimes")],
        [_signal(_MOTION, "present", 241)],
        [_signal(_MOTION, "present", -1)],
        [_signal(_MOTION, "present", 1.5)],
        [_signal(_MOTION, "present", True)],
        [_signal("button.doorbell", "present", 0)],
        [{"entity_id": _MOTION, "role": "present"}],
        [_MOTION],
    ],
    ids=[
        "twice",
        "too_many",
        "not_a_signal",
        "other_domain",
        "bad_role",
        "too_long",
        "negative",
        "fraction",
        "bool",
        "below_min",
        "no_minutes",
        "not_an_object",
    ],
)
async def test_room_save_rejects_and_stores_nothing(
    hass: HomeAssistant, hass_ws_client, home, signals: list[Any]
) -> None:
    client = await hass_ws_client(hass)

    answer = await _call(
        client, {"type": ROOM_SAVE, "area_id": home["kitchen"], "signals": signals}
    )

    assert answer["error"]["code"] == "invalid_format"
    assert _rooms_entry(hass) is None


async def test_room_save_refuses_an_own_entity(
    hass: HomeAssistant, hass_ws_client, home
) -> None:
    er.async_get(hass).async_get_or_create(
        "binary_sensor", DOMAIN, "mine", suggested_object_id="mine"
    )
    hass.states.async_set("binary_sensor.mine", "off", {"device_class": "motion"})
    client = await hass_ws_client(hass)

    answer = await _call(
        client,
        {
            "type": ROOM_SAVE,
            "area_id": home["kitchen"],
            "signals": [_signal("binary_sensor.mine")],
        },
    )

    assert answer["error"]["code"] == "invalid_format"
    assert _rooms_entry(hass) is None


async def test_room_save_unknown_area(
    hass: HomeAssistant, hass_ws_client, home
) -> None:
    client = await hass_ws_client(hass)
    answer = await _call(
        client, {"type": ROOM_SAVE, "area_id": "nowhere", "signals": []}
    )
    assert answer["error"]["code"] == "not_found"
    assert _rooms_entry(hass) is None


async def test_room_raises_saved_minutes_to_the_minimum_of_the_kind(
    hass: HomeAssistant, hass_ws_client, home
) -> None:
    client = await hass_ws_client(hass)
    await _call(
        client,
        {
            "type": ROOM_SAVE,
            "area_id": home["kitchen"],
            "signals": [_signal("binary_sensor.kitchen_motion", "present", 0)],
        },
    )
    # The same entity is a door later: it counts from a moment, one minute at least.
    hass.states.async_set(
        "binary_sensor.kitchen_motion", "off", {"device_class": "door"}
    )

    answer = await _call(client, {"type": ROOM, "area_id": home["kitchen"]})

    shown = answer["result"]["signals"][0]
    assert (shown["min_minutes"], shown["minutes"]) == (1, 1)
    # What the page sends back is valid.
    saved = await _call(
        client,
        {
            "type": ROOM_SAVE,
            "area_id": home["kitchen"],
            "signals": [_signal(shown["entity_id"], shown["role"], shown["minutes"])],
        },
    )
    assert saved["success"]


async def test_room_save_refuses_an_entity_id_without_a_dot(
    hass: HomeAssistant, hass_ws_client, home
) -> None:
    client = await hass_ws_client(hass)
    answer = await _call(
        client,
        {
            "type": ROOM_SAVE,
            "area_id": home["kitchen"],
            "signals": [_signal("light")],
        },
    )
    assert answer["error"]["code"] == "invalid_format"
    assert _rooms_entry(hass) is None


# -- areas --------------------------------------------------------------------------


async def test_areas_answer(hass: HomeAssistant, hass_ws_client, home) -> None:
    # The floor entry is called "Top floor": a registry floor of that name has a plan.
    fr.async_get(hass).async_create("Top floor", level=1)
    floor(hass, sensor("study", "Study"))
    client = await hass_ws_client(hass)
    await _call(
        client,
        {
            "type": ROOM_SAVE,
            "area_id": home["kitchen"],
            "signals": [_signal(_MOTION)],
        },
    )
    await _call(
        client,
        {
            "type": AREAS_SAVE,
            "hidden_floors": [home["attic"]],
            "hidden_areas": [home["study"]],
            "outdoor_areas": [home["garden"]],
        },
    )

    answer = await _call(client, {"type": AREAS})

    result = answer["result"]
    floors = {f["name"]: f for f in result["floors"]}
    assert sorted(floors) == ["Attic", "Ground", "Top floor"]
    assert floors["Ground"]["level"] == 0
    assert floors["Ground"]["has_plan"] is False
    assert floors["Top floor"]["has_plan"] is True
    assert floors["Attic"]["hidden"] is True
    assert floors["Ground"]["hidden"] is False
    ground = {a["name"]: a for a in floors["Ground"]["areas"]}
    assert ground["Kitchen"] == {
        "id": home["kitchen"],
        "name": "Kitchen",
        "hidden": False,
        "outdoors": False,
        "saved": True,
    }
    assert ground["Study"]["hidden"] is True
    assert ground["Study"]["saved"] is False
    assert [a["name"] for a in floors["Attic"]["areas"]] == ["Loft"]
    assert [(a["name"], a["outdoors"]) for a in result["other"]] == [("Garden", True)]


async def test_floors_stand_in_the_same_order_on_both_pages(
    hass: HomeAssistant, hass_ws_client
) -> None:
    """*Today* (the overview) and Setup use one order: highest level first, then
    floors without a level, not the order of the registry."""
    floors = fr.async_get(hass)
    areas = ar.async_get(hass)
    for name, level in (("Cellar", -1), ("Shed", None), ("Attic", 2), ("Ground", 0)):
        created = floors.async_create(name, level=level)
        areas.async_create(f"{name} room", floor_id=created.floor_id)
    client = await hass_ws_client(hass)

    setup = await _call(client, {"type": AREAS})
    await client.send_json_auto_id({"type": "silly_walks/overview"})
    assert (await client.receive_json())["success"]
    overview = (await client.receive_json())["event"]

    expected = ["Attic", "Ground", "Cellar", "Shed"]
    assert [f["name"] for f in setup["result"]["floors"]] == expected
    assert [f["name"] for f in overview["floors"]] == expected


async def test_areas_without_the_entry(
    hass: HomeAssistant, hass_ws_client, home
) -> None:
    client = await hass_ws_client(hass)
    answer = await _call(client, {"type": AREAS})
    assert answer["success"]
    assert _rooms_entry(hass) is None
    assert all(not f["hidden"] for f in answer["result"]["floors"])


async def test_areas_save_replaces_and_drops_unknown_ids(
    hass: HomeAssistant, hass_ws_client, home
) -> None:
    client = await hass_ws_client(hass)

    answer = await _call(
        client,
        {
            "type": AREAS_SAVE,
            "hidden_floors": [home["attic"], "nofloor"],
            "hidden_areas": [home["study"], "noarea"],
            "outdoor_areas": [home["garden"]],
        },
    )
    await hass.async_block_till_done()

    assert answer["success"] and answer["result"] == {}
    entry = _rooms_entry(hass)
    assert entry.data[CONF_HIDDEN_FLOORS] == [home["attic"]]
    assert entry.data[CONF_HIDDEN_AREAS] == [home["study"]]
    assert entry.data[CONF_OUTDOOR_AREAS] == [home["garden"]]

    await _call(
        client,
        {
            "type": AREAS_SAVE,
            "hidden_floors": [],
            "hidden_areas": [],
            "outdoor_areas": [],
        },
    )
    entry = _rooms_entry(hass)
    assert entry.data[CONF_HIDDEN_FLOORS] == []
    assert entry.data[CONF_HIDDEN_AREAS] == []
    assert entry.data[CONF_OUTDOOR_AREAS] == []


async def test_a_floor_with_a_plan_cannot_be_hidden(
    hass: HomeAssistant, hass_ws_client, home
) -> None:
    planned = fr.async_get(hass).async_create("Top floor", level=1)
    floor(hass, sensor("study", "Study"))
    client = await hass_ws_client(hass)

    answer = await _call(
        client,
        {
            "type": AREAS_SAVE,
            "hidden_floors": [planned.floor_id],
            "hidden_areas": [],
            "outdoor_areas": [],
        },
    )

    assert answer["error"]["code"] == "invalid_format"
    assert _rooms_entry(hass) is None


async def test_a_floor_that_got_a_plan_is_no_longer_hidden(
    hass: HomeAssistant, hass_ws_client, home
) -> None:
    client = await hass_ws_client(hass)
    planned = fr.async_get(hass).async_create("Top floor", level=1)
    await _call(
        client,
        {
            "type": AREAS_SAVE,
            "hidden_floors": [planned.floor_id],
            "hidden_areas": [],
            "outdoor_areas": [],
        },
    )
    floor(hass, sensor("study", "Study"))

    answer = await _call(client, {"type": AREAS})

    shown = {f["name"]: f for f in answer["result"]["floors"]}["Top floor"]
    assert shown["has_plan"] is True
    assert shown["hidden"] is False


# -- take_detectors ------------------------------------------------------------------


async def test_take_detectors_twice_and_an_empty_room_is_left_alone(
    hass: HomeAssistant, hass_ws_client, home
) -> None:
    client = await hass_ws_client(hass)
    # The Study was set up and has nothing.
    await _call(client, {"type": ROOM_SAVE, "area_id": home["study"], "signals": []})

    first = await _call(client, {"type": TAKE})
    await hass.async_block_till_done()
    second = await _call(client, {"type": TAKE})
    await hass.async_block_till_done()

    assert first["result"] == {"rooms": 1}
    assert second["result"] == {"rooms": 0}
    assert _stored(hass) == {
        home["study"]: [],
        home["kitchen"]: [_signal(_MOTION, "present", 5)],
    }


async def test_take_detectors_without_any_saves_nothing(
    hass: HomeAssistant, hass_ws_client
) -> None:
    client = await hass_ws_client(hass)
    answer = await _call(client, {"type": TAKE})
    assert answer["result"] == {"rooms": 0}
    assert _rooms_entry(hass) is None
