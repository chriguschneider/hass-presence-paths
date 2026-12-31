"""Shelly Presence Gen4: live positions over the local WebSocket RPC.

Frames, cadence and interruptions are measured in docs/upstream.md. ADR-0002
allows three read-only methods and nothing else; the tests check every
method this module sends against that list.
"""

from __future__ import annotations

import asyncio
import json
import logging
import math
from collections.abc import Callable
from contextlib import suppress
from dataclasses import dataclass
from typing import Any

import aiohttp

from .. import const
from ..const import SHELLY_APP, SHELLY_MODEL, SHELLY_RPC_SRC
from . import ConnectionCallback, Sighting, SightingsCallback, Source

_LOGGER = logging.getLogger(__name__)

METHOD_DEVICE_INFO = "Shelly.GetDeviceInfo"
METHOD_GET_CONFIG = "Presence.GetConfig"
METHOD_LIVE_TRACK = "Presence.LiveTrack"
ALLOWED_METHODS = frozenset({METHOD_DEVICE_INFO, METHOD_GET_CONFIG, METHOD_LIVE_TRACK})

# Not measured (no device with authentication on): the Shelly Gen2+ API
# answers a call that needs authentication with code 401,
# https://shelly-api-docs.shelly.cloud/gen2/General/Authentication
_ERROR_UNAUTHORIZED = 401

# Read from the module at call time, so tests can shorten them.
LIVE_TRACK_RENEW = const.SHELLY_LIVE_TRACK_RENEW
ANSWER_TIMEOUT = const.SHELLY_ANSWER_TIMEOUT
RECONNECT_DELAYS = const.SHELLY_RECONNECT_DELAYS
UNREADABLE_AFTER = const.SHELLY_UNREADABLE_AFTER


class ShellyError(Exception):
    """Base class of every probe error."""


class CannotConnect(ShellyError):
    """The device did not answer on ``ws://<host>/rpc``."""


class NotPresenceGen4(ShellyError):
    """The device answered but is not a Shelly Presence Gen4."""


class AuthenticationRequired(ShellyError):
    """The device has authentication on; the integration needs it off."""


class LiveTrackNotSupported(ShellyError):
    """The firmware has no ``Presence.LiveTrack``."""


class _ConnectionLost(Exception):
    """The WebSocket closed while an answer was outstanding."""


class _RpcError(Exception):
    def __init__(self, code: Any, message: Any) -> None:
        super().__init__(f"RPC error {code}: {message}")
        self.code = code


@dataclass(frozen=True, slots=True)
class DeviceInfo:
    """What a probe reports about a device."""

    id: str
    model: str
    firmware: str
    name: str | None


def reconnect_delay(attempt: int) -> float:
    """Seconds to wait before reconnect ``attempt`` (0 is the first)."""
    return RECONNECT_DELAYS[min(attempt, len(RECONNECT_DELAYS) - 1)]


def _url(host: str) -> str:
    return f"ws://{host}/rpc"


async def _ws_connect(
    session: aiohttp.ClientSession, host: str
) -> aiohttp.ClientWebSocketResponse:
    async with asyncio.timeout(ANSWER_TIMEOUT):
        return await session.ws_connect(_url(host))


def _retrieve(task: asyncio.Task[None]) -> None:
    if not task.cancelled():
        task.exception()


async def _shut(
    reader: asyncio.Task[None], ws: aiohttp.ClientWebSocketResponse
) -> None:
    """Cancel ``reader`` and close ``ws``; a cancellation of the caller gets through.

    ``suppress(CancelledError)`` around ``await reader`` would also swallow a
    cancellation of the calling task that arrives during the wait, and a
    stopped source would reconnect forever. ``asyncio.wait`` never raises the
    reader's outcome, only the caller's own cancellation; the done callback
    retrieves the outcome even if the caller is gone before the reader ends.
    """
    reader.add_done_callback(_retrieve)
    reader.cancel()
    try:
        await asyncio.wait((reader,))
    finally:
        await ws.close()


