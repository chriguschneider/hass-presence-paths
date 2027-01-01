"""A recording of what the engine got as input (issue #14, ADR-0006).

Only made when the user starts one (ADR-0002). One JSON line per step goes to
``<config>/silly_walks/recordings/``; the format is in
``engine/recording.py``. Lines are collected on the event loop and appended
in the executor, one write at a time, so their order holds.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
from collections.abc import Mapping
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from homeassistant.core import HomeAssistant

from .const import DOMAIN, VERSION
from .engine import EngineState, Step
from .engine.floor import FloorConfig
from .engine.recording import (
    changes,
    config_to_json,
    format_of,
    published,
    step_to_json,
)

_LOGGER = logging.getLogger(__name__)

# Issue #14: from 1 min to 24 h, 1 h by default, at most 200 MB per floor.
DURATION_MIN = timedelta(minutes=1)
DURATION_MAX = timedelta(hours=24)
DURATION_DEFAULT = timedelta(hours=1)
MAX_BYTES = 200 * 1000 * 1000
RECORDINGS_DIR = (DOMAIN, "recordings")


def _create(path: Path, header: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    # Readable by the owner only: the file shows how people live.
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w", encoding="ascii") as file:
        file.write(header)


def _append(path: Path, data: str) -> None:
    with path.open("a", encoding="ascii") as file:
        file.write(data)


def _line(value: Mapping[str, Any]) -> str:
    # ASCII only (json's default), so a line's length is its size in bytes.
    return json.dumps(value, separators=(",", ":")) + "\n"


class Recording:
    """One running recording of one floor."""

    def __init__(
        self,
        hass: HomeAssistant,
        path: Path,
        until: float,
        size: int,
        last: Mapping[str, Any],
        max_bytes: int,
    ) -> None:
        self.hass = hass
        self.path = path
        self.until = until
        self.max_bytes = max_bytes
        self.failed = False
        self._size = size
        self._last = last
        self._buffer: list[str] = []
        self._flush: asyncio.Task[None] | None = None

    @classmethod
    async def async_create(
        cls,
        hass: HomeAssistant,
        entry_id: str,
        config: FloorConfig,
        snapshot: Mapping[str, Any],
        state: EngineState,
        now: float,
        duration: timedelta,
        max_bytes: int = MAX_BYTES,
    ) -> Recording:
        """Write the first line and return the running recording.

        Raises OSError when the file cannot be written.
        """
        stamp = datetime.fromtimestamp(now, UTC).strftime("%Y%m%dT%H%M%SZ")
        path = Path(hass.config.path(*RECORDINGS_DIR, f"{entry_id}_{stamp}.jsonl"))
        until = now + duration.total_seconds()
        last = published(state)
        header = _line(
            {
                "format": format_of(config),
                "version": VERSION,
                "start": now,
                "until": until,
                "config": config_to_json(config),
                "snapshot": dict(snapshot),
                "state": last,
            }
        )
        await hass.async_add_executor_job(_create, path, header)
        return cls(hass, path, until, len(header), last, max_bytes)

    @property
    def size(self) -> int:
        """Bytes written or queued so far."""
        return self._size

    def add(self, step: Step, state: EngineState) -> bool:
        """Queue one step; False, and nothing queued, past the size limit."""
        now = published(state)
        line = step_to_json(step)
        diff = changes(self._last, now)
        if diff:
            line["changes"] = diff
        text = _line(line)
        if self._size + len(text) > self.max_bytes:
            return False
        self._last = now
        self._size += len(text)
        self._buffer.append(text)
        if self._flush is None or self._flush.done():
            self._flush = self.hass.async_create_task(
                self._async_flush(), f"{DOMAIN} recording", eager_start=False
            )
        return True

    async def _async_flush(self) -> None:
        while self._buffer and not self.failed:
            data, self._buffer = "".join(self._buffer), []
            try:
                await self.hass.async_add_executor_job(_append, self.path, data)
            except OSError as err:
                # The message names the file, never what is in it.
                _LOGGER.error("Recording %s cannot be written: %s", self.path, err)
                self.failed = True
        self._buffer.clear()

    async def async_close(self) -> None:
        """Write what is queued and wait for it."""
        if self._flush is not None:
            await self._flush
        await self._async_flush()
