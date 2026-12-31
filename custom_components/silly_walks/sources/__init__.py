"""Sources of positions (ADR-0002).

Every sensor type is one module here behind the same small interface, so the
coordinator never knows which protocol a sighting came from.
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import datetime

from homeassistant.util import dt as dt_util


@dataclass(frozen=True, slots=True)
class Sighting:
    """One person seen by one sensor, in metres from the sensor.

    ``track_id`` is the sensor's own number for the person; it changes when
    the person is lost and found again (docs/upstream.md). ``ts`` is the
    sensor's timestamp in seconds. ``z`` is None when the sensor did not send
    a usable height; nothing depends on it.
    """

    track_id: int
    x: float
    y: float
    z: float | None
    ts: float


type SightingsCallback = Callable[[Sequence[Sighting]], None]
type ConnectionCallback = Callable[[bool], None]


class Source(ABC):
    """A sensor that pushes sightings and may lose its connection."""

    def __init__(
        self, on_sightings: SightingsCallback, on_connection: ConnectionCallback
    ) -> None:
        self._on_sightings = on_sightings
        self._on_connection = on_connection
        self._connected = False
        self._ever_connected = False
        self._last_change = dt_util.utcnow()

    @property
    def connected(self) -> bool:
        """Whether the sensor is reachable and its data can be read right now."""
        return self._connected

    @property
    def ever_connected(self) -> bool:
        """Whether the sensor was connected at least once since its creation.

        Until then the saved state of its places is not confirmed, so an empty
        place is not published as empty (docs/engine.md, "Unknown").
        """
        return self._ever_connected

    @property
    def unreadable(self) -> bool:
        """The sensor answers, but none of its data could be read for a while.

        It counts as offline at once (docs/engine.md, "Unknown").
        """
        return False

    @property
    def last_change(self) -> datetime:
        """When ``connected`` last changed (or the source was created)."""
        return self._last_change

    @abstractmethod
    async def async_start(self) -> None:
        """Start following the sensor in the background."""

    @abstractmethod
    async def async_stop(self) -> None:
        """Stop every task; no callback fires afterwards."""

    def _set_connected(self, connected: bool, *, notify: bool = True) -> None:
        if connected == self._connected:
            return
        self._connected = connected
        self._ever_connected |= connected
        self._last_change = dt_util.utcnow()
        if notify:
            self._on_connection(connected)