class _Rpc:
    """Requests and answers on one open WebSocket."""

    def __init__(
        self,
        ws: aiohttp.ClientWebSocketResponse,
        on_notify_event: Callable[[Any], None],
    ) -> None:
        self._ws = ws
        self._on_notify_event = on_notify_event
        self._next_id = 1
        self._pending: dict[int, asyncio.Future[Any]] = {}
        self._closed = False

    async def call(self, method: str) -> Any:
        """Send ``method`` and return its result; raise on error or silence."""
        if method not in ALLOWED_METHODS:
            raise ValueError(f"{method} is not allowed by ADR-0002")
        if self._closed:
            raise _ConnectionLost
        request_id = self._next_id
        self._next_id += 1
        future = asyncio.get_running_loop().create_future()
        self._pending[request_id] = future
        try:
            await self._ws.send_json(
                {"id": request_id, "src": SHELLY_RPC_SRC, "method": method}
            )
            async with asyncio.timeout(ANSWER_TIMEOUT):
                return await future
        finally:
            self._pending.pop(request_id, None)

    async def read(self) -> None:
        """Dispatch frames until the WebSocket closes."""
        try:
            async for msg in self._ws:
                if msg.type is aiohttp.WSMsgType.TEXT:
                    self._handle(msg.data)
                elif msg.type is aiohttp.WSMsgType.ERROR:
                    break
        finally:
            self._closed = True
            for future in self._pending.values():
                if not future.done():
                    future.set_exception(_ConnectionLost())

    def _handle(self, text: str) -> None:
        # Several unrelated events arrive per second (ble.scan_result,
        # presencezone). Answers always carry "result" or "error", positions
        # "track"; everything else is dropped before it is parsed.
        if '"track"' not in text and '"result"' not in text and '"error"' not in text:
            return
        try:
            frame = json.loads(text)
        except ValueError:
            return
        if not isinstance(frame, dict):
            return
        if "method" in frame:
            if frame["method"] == "NotifyEvent":
                self._on_notify_event(frame.get("params"))
            return
        # An unhashable id (a list, an object) would raise here: the reader
        # task would end and the connection would be dropped and set up again.
        request_id = frame.get("id")
        if not isinstance(request_id, int):
            return
        future = self._pending.get(request_id)
        if future is None or future.done():
            return
        error = frame.get("error")
        if error is not None:
            if isinstance(error, dict):
                future.set_exception(_RpcError(error.get("code"), error.get("message")))
            else:
                future.set_exception(_RpcError(None, error))
        else:
            future.set_result(frame.get("result"))


def _number(value: Any) -> float | None:
    """``value`` as a finite float, or None.

    JSON integers have no limit: ``float(10**400)`` raises OverflowError,
    which would end the reader.
    """
    if not isinstance(value, int | float) or isinstance(value, bool):
        return None
    try:
        number = float(value)
    except OverflowError:
        return None
    return number if math.isfinite(number) else None


def _parse_track(event: dict[str, Any], frame_ts: Any) -> list[Sighting] | None:
    """One sighting per person, or ``None`` if the event cannot be read.

    ``z`` is not used anywhere, so a missing or odd height does not make the
    event unreadable.
    """
    objects = event.get("object")
    ts = _number(event.get("ts", frame_ts))
    if not isinstance(objects, list) or ts is None:
        return None
    sightings = []
    for obj in objects:
        if not isinstance(obj, dict):
            return None
        track_id = obj.get("id")
        if not isinstance(track_id, int) or isinstance(track_id, bool):
            return None
        x, y = _number(obj.get("x")), _number(obj.get("y"))
        if x is None or y is None:
            return None
        sightings.append(Sighting(track_id, x, y, _number(obj.get("z")), ts))
    return sightings


async def async_probe(session: aiohttp.ClientSession, host: str) -> DeviceInfo:
    """Check that ``host`` is a Presence Gen4 that can stream positions.

    Calls ``Presence.LiveTrack`` once to prove the firmware has it; that only
    switches the stream on for a minute and changes no configuration.
    """
    try:
        ws = await _ws_connect(session, host)
    except (aiohttp.ClientError, OSError, TimeoutError) as err:
        raise CannotConnect from err
    rpc = _Rpc(ws, lambda params: None)
    reader = asyncio.create_task(rpc.read())
    try:
        info = await _probe_call(rpc, METHOD_DEVICE_INFO)
        if not isinstance(info, dict):
            raise CannotConnect("malformed device info")
        if info.get("model") != SHELLY_MODEL and info.get("app") != SHELLY_APP:
            raise NotPresenceGen4
        if info.get("auth_en"):
            raise AuthenticationRequired
        try:
            await _probe_call(rpc, METHOD_LIVE_TRACK)
        except CannotConnect as err:
            if isinstance(err.__cause__, _RpcError):
                raise LiveTrackNotSupported from err.__cause__
            raise
        name = info.get("name")
        return DeviceInfo(
            id=str(info.get("id")),
            model=str(info.get("model")),
            firmware=str(info.get("ver")),
            name=name if isinstance(name, str) else None,
        )
    finally:
        await _shut(reader, ws)


async def _probe_call(rpc: _Rpc, method: str) -> Any:
    try:
        return await rpc.call(method)
    except _RpcError as err:
        if err.code == _ERROR_UNAUTHORIZED:
            raise AuthenticationRequired from err
        raise CannotConnect(str(err)) from err
    except (_ConnectionLost, aiohttp.ClientError, OSError, TimeoutError) as err:
        raise CannotConnect from err


