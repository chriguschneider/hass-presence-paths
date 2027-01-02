"""Serves the bundled frontend under a fingerprint and puts the page in the
sidebar (ADR-0011)."""

from __future__ import annotations

import hashlib
from pathlib import Path

from homeassistant.auth.models import User
from homeassistant.components import frontend, panel_custom
from homeassistant.components.http import StaticPathConfig
from homeassistant.core import HomeAssistant, callback

from .const import DOMAIN
from .viewers import is_switched_off

FRONTEND_DIR = Path(__file__).parent / "frontend"
URL_BASE = f"/{DOMAIN}_static"
_FINGERPRINT_KEY = f"{DOMAIN}_frontend_fingerprint"

PAGE_FILENAME = "silly-walks-page.js"
PAGE_ELEMENT = "silly-walks-page"
SIDEBAR_ICON_FILENAME = "sidebar-icon.js"
SIDEBAR_TITLE = "Silly Walks"
# Defined by sidebar-icon.js in window.customIcons (ADR-0011, amendment).
SIDEBAR_ICON = "silly-walks:walk"


def fingerprint(directory: Path) -> str:
    """The first 12 characters of a SHA-256 over the relative path and the
    content of every file below ``directory``, sorted by path."""
    digest = hashlib.sha256()
    files = sorted(
        (p for p in directory.rglob("*") if p.is_file()),
        key=lambda p: p.relative_to(directory).as_posix(),
    )
    for path in files:
        digest.update(path.relative_to(directory).as_posix().encode())
        digest.update(b"\0")
        digest.update(path.read_bytes())
        digest.update(b"\0")
    return digest.hexdigest()[:12]


async def async_serve_frontend(hass: HomeAssistant) -> None:
    """Serve frontend/ at /silly_walks_static/<fingerprint>.

    Called once per Home Assistant run: a static path cannot be unregistered
    and registering it twice raises.
    """
    if _FINGERPRINT_KEY in hass.data:
        return
    value = await hass.async_add_executor_job(fingerprint, FRONTEND_DIR)
    hass.data[_FINGERPRINT_KEY] = value
    await hass.http.async_register_static_paths(
        [
            StaticPathConfig(
                f"{URL_BASE}/{value}",
                str(FRONTEND_DIR),
                # The name changes with the content, so the files may be cached.
                cache_headers=True,
            )
        ]
    )


def frontend_url(hass: HomeAssistant, filename: str) -> str:
    """The address of a file in frontend/."""
    return f"{URL_BASE}/{hass.data[_FINGERPRINT_KEY]}/{filename}"


async def async_register_page(hass: HomeAssistant) -> None:
    """Put the page in the sidebar, once for all floors.

    Two floors can be set up at the same time, so nothing is awaited between
    the check and the registration: panel_custom registers without a pause.
    Whether only admins see it is stored by Home Assistant per panel and
    applied on top of what is registered here.
    """
    if frontend.async_panel_exists(hass, DOMAIN):
        return
    # The symbol has to be in window.customIcons before the sidebar draws it.
    frontend.add_extra_js_url(hass, frontend_url(hass, SIDEBAR_ICON_FILENAME))
    await panel_custom.async_register_panel(
        hass,
        frontend_url_path=DOMAIN,
        webcomponent_name=PAGE_ELEMENT,
        sidebar_title=SIDEBAR_TITLE,
        sidebar_icon=SIDEBAR_ICON,
        module_url=frontend_url(hass, PAGE_FILENAME),
        # For everybody; who is switched off has the entry hidden (sidebar.py)
        # and gets nothing from the server (viewers.py, ADR-0015).
        require_admin=False,
        config_panel_domain=DOMAIN,
    )


def may_see_page(hass: HomeAssistant, user: User) -> bool:
    """Whether `user` may open the page: admins always, others only while they
    are not switched off (ADR-0015) and the panel is not for admins only, by
    the setting Home Assistant stores. No panel means no."""
    if user.is_admin:
        return True
    if is_switched_off(hass, user):
        return False
    panel = hass.data.get(frontend.DATA_PANELS, {}).get(DOMAIN)
    if panel is None:
        return False
    config = hass.data.get(frontend.DATA_PANELS_CONFIG, {}).get(DOMAIN, {})
    return not config.get("require_admin", panel.require_admin)


@callback
def async_remove_page(hass: HomeAssistant) -> None:
    """Take the page and its symbol out of the sidebar.

    Only when the last floor is removed, never at unload: Home Assistant sends
    an open page to the default dashboard when its panel is missing, and every
    change of a floor reloads the entry.
    """
    if not frontend.async_panel_exists(hass, DOMAIN):
        return
    frontend.async_remove_panel(hass, DOMAIN, warn_if_unknown=False)
    frontend.remove_extra_js_url(hass, frontend_url(hass, SIDEBAR_ICON_FILENAME))
