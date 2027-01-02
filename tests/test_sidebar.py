"""The sidebar entry of users who are switched off (ADR-0015, #320).

Alex is the admin, Robin and Sam are other people; all invented.
"""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Any
from unittest.mock import patch

import pytest
from homeassistant.components.frontend.storage import async_user_store
from homeassistant.core import HomeAssistant
from homeassistant.setup import async_setup_component
from pytest_homeassistant_custom_component.common import MockConfigEntry, MockUser

from custom_components.silly_walks import sidebar
from custom_components.silly_walks.const import DOMAIN

from .conftest import FakeUpstream
from .test_coordinator import _setup
from .test_viewers import _send, _store, _switch
from .test_websocket import _flat

OTHERS = ["lovelace", "map"]


@pytest.fixture(autouse=True)
def config_dir(hass: HomeAssistant, tmp_path: Path) -> Path:
    hass.config.config_dir = str(tmp_path)
    return tmp_path


@pytest.fixture(autouse=True)
async def component(hass: HomeAssistant, config_dir: Path) -> None:
    assert await async_setup_component(hass, DOMAIN, {})


@pytest.fixture
def alex(hass_admin_user: MockUser) -> MockUser:
    hass_admin_user.name = "Alex"
    return hass_admin_user


@pytest.fixture
def robin(hass_read_only_user: MockUser) -> MockUser:
    hass_read_only_user.name = "Robin"
    return hass_read_only_user


@pytest.fixture
async def entry(
    hass: HomeAssistant, mock_upstream: FakeUpstream, alex: MockUser, robin: MockUser
) -> MockConfigEntry:
    floor = _flat(hass)
    await _setup(hass, floor)
    return floor


async def _value(hass: HomeAssistant, user: MockUser) -> Any:
    return (await async_user_store(hass, user.id)).data.get("sidebar")


async def _seed(hass: HomeAssistant, user: MockUser, value: Any) -> None:
    await (await async_user_store(hass, user.id)).async_set_item("sidebar", value)


async def _off(hass: HomeAssistant, *users: MockUser) -> None:
    await _store(hass, [user.id for user in users])
    await sidebar.async_sync(hass)


async def test_off_hides_and_on_shows_once(
    hass: HomeAssistant, entry: MockConfigEntry, robin: MockUser
) -> None:
    order = ["map", "lovelace"]
    await _seed(hass, robin, {"hiddenPanels": list(OTHERS), "panelOrder": order})

    await _off(hass, robin)
    assert await _value(hass, robin) == {
        "hiddenPanels": [*OTHERS, DOMAIN],
        "panelOrder": order,
    }
    # A second sync writes nothing.
    with patch.object(sidebar, "_write") as write:
        await sidebar.async_sync(hass)
    write.assert_not_called()

    await _off(hass)
    assert await _value(hass, robin) == {"hiddenPanels": OTHERS, "panelOrder": order}
    with patch.object(sidebar, "_write") as write:
        await sidebar.async_sync(hass)
    write.assert_not_called()


async def test_switching_over_the_command_follows_at_once(
    hass: HomeAssistant,
    hass_ws_client,
    entry: MockConfigEntry,
    robin: MockUser,
) -> None:
    await _seed(hass, robin, {"hiddenPanels": []})
    admin = await hass_ws_client(hass)
    await _switch(admin, robin, on=False)
    assert (await _value(hass, robin))["hiddenPanels"] == [DOMAIN]
    await _switch(admin, robin, on=True)
    assert (await _value(hass, robin))["hiddenPanels"] == []


async def test_no_list_waits_for_the_browser_and_merges_it(
    hass: HomeAssistant,
    hass_ws_client,
    hass_read_only_access_token: str,
    entry: MockConfigEntry,
    robin: MockUser,
) -> None:
    await _off(hass, robin)
    # Nothing is written: the pages the user hid would come back.
    assert await _value(hass, robin) is None

    reader = await hass_ws_client(hass, hass_read_only_access_token)
    result = await _send(reader, "sidebar", known=["map", "map", 3])
    assert result["success"] and result["result"] == {}
    assert await _value(hass, robin) == {"hiddenPanels": ["map", DOMAIN]}

    # Later messages change nothing.
    await _send(reader, "sidebar", known=[])
    assert await _value(hass, robin) == {"hiddenPanels": ["map", DOMAIN]}


async def test_the_browser_list_of_somebody_who_is_on_is_ignored(
    hass: HomeAssistant,
    hass_ws_client,
    hass_read_only_access_token: str,
    entry: MockConfigEntry,
    robin: MockUser,
) -> None:
    reader = await hass_ws_client(hass, hass_read_only_access_token)
    assert (await _send(reader, "sidebar", known=["map"]))["success"]
    assert await _value(hass, robin) is None


async def test_the_command_answers_empty_whatever_happens(
    hass: HomeAssistant,
    hass_ws_client,
    hass_read_only_access_token: str,
    entry: MockConfigEntry,
    robin: MockUser,
) -> None:
    await _off(hass, robin)
    reader = await hass_ws_client(hass, hass_read_only_access_token)
    too_many = [f"panel{n}" for n in range(201)]
    for fields in ({}, {"known": "text"}, {"known": too_many}, {"known": None}):
        result = await _send(reader, "sidebar", **fields)
        assert result["success"] and result["result"] == {}, fields
    # A list that is too long counts as none: still waiting.
    assert await _value(hass, robin) is None
    with patch.object(sidebar, "_sync", side_effect=RuntimeError("broken")):
        result = await _send(reader, "sidebar", known=[])
    assert result["success"] and result["result"] == {}