class ShellySource(Source):
    """Keeps live tracking running on one sensor, reconnecting forever."""

    def __init__(
        self,
        session: aiohttp.ClientSession,
        host: str,
        name: str,
        on_sightings: SightingsCallback,
        on_connection: ConnectionCallback,
    ) -> None:
        """``name`` labels log lines; the host never appears in them."""
        super().__init__(on_sightings, on_connection)
        self._session = session
        self._host = host
        self._name = name
        self._task: asyncio.Task[None] | None = None
        self._loss_logged = False
        # The WebSocket is open and live tracking was answered.
        self._link_up = False
        # Since when position events arrive that cannot be read, with no
        # readable one in between (loop time).
        self._unreadable_since: float | None = None
        self._last_unreadable: float | None = None
        self._unreadable = False
        self._firmware: str | None = None
        self._events_read = 0
        self._events_unreadable = 0

    @property
    def unreadable(self) -> bool:
        return self._unreadable

    @property
    def firmware(self) -> str | None:
        """The firmware version, read once per connection; None until known."""
        return self._firmware

    @property
    def events_read(self) -> int:
        """Position events that could be read since the source was created."""
        return self._events_read

    @property
    def events_unreadable(self) -> int:
        """Position events that could not be read since the source was created."""
        return self._events_unreadable

    async def async_start(self) -> None:
        if self._task is None:
            self._task = asyncio.create_task(self._run(), name=f"shelly {self._name}")

    async def async_stop(self) -> None:
        task, self._task = self._task, None
        if task is not None:
            task.cancel()
            with suppress(asyncio.CancelledError):
                await task
        self._link_up = False
        self._set_connected(False, notify=False)

    async def _run(self) -> None:
        attempt = 0
        while True:
            try:
                await self._follow()
            except (
                _ConnectionLost,
                _RpcError,
                aiohttp.ClientError,
                OSError,
                TimeoutError,
            ) as err:
                _LOGGER.debug("%s: connection ended: %r", self._name, err)
            if self._link_up:
                attempt = 0
            self._link_up = False
            self._refresh()
            if not self._loss_logged:
                _LOGGER.warning(
                    "No connection to %s, retrying in the background", self._name
                )
                self._loss_logged = True
            await asyncio.sleep(reconnect_delay(attempt))
            attempt += 1

    async def _follow(self) -> None:
        """Run one connection until it is lost."""
        ws = await _ws_connect(self._session, self._host)
        rpc = _Rpc(ws, self._on_notify_event)
        reader = asyncio.create_task(rpc.read())
        try:
            await self._read_firmware(rpc)
            while True:
                await rpc.call(METHOD_LIVE_TRACK)
                self._up()
                await asyncio.wait((reader,), timeout=LIVE_TRACK_RENEW)
                if reader.done():
                    return
        finally:
            await _shut(reader, ws)

    async def _read_firmware(self, rpc: _Rpc) -> None:
        try:
            info = await rpc.call(METHOD_DEVICE_INFO)
        except _RpcError as err:
            # Not worth a lost connection: only the log line needs it.
            _LOGGER.debug("%s: no device info: %r", self._name, err)
            return
        if isinstance(info, dict) and isinstance(info.get("ver"), str):
            self._firmware = info["ver"]

    def _up(self) -> None:
        if self._link_up:
            return
        if self._loss_logged:
            _LOGGER.info("Connection to %s is back", self._name)
            self._loss_logged = False
        self._link_up = True
        self._refresh()

    def _refresh(self) -> None:
        self._set_connected(self._link_up and not self._unreadable)

    def _on_notify_event(self, params: Any) -> None:
        if not isinstance(params, dict):
            return
        events = params.get("events")
        if not isinstance(events, list):
            return
        for event in events:
            if (
                not isinstance(event, dict)
                or event.get("component") != "presence"
                or event.get("event") != "track"
            ):
                continue
            sightings = _parse_track(event, params.get("ts"))
            if sightings is None:
                self._on_unreadable()
                continue
            self._on_readable()
            if sightings:
                self._on_sightings(sightings)

    def _on_unreadable(self) -> None:
        self._events_unreadable += 1
        now = asyncio.get_running_loop().time()
        # A stray event long ago and one now are not 60 s of unreadable data.
        if (
            self._unreadable_since is None
            or self._last_unreadable is None
            or now - self._last_unreadable > UNREADABLE_AFTER
        ):
            self._unreadable_since = now
        self._last_unreadable = now
        if self._unreadable or now - self._unreadable_since < UNREADABLE_AFTER:
            return
        # Never the event itself: it may hold positions (ADR-0002).
        _LOGGER.warning(
            "No position from %s could be read for %g s (firmware %s); its places "
            "are unknown until one can",
            self._name,
            UNREADABLE_AFTER,
            self._firmware or "unknown",
        )
        self._unreadable = True
        self._refresh()

    def _on_readable(self) -> None:
        self._events_read += 1
        self._unreadable_since = None
        if not self._unreadable:
            return
        _LOGGER.info("Positions from %s can be read again", self._name)
        self._unreadable = False
        self._refresh()
