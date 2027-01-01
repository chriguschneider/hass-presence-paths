"""Shared pytest fixtures.

``enable_custom_integrations`` (autouse) makes every test that requests the
``hass`` fixture load the custom component from the repo tree. Tests that
do not use ``hass`` (pure-Python and metadata tests) are unaffected.
"""

from __future__ import annotations

from collections.abc import Iterator
from unittest.mock import patch

import pytest
from homeassistant.const import CONF_NAME
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.silly_walks.const import DOMAIN
from custom_components.silly_walks.sources import (
    ConnectionCallback,
    Sighting,
    SightingsCallback,
    Source,
)


@pytest.fixture(autouse=True)
def auto_enable_custom_integrations(enable_custom_integrations):
    """Load custom_components/ from this repo in every hass test."""
    return


@pytest.fixture
def config_entry(hass) -> MockConfigEntry:
    """A config entry as the config flow creates it, added but not set up."""
    entry = MockConfigEntry(
        domain=DOMAIN, title="Top floor", data={CONF_NAME: "Top floor"}
    )
    entry.add_to_hass(hass)
    return entry


class FakeSource(Source):
    """A sensor that a test feeds by hand; it never touches the network.

    It starts connected, like a sensor that answers at once, unless
    `connect_on_start` is False: then it waits for `set_connected(True)`.
    """

    def __init__(
        self,
        name: str,
        on_sightings: SightingsCallback,
        on_connection: ConnectionCallback,
        connect_on_start: bool = True,
    ) -> None:
        super().__init__(on_sightings, on_connection)
        self.name = name
        self.running = False
        self.connect_on_start = connect_on_start
        self.is_unreadable = False
        # Raised by `async_start`, like a source that fails while starting.
        self.start_error: BaseException | None = None

    @property
    def unreadable(self) -> bool:
        return self.is_unreadable

    async def async_start(self) -> None:
        self.running = True
        if self.start_error is not None:
            raise self.start_error
        if self.connect_on_start:
            self._set_connected(True)

    async def async_stop(self) -> None:
        self.running = False
        self._set_connected(False, notify=False)

    def feed(self, *people: tuple[int, float, float]) -> None:
        """Report `(track_id, x, y)` per person, in sensor coordinates."""
        assert self.running, "a stopped source must not report"
        self._on_sightings(
            [Sighting(track_id, x, y, 1.0, 0.0) for track_id, x, y in people]
        )

    def set_connected(self, connected: bool) -> None:
        self._set_connected(connected)

    def set_unreadable(self, unreadable: bool) -> None:
        """Data arrives but cannot be read, like a real source after 60 s."""
        self.is_unreadable = unreadable
        self._set_connected(not unreadable)


class FakeUpstream:
    """Every fake source that was created, by sensor title."""

    def __init__(self) -> None:
        self.created: list[FakeSource] = []
        # Whether new sources connect as soon as they start.
        self.connect_on_start = True
        # What the start of a sensor raises, by sensor title.
        self.start_errors: dict[str, BaseException] = {}

    def create(self, hass, data, name, on_sightings, on_connection) -> FakeSource:
        source = FakeSource(name, on_sightings, on_connection, self.connect_on_start)
        source.start_error = self.start_errors.get(name)
        self.created.append(source)
        return source

    def __getitem__(self, name: str) -> FakeSource:
        """The newest running source of the sensor named `name`."""
        for source in reversed(self.created):
            if source.name == name and source.running:
                return source
        raise KeyError(name)


@pytest.fixture
def mock_upstream() -> Iterator[FakeUpstream]:
    """Replace every connection to a sensor with a `FakeSource`."""
    upstream = FakeUpstream()
    with patch(
        "custom_components.silly_walks.coordinator._create_source",
        upstream.create,
    ):
        yield upstream
