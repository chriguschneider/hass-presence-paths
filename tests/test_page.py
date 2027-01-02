"""The page in the sidebar (ADR-0011): one panel for all floors, there from the
first floor on, through every reload, and gone with the last floor."""

from __future__ import annotations

from http import HTTPStatus
from unittest.mock import patch

from homeassistant.components.frontend import (
    DATA_EXTRA_MODULE_URL,
    DATA_PANELS,
    EVENT_PANELS_UPDATED,
)
from homeassistant.config_entries import ConfigEntryDisabler, ConfigEntryState
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.silly_walks import page
from custom_components.silly_walks.const import DOMAIN


def _icon_url(hass: HomeAssistant) -> str:
    return page.frontend_url(hass, page.SIDEBAR_ICON_FILENAME)


def _module_urls(hass: HomeAssistant) -> frozenset[str]:
    return hass.data[DATA_EXTRA_MODULE_URL].urls


def _has_page(hass: HomeAssistant) -> bool:
    return DOMAIN in hass.data.get(DATA_PANELS, {})


def _second(hass: HomeAssistant) -> MockConfigEntry:
    entry = MockConfigEntry(domain=DOMAIN, title="Attic", data={CONF_NAME: "Attic"})
    entry.add_to_hass(hass)
    return entry


def _count_panel_updates(hass: HomeAssistant) -> list[object]:
    events: list[object] = []
    hass.bus.async_listen(EVENT_PANELS_UPDATED, events.append)
    return events


async def test_the_panel_as_registered(
    hass: HomeAssistant, config_entry: MockConfigEntry
) -> None:
    assert await hass.config_entries.async_setup(config_entry.entry_id)
    await hass.async_block_till_done()

    panel = hass.data[DATA_PANELS][DOMAIN]
    response = panel.to_response()
    assert response["url_path"] == "silly_walks"
    assert response["title"] == "Silly Walks"
    assert response["icon"] == "silly-walks:walk"
    assert response["require_admin"] is False
    assert response["config_panel_domain"] == DOMAIN
    custom = response["config"]["_panel_custom"]
    assert custom["name"] == "silly-walks-page"
    assert custom["module_url"] == page.frontend_url(hass, "silly-walks-page.js")
    assert custom["embed_iframe"] is False
    assert custom["trust_external"] is False
    assert "js_url" not in custom


async def test_two_floors_one_panel_through_reloads(
    hass: HomeAssistant, config_entry: MockConfigEntry
) -> None:
    second = _second(hass)
    # Both floors are set up at the same time.
    assert await hass.config_entries.async_setup(config_entry.entry_id)
    await hass.async_block_till_done()
    assert second.state is ConfigEntryState.LOADED
    assert _has_page(hass)
    assert _icon_url(hass) in _module_urls(hass)

    events = _count_panel_updates(hass)
    assert await hass.config_entries.async_reload(second.entry_id)
    await hass.async_block_till_done()
    assert _has_page(hass)
    assert _icon_url(hass) in _module_urls(hass)
    assert events == []


async def test_reload_of_the_only_floor_keeps_the_panel(
    hass: HomeAssistant, config_entry: MockConfigEntry
) -> None:
    assert await hass.config_entries.async_setup(config_entry.entry_id)
    await hass.async_block_till_done()
    events = _count_panel_updates(hass)
    urls: list[object] = []
    hass.data[DATA_EXTRA_MODULE_URL]._on_change = lambda *args: urls.append(args)

    assert await hass.config_entries.async_reload(config_entry.entry_id)
    await hass.async_block_till_done()
    assert config_entry.state is ConfigEntryState.LOADED
    assert _has_page(hass)
    assert events == []
    # The card goes and comes back; the symbol is not touched.
    assert all(url != _icon_url(hass) for _, url in urls)
    assert _icon_url(hass) in _module_urls(hass)


async def test_the_panel_goes_with_the_last_floor(
    hass: HomeAssistant, config_entry: MockConfigEntry
) -> None:
    second = _second(hass)
    assert await hass.config_entries.async_setup(config_entry.entry_id)
    await hass.async_block_till_done()

    assert await hass.config_entries.async_remove(config_entry.entry_id)
    await hass.async_block_till_done()
    assert _has_page(hass)
    assert _icon_url(hass) in _module_urls(hass)

    assert await hass.config_entries.async_remove(second.entry_id)
    await hass.async_block_till_done()
    assert not _has_page(hass)
    assert _icon_url(hass) not in _module_urls(hass)

    # A new floor in the same run brings it back.
    third = MockConfigEntry(domain=DOMAIN, title="Cellar", data={CONF_NAME: "Cellar"})
    third.add_to_hass(hass)
    assert await hass.config_entries.async_setup(third.entry_id)
    await hass.async_block_till_done()
    assert _has_page(hass)
    assert _icon_url(hass) in _module_urls(hass)


