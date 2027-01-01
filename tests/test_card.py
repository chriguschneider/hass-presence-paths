"""The bundled card: served, loaded on dashboards, and still there after a reload."""

from __future__ import annotations

from http import HTTPStatus
from pathlib import Path

from homeassistant.components.frontend import DATA_EXTRA_MODULE_URL
from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.silly_walks import CARD_FILENAME, page
from custom_components.silly_walks.const import DOMAIN, VERSION

FRONTEND = Path(page.FRONTEND_DIR)


def _card_url(hass: HomeAssistant) -> str:
    return page.frontend_url(hass, CARD_FILENAME)


def _module_urls(hass: HomeAssistant) -> frozenset[str]:
    return hass.data[DATA_EXTRA_MODULE_URL].urls


async def test_card_survives_reload_and_leaves_on_unload(
    hass: HomeAssistant, config_entry: MockConfigEntry
) -> None:
    assert await hass.config_entries.async_setup(config_entry.entry_id)
    await hass.async_block_till_done()
    assert _card_url(hass) in _module_urls(hass)

    # A reload unloads (removes the URL) and sets up again (adds it back);
    # registering the static path a second time would fail the setup.
    assert await hass.config_entries.async_reload(config_entry.entry_id)
    await hass.async_block_till_done()
    assert config_entry.state is ConfigEntryState.LOADED
    assert _card_url(hass) in _module_urls(hass)

    assert await hass.config_entries.async_unload(config_entry.entry_id)
    await hass.async_block_till_done()
    assert _card_url(hass) not in _module_urls(hass)


async def test_frontend_is_served_under_the_fingerprint(
    hass: HomeAssistant, hass_client, config_entry: MockConfigEntry
) -> None:
    assert await hass.config_entries.async_setup(config_entry.entry_id)
    await hass.async_block_till_done()

    url = _card_url(hass)
    assert "?" not in url
    assert url.startswith(f"/silly_walks_static/{page.fingerprint(FRONTEND)}/")
    assert not any("/silly_walks/frontend" in u for u in _module_urls(hass))

    client = await hass_client()
    files = [p for p in FRONTEND.rglob("*.js") if p.is_file()]
    assert files
    holders = []
    for path in files:
        name = path.relative_to(FRONTEND).as_posix()
        response = await client.get(page.frontend_url(hass, name))
        assert response.status == HTTPStatus.OK, name
        assert "javascript" in response.content_type, name
        if f"CARD_VERSION = '{VERSION}'" in await response.text():
            holders.append(name)
    assert len(holders) == 1

    # The old address does not serve the card any more. Everything below
    # /silly_walks is the page now (ADR-0011), so the frontend answers it.
    old = await client.get(
        f"/silly_walks/frontend/{CARD_FILENAME}?v={VERSION}", allow_redirects=False
    )
    assert "javascript" not in old.content_type
    assert f"CARD_VERSION = '{VERSION}'" not in await old.text()


def _copy(tmp_path: Path) -> Path:
    root = tmp_path / "frontend"
    (root / "sub").mkdir(parents=True)
    (root / "a.js").write_text("one", encoding="utf-8")
    (root / "sub" / "b.js").write_text("two", encoding="utf-8")
    return root


def test_fingerprint_follows_the_files(tmp_path: Path) -> None:
    root = _copy(tmp_path)
    base = page.fingerprint(root)
    assert len(base) == 12
    assert page.fingerprint(root) == base

    (root / "a.js").write_text("changed", encoding="utf-8")
    changed = page.fingerprint(root)
    assert changed != base
    (root / "a.js").write_text("one", encoding="utf-8")
    assert page.fingerprint(root) == base

    (root / "a.js").rename(root / "c.js")
    assert page.fingerprint(root) != base
    (root / "c.js").rename(root / "a.js")

    (root / "sub" / "new.js").write_text("", encoding="utf-8")
    assert page.fingerprint(root) != base


def test_release_zip_carries_the_frontend() -> None:
    """HACS installs the zip, so the card must be in it."""
    root = Path(__file__).resolve().parent.parent
    release = (root / ".github" / "workflows" / "release.yml").read_text(
        encoding="utf-8"
    )
    # Zipped recursively from the integration directory, then checked to hold
    # exactly its tracked files: frontend/ cannot go missing.
    assert 'zip -r -X "$GITHUB_WORKSPACE/silly_walks.zip" .' in release
    assert "git ls-files" in release
    component = root / "custom_components" / "silly_walks"
    assert (component / "frontend" / CARD_FILENAME).is_file()


async def test_two_floors_share_the_card(
    hass: HomeAssistant, config_entry: MockConfigEntry
) -> None:
    """Every floor is an entry; removing one must not take the card away."""
    second = MockConfigEntry(domain=DOMAIN, title="Attic", data={CONF_NAME: "Attic"})
    second.add_to_hass(hass)
    assert await hass.config_entries.async_setup(config_entry.entry_id)
    await hass.async_block_till_done()
    assert second.state is ConfigEntryState.LOADED

    assert await hass.config_entries.async_unload(second.entry_id)
    await hass.async_block_till_done()
    assert _card_url(hass) in _module_urls(hass)

    assert await hass.config_entries.async_unload(config_entry.entry_id)
    await hass.async_block_till_done()
    assert _card_url(hass) not in _module_urls(hass)