async def test_a_list_created_here_is_removed_again(
    hass: HomeAssistant,
    hass_ws_client,
    hass_read_only_access_token: str,
    entry: MockConfigEntry,
    robin: MockUser,
) -> None:
    await _off(hass, robin)
    reader = await hass_ws_client(hass, hass_read_only_access_token)
    await _send(reader, "sidebar", known=[])
    assert await _value(hass, robin) == {"hiddenPanels": [DOMAIN]}

    await _off(hass)
    assert "sidebar" not in (await async_user_store(hass, robin.id)).data


async def test_what_the_user_chose_survives(
    hass: HomeAssistant, entry: MockConfigEntry, robin: MockUser, alex: MockUser
) -> None:
    # Robin hid the page before: it stays hidden after the switch back on.
    await _seed(hass, robin, {"hiddenPanels": [DOMAIN, "map"]})
    await _off(hass, robin)
    assert (await _value(hass, robin))["hiddenPanels"] == [DOMAIN, "map"]
    await _off(hass)
    assert (await _value(hass, robin))["hiddenPanels"] == [DOMAIN, "map"]

    # Somebody unhides it by hand while switched off: never hidden again.
    await _seed(hass, alex, {"hiddenPanels": []})
    sam = await hass.auth.async_create_user("Sam")
    await _seed(hass, sam, {"hiddenPanels": []})
    await _off(hass, sam)
    assert (await _value(hass, sam))["hiddenPanels"] == [DOMAIN]
    await _seed(hass, sam, {"hiddenPanels": []})
    await sidebar.async_sync(hass)
    assert (await _value(hass, sam))["hiddenPanels"] == []
    # Switched on, then the user hides it again: it stays theirs.
    await _off(hass)
    await _seed(hass, sam, {"hiddenPanels": [DOMAIN]})
    await _off(hass, sam)
    await _off(hass)
    assert (await _value(hass, sam))["hiddenPanels"] == [DOMAIN]


async def test_an_admin_is_never_hidden(
    hass: HomeAssistant, entry: MockConfigEntry, alex: MockUser
) -> None:
    await _seed(hass, alex, {"hiddenPanels": []})
    await _off(hass, alex)
    assert (await _value(hass, alex))["hiddenPanels"] == []


async def test_a_new_user_who_is_off_is_hidden_and_a_removed_one_forgotten(
    hass: HomeAssistant, entry: MockConfigEntry, robin: MockUser
) -> None:
    sam = await hass.auth.async_create_user("Sam")
    await _seed(hass, sam, {"hiddenPanels": []})
    await _store(hass, [sam.id])
    # The user event alone brings the sync.
    await hass.auth.async_update_user(sam, name="Sam S.")
    await hass.async_block_till_done()
    assert (await _value(hass, sam))["hiddenPanels"] == [DOMAIN]

    state = await sidebar._state(hass)  # noqa: SLF001
    assert state.marks[sam.id] == {"ours": True, "created": False}
    await hass.auth.async_remove_user(sam)
    await hass.async_block_till_done()
    assert sam.id not in state.marks


async def test_removing_the_last_entry_puts_everything_back(
    hass: HomeAssistant,
    hass_ws_client,
    hass_read_only_access_token: str,
    entry: MockConfigEntry,
    robin: MockUser,
    alex: MockUser,
) -> None:
    sam = await hass.auth.async_create_user("Sam")
    await _seed(hass, sam, {"hiddenPanels": ["map"], "panelOrder": ["map"]})
    await _off(hass, robin, sam)
    reader = await hass_ws_client(hass, hass_read_only_access_token)
    assert (await _value(hass, sam))["hiddenPanels"] == ["map", DOMAIN]
    assert await _value(hass, robin) is None
    await _send(reader, "sidebar", known=[])
    assert await _value(hass, robin) == {"hiddenPanels": [DOMAIN]}

    for each in list(hass.config_entries.async_entries(DOMAIN)):
        await hass.config_entries.async_remove(each.entry_id)
    await hass.async_block_till_done()
    assert await _value(hass, sam) == {"hiddenPanels": ["map"], "panelOrder": ["map"]}
    assert await _value(hass, robin) is None
    assert sidebar._DATA_KEY in hass.data  # noqa: SLF001
    state = await sidebar._state(hass)  # noqa: SLF001
    assert state.marks == {}


async def test_a_failing_store_stops_nothing(
    hass: HomeAssistant,
    hass_ws_client,
    entry: MockConfigEntry,
    robin: MockUser,
    alex: MockUser,
    caplog: pytest.LogCaptureFixture,
) -> None:
    await _seed(hass, robin, {"hiddenPanels": []})
    caplog.set_level(logging.WARNING)
    with patch.object(sidebar, "async_user_store", side_effect=OSError("disk")):
        await _off(hass, robin)
        admin = await hass_ws_client(hass)
        result = await _send(admin, "viewers/save", user=robin.id, on=False)
        assert result["success"]
        # Setup of a floor is not stopped either.
        assert await hass.config_entries.async_reload(entry.entry_id)
    assert (await _value(hass, robin))["hiddenPanels"] == []
    ours = "\n".join(
        record.getMessage()
        for record in caplog.records
        if record.name == sidebar.__name__
    )
    assert "sidebar" in ours
    assert robin.id not in ours and "Robin" not in ours

    # Tried again at the next sync.
    await sidebar.async_sync(hass)
    assert (await _value(hass, robin))["hiddenPanels"] == [DOMAIN]
