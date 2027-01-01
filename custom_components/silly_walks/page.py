"""Serves the bundled frontend (card and, later, page) under a fingerprint."""

from __future__ import annotations

import hashlib
from pathlib import Path

from homeassistant.components.http import StaticPathConfig
from homeassistant.core import HomeAssistant

from .const import DOMAIN

FRONTEND_DIR = Path(__file__).parent / "frontend"
URL_BASE = f"/{DOMAIN}_static"
_FINGERPRINT_KEY = f"{DOMAIN}_frontend_fingerprint"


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