async def test_a_switched_off_floor_keeps_the_panel(
    hass: HomeAssistant, config_entry: MockConfigEntry
) -> None:
    assert await hass.config_entries.async_setup(config_entry.entry_id)
    await hass.async_block_till_done()

    assert await hass.config_entries.async_set_disabled_by(
        config_entry.entry_id, ConfigEntryDisabler.USER
    )
    await hass.async_block_till_done()
    assert config_entry.state is ConfigEntryState.NOT_LOADED
    assert _has_page(hass)
    assert _icon_url(hass) in _module_urls(hass)


async def test_the_panel_is_there_when_the_setup_fails(
    hass: HomeAssistant, config_entry: MockConfigEntry
) -> None:
    with patch(
        "custom_components.silly_walks.IntegrationCoordinator.async_start",
        side_effect=RuntimeError("broken"),
    ):
        assert not await hass.config_entries.async_setup(config_entry.entry_id)
        await hass.async_block_till_done()
    assert config_entry.state is ConfigEntryState.SETUP_ERROR
    assert _has_page(hass)
    assert _icon_url(hass) in _module_urls(hass)


async def test_everybody_gets_the_panel_unless_an_admin_says_otherwise(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    hass_ws_client,
    hass_admin_user,
    hass_read_only_access_token: str,
) -> None:
    assert await hass.config_entries.async_setup(config_entry.entry_id)
    await hass.async_block_till_done()
    admin = await hass_ws_client(hass)
    other = await hass_ws_client(hass, hass_read_only_access_token)

    async def panels(client) -> dict:
        await client.send_json_auto_id({"type": "get_panels"})
        message = await client.receive_json()
        assert message["success"]
        return message["result"]

    assert DOMAIN in await panels(admin)
    assert DOMAIN in await panels(other)

    # A value Home Assistant holds from the former choice wins.
    await admin.send_json_auto_id(
        {"type": "frontend/update_panel", "url_path": DOMAIN, "require_admin": True}
    )
    assert (await admin.receive_json())["success"]
    assert DOMAIN not in await panels(other)

    assert await hass.config_entries.async_reload(config_entry.entry_id)
    await hass.async_block_till_done()
    assert DOMAIN not in await panels(other)


async def test_the_address_and_the_files_are_served(
    hass: HomeAssistant, hass_client, config_entry: MockConfigEntry
) -> None:
    assert await hass.config_entries.async_setup(config_entry.entry_id)
    await hass.async_block_till_done()
    client = await hass_client()

    response = await client.get("/silly_walks/plan/abc", allow_redirects=False)
    # The test hass is not onboarded, so the frontend sends it there.
    if response.status == HTTPStatus.FOUND:
        assert response.headers["Location"].startswith("/onboarding.html")
    else:
        assert response.status == HTTPStatus.OK
        assert "text/html" in response.content_type

    for name in (page.PAGE_FILENAME, page.SIDEBAR_ICON_FILENAME):
        response = await client.get(page.frontend_url(hass, name))
        assert response.status == HTTPStatus.OK, name
        assert "javascript" in response.content_type, name


async def test_the_messages_of_the_setup_tab_change_get_panels(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    hass_ws_client,
    hass_read_only_access_token: str,
) -> None:
    # `frontend/update_panel` is not documented Home Assistant API. The setup tab
    # (frontend/page/setup.js) sends exactly these messages; this test notices
    # when the pinned Home Assistant changes what they do.
    assert await hass.config_entries.async_setup(config_entry.entry_id)
    await hass.async_block_till_done()
    admin = await hass_ws_client(hass)
    other = await hass_ws_client(hass, hass_read_only_access_token)

    async def stored() -> dict:
        await admin.send_json_auto_id({"type": "get_panels"})
        message = await admin.receive_json()
        assert message["success"]
        return message["result"][DOMAIN]

    async def send(message: dict) -> dict:
        await admin.send_json_auto_id(message)
        return await admin.receive_json()

    before = await stored()
    assert before["require_admin"] is False
    assert before["show_in_sidebar"] is True

    assert (
        await send(
            {
                "type": "frontend/update_panel",
                "url_path": "silly_walks",
                "show_in_sidebar": False,
            }
        )
    )["success"]
    after = await stored()
    assert after["show_in_sidebar"] is False
    assert after["require_admin"] is False

    assert (
        await send(
            {
                "type": "frontend/update_panel",
                "url_path": "silly_walks",
                "require_admin": True,
            }
        )
    )["success"]
    after = await stored()
    assert after["require_admin"] is True
    assert after["show_in_sidebar"] is False

    # Somebody who is no admin may not change it.
    await other.send_json_auto_id(
        {
            "type": "frontend/update_panel",
            "url_path": "silly_walks",
            "require_admin": False,
        }
    )
    refused = await other.receive_json()
    assert not refused["success"]
    assert refused["error"]["code"] == "unauthorized"
