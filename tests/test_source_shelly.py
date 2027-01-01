"""The Shelly Presence Gen4 client against a fake device on localhost.

Frames follow docs/upstream.md; ids and positions are invented. Timers are
shortened by patching the module constants, so nothing waits for real.
"""

from __future__ import annotations

import ast
import asyncio
import gc
import json
import logging
import re
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

import aiohttp
import pytest
from aiohttp import WSMsgType, web
from aiohttp.test_utils import TestServer

from custom_components.silly_walks.sources import Sighting, shelly

ROOT = Path(__file__).resolve().parent.parent
DEVICE = "shellypresence-aabbccddeeff"
LIVE_TRACK = "Presence.LiveTrack"
DEVICE_INFO = "Shelly.GetDeviceInfo"

POSITION = {
    "src": DEVICE,
    "dst": "silly_walks",
    "method": "NotifyEvent",
    "params": {
        "ts": 1700000000.43,
        "events": [
            {
                "component": "presence",
                "event": "track",
                "object": [
                    {
                        "id": 4,
                        "x": -2.70,
                        "y": 4.79,
                        "z": 1.10,
                        "minz": 0.65,
                        "maxz": 0.95,
                    },
                    {
                        "id": 5,
                        "x": 1.25,
                        "y": 2.50,
                        "z": 0.40,
                        "minz": 0.10,
                        "maxz": 0.60,
                    },
                ],
                "ts": 1700000000.43,
            }
        ],
    },
}


def _event(component: str, event: str) -> dict[str, Any]:
    return {
        "src": DEVICE,
        "dst": "silly_walks",
        "method": "NotifyEvent",
        "params": {
            "ts": 1700000001.0,
            "events": [{"component": component, "event": event, "ts": 1700000001.0}],
        },
    }


NOTIFY_STATUS = {
    "src": DEVICE,
    "dst": "silly_walks",
    "method": "NotifyStatus",
    "params": {
        "ts": 1700000000.0,
        "presence": {"live_track": {"interval": 1.00, "timer_duration": 60.00}},
    },
}


class FakeShelly:
    """A Presence Gen4 as far as the frames in docs/upstream.md go."""

    def __init__(self) -> None:
        self.device_info: dict[str, Any] = {
            "id": DEVICE,
            "mac": "AABBCCDDEEFF",
            "model": "S4SN-0U61X",
            "gen": 4,
            "ver": "2.2.2",
            "app": "PresenceG4",
            "auth_en": False,
            "name": "Study",
        }
        self.errors: dict[str, dict[str, Any]] = {}
        self.methods: list[str] = []
        self.requests: asyncio.Queue[str] = asyncio.Queue()
        self.refuse = 0
        self.unanswered = 0
        self.silent: set[str] = set()
        self.connections = 0
        self.host = ""
        self.ws: web.WebSocketResponse | None = None
        self.request: web.Request | None = None
        self.app = web.Application()
        self.app.router.add_get("/rpc", self._handle)

    async def _handle(self, request: web.Request) -> web.StreamResponse:
        self.connections += 1
        if self.refuse:
            self.refuse -= 1
            return web.Response(status=503)
        ws = web.WebSocketResponse()
        await ws.prepare(request)
        self.ws, self.request = ws, request
        async for msg in ws:
            if msg.type is not WSMsgType.TEXT:
                continue
            req = json.loads(msg.data)
            method = req["method"]
            self.methods.append(method)
            answer: dict[str, Any] = {"id": req["id"], "src": DEVICE, "dst": req["src"]}
            if method in self.silent:
                continue
            if method in self.errors:
                answer["error"] = self.errors[method]
            elif method == DEVICE_INFO:
                answer["result"] = self.device_info
            elif method == LIVE_TRACK and self.unanswered:
                self.unanswered -= 1
                self.requests.put_nowait(method)
                continue
            elif method == LIVE_TRACK:
                answer["result"] = None
            else:
                answer["error"] = {"code": 404, "message": f"No handler for {method}"}
            await ws.send_json(answer)
            if "result" in answer and method == LIVE_TRACK:
                await ws.send_json(NOTIFY_STATUS)
            self.requests.put_nowait(method)
        return ws

    async def send(self, frame: dict[str, Any] | str) -> None:
        assert self.ws is not None
        await self.ws.send_str(frame if isinstance(frame, str) else json.dumps(frame))


@pytest.fixture
async def fake(socket_enabled: None) -> AsyncIterator[FakeShelly]:
    # The harness blocks sockets; this one only listens on 127.0.0.1.
    device = FakeShelly()
    server = TestServer(device.app, host="127.0.0.1")
    await server.start_server()
    device.host = f"127.0.0.1:{server.port}"
    yield device
    if device.ws is not None:
        await device.ws.close()
    await server.close()


@pytest.fixture
async def session() -> AsyncIterator[aiohttp.ClientSession]:
    async with aiohttp.ClientSession() as client:
        yield client


@pytest.fixture
def fast(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(shelly, "LIVE_TRACK_RENEW", 0.05)
    monkeypatch.setattr(shelly, "ANSWER_TIMEOUT", 0.2)
    monkeypatch.setattr(shelly, "RECONNECT_DELAYS", (0.01,))


class Recorder:
    def __init__(self) -> None:
        self.sightings: asyncio.Queue[list[Sighting]] = asyncio.Queue()
        self.connection: asyncio.Queue[bool] = asyncio.Queue()


@pytest.fixture
async def source(
    fake: FakeShelly, session: aiohttp.ClientSession
) -> AsyncIterator[tuple[shelly.ShellySource, Recorder]]:
    rec = Recorder()
    src = shelly.ShellySource(
        session,
        fake.host,
        "Study",
        lambda s: rec.sightings.put_nowait(list(s)),
        rec.connection.put_nowait,
    )
    yield src, rec
    await src.async_stop()


def _ours(caplog: pytest.LogCaptureFixture) -> list[logging.LogRecord]:
    """Records of the integration; the fake server's access log is not ours."""
    return [r for r in caplog.records if r.name.startswith("custom_components.")]


async def _get(queue: asyncio.Queue[Any]) -> Any:
    async with asyncio.timeout(5):
        return await queue.get()


# --- timing constants ------------------------------------------------------


def test_timing_follows_upstream() -> None:
    assert shelly.LIVE_TRACK_RENEW == 45.0
    assert shelly.ANSWER_TIMEOUT == 10.0
    assert [shelly.reconnect_delay(n) for n in range(6)] == [10, 30, 60, 60, 60, 60]


# --- positions -------------------------------------------------------------


async def test_position_frame_is_one_sighting_per_person(
    fake: FakeShelly, source: tuple[shelly.ShellySource, Recorder]
) -> None:
    src, rec = source
    await src.async_start()
    assert await _get(rec.connection) is True

    await fake.send(_event("script:1", "ble.scan_result"))
    await fake.send(_event("presencezone:1", "track"))
    await fake.send("{not json")
    await fake.send({"id": [1], "result": {}})
    await fake.send(
        {
            **POSITION,
            "params": {
                "events": [
                    {
                        "component": "presence",
                        "event": "track",
                        "object": [{"id": 1, "x": "a"}],
                        "ts": 1.0,
                    }
                ]
            },
        }
    )
    await fake.send(POSITION)

    frame = await _get(rec.sightings)
    assert frame == [
        Sighting(4, -2.70, 4.79, 1.10, 1700000000.43),
        Sighting(5, 1.25, 2.50, 0.40, 1700000000.43),
    ]
    assert rec.sightings.empty()
    # Ignored and malformed frames did not end the connection.
    assert src.connected
    assert fake.connections == 1


def _track(*objects: Any, ts: Any = 1700000002.0) -> dict[str, Any]:
    return {
        "component": "presence",
        "event": "track",
        "object": list(objects),
        "ts": ts,
    }


def _frame(*events: Any, params: Any = None) -> dict[str, Any]:
    return {
        "src": DEVICE,
        "dst": "silly_walks",
        "method": "NotifyEvent",
        "params": {"ts": 1700000002.0, "events": list(events)}
        if params is None
        else params,
    }


GOOD = {"id": 7, "x": 0.5, "y": 1.5, "z": 1.0}


@pytest.mark.parametrize(
    ("obj", "z"),
    [
        ({"id": 7, "x": 0.5, "y": 1.5}, None),
        ({"id": 7, "x": 0.5, "y": 1.5, "z": "high"}, None),
        ({"id": 7, "x": 0.5, "y": 1.5, "z": float("nan")}, None),
        ({"id": 7, "x": 0.5, "y": 1.5, "z": 10**400}, None),
        (GOOD, 1.0),
    ],
    ids=["missing", "text", "nan", "huge", "number"],
)
def test_height_is_optional(obj: dict[str, Any], z: float | None) -> None:
    assert shelly._parse_track(_track(obj), None) == [
        Sighting(7, 0.5, 1.5, z, 1700000002.0)
    ]


@pytest.mark.parametrize(
    "frame",
    [
        _frame(_track({**GOOD, "x": float("nan")})),
        _frame(_track({**GOOD, "y": float("inf")})),
        _frame(_track({**GOOD, "x": 10**400})),
        _frame(_track(GOOD, ts=10**400)),
        _frame(_track({**GOOD, "id": True})),
        _frame(_track({**GOOD, "id": "7"})),
        _frame(_track([1, 2])),
        _frame({**_track(GOOD), "object": {"id": 7}}),
        # Each of these mentions "track", so it is parsed and dispatched.
        _frame(params=[_track(GOOD)]),
        _frame(params={"events": {"track": _track(GOOD)}}),
        _frame(params="track"),
    ],
    ids=[
        "nan",
        "infinite",
        "huge-x",
        "huge-ts",
        "bool-id",
        "text-id",
        "list-object",
        "object-not-list",
        "params-list",
        "events-not-list",
        "params-text",
    ],
)
async def test_broken_frames_are_ignored_and_keep_the_connection(
    fake: FakeShelly,
    source: tuple[shelly.ShellySource, Recorder],
    frame: dict[str, Any],
) -> None:
    src, rec = source
    await src.async_start()
    assert await _get(rec.connection) is True
    await fake.send(frame)
    await fake.send(POSITION)
    assert len(await _get(rec.sightings)) == 2
    assert rec.sightings.empty()
    assert src.connected
    assert fake.connections == 1


async def test_two_events_in_one_frame(
    fake: FakeShelly, source: tuple[shelly.ShellySource, Recorder]
) -> None:
    src, rec = source
    await src.async_start()
    assert await _get(rec.connection) is True
    await fake.send(
        _frame(
            _track({**GOOD, "x": "broken"}),
            _track(GOOD),
            _track({**GOOD, "id": 8}, ts=1700000003.0),
        )
    )
    assert await _get(rec.sightings) == [Sighting(7, 0.5, 1.5, 1.0, 1700000002.0)]
    assert await _get(rec.sightings) == [Sighting(8, 0.5, 1.5, 1.0, 1700000003.0)]
    assert src.events_read == 2
    assert src.events_unreadable == 1


async def test_unreadable_for_a_minute_counts_as_offline(
    fake: FakeShelly,
    source: tuple[shelly.ShellySource, Recorder],
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    monkeypatch.setattr(shelly, "UNREADABLE_AFTER", 0.2)
    src, rec = source
    await src.async_start()
    assert await _get(rec.connection) is True
    assert src.firmware == "2.2.2"
    caplog.clear()
    broken = _frame(_track({**GOOD, "x": "moved"}))

    # A single unreadable event is ignored.
    await fake.send(broken)
    await fake.send(POSITION)
    await _get(rec.sightings)
    assert src.connected and not src.unreadable

    for _ in range(5):
        await fake.send(broken)
        await asyncio.sleep(0.07)
    assert await _get(rec.connection) is False
    assert src.unreadable
    assert not src.connected
    await fake.send(broken)
    await asyncio.sleep(0.05)

    await fake.send(POSITION)
    await _get(rec.sightings)
    assert await _get(rec.connection) is True
    assert not src.unreadable
    assert src.events_read == 2
    assert src.events_unreadable == 7
    assert fake.connections == 1

    loud = [r for r in _ours(caplog) if r.levelno >= logging.INFO]
    assert [r.levelno for r in loud] == [logging.WARNING, logging.INFO]
    assert "2.2.2" in loud[0].getMessage()
    for record in loud:
        assert "4.79" not in record.getMessage()
        assert "moved" not in record.getMessage()


async def test_two_stray_events_far_apart_are_not_a_stretch_of_unreadable_data(
    fake: FakeShelly,
    source: tuple[shelly.ShellySource, Recorder],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(shelly, "UNREADABLE_AFTER", 0.2)
    src, rec = source
    await src.async_start()
    assert await _get(rec.connection) is True
    broken = _frame(_track({**GOOD, "x": "moved"}))

    await fake.send(broken)
    await asyncio.sleep(0.3)  # longer than UNREADABLE_AFTER, with nothing between
    await fake.send(broken)
    await asyncio.sleep(0.05)

    # Checked before any readable event could clear a wrongly set flag.
    assert src.events_unreadable == 2
    assert src.connected and not src.unreadable


async def test_a_readable_event_starts_the_count_again(
    fake: FakeShelly,
    source: tuple[shelly.ShellySource, Recorder],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(shelly, "UNREADABLE_AFTER", 0.4)
    src, rec = source
    await src.async_start()
    assert await _get(rec.connection) is True
    broken = _frame(_track({**GOOD, "x": "moved"}))

    # Each stretch is shorter than UNREADABLE_AFTER, together they are longer.
    await fake.send(broken)
    await asyncio.sleep(0.15)
    await fake.send(broken)
    await asyncio.sleep(0.15)
    await fake.send(POSITION)
    await _get(rec.sightings)
    await asyncio.sleep(0.15)
    await fake.send(broken)
    await asyncio.sleep(0.15)
    await fake.send(broken)
    await asyncio.sleep(0.05)

    assert src.events_unreadable == 4
    assert src.connected and not src.unreadable


async def test_unreadable_stays_offline_over_a_reconnect(
    fake: FakeShelly,
    source: tuple[shelly.ShellySource, Recorder],
    fast: None,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(shelly, "UNREADABLE_AFTER", 0.0)
    src, rec = source
    await src.async_start()
    assert await _get(rec.connection) is True
    await fake.send(_frame(_track({**GOOD, "x": None})))
    assert await _get(rec.connection) is False
    await _close(fake)
    async with asyncio.timeout(5):
        while fake.connections < 2 or not src._link_up:
            await asyncio.sleep(0.01)
    # Live tracking is answered again, but nothing readable came yet.
    assert not src.connected
    assert rec.connection.empty()
    await fake.send(POSITION)
    assert await _get(rec.connection) is True


async def test_device_info_error_keeps_the_connection(
    fake: FakeShelly, source: tuple[shelly.ShellySource, Recorder]
) -> None:
    fake.errors[DEVICE_INFO] = {"code": 500, "message": "busy"}
    src, rec = source
    await src.async_start()
    assert await _get(rec.connection) is True
    assert src.firmware is None
    assert fake.connections == 1


async def test_reconnect_delays_grow_and_start_again_after_a_connection(
    fake: FakeShelly,
    source: tuple[shelly.ShellySource, Recorder],
    fast: None,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    attempts: list[int] = []

    def delay(attempt: int) -> float:
        attempts.append(attempt)
        return 0.01

    monkeypatch.setattr(shelly, "reconnect_delay", delay)
    fake.refuse = 3
    src, rec = source
    await src.async_start()
    assert await _get(rec.connection) is True
    assert attempts == [0, 1, 2]
    await _close(fake)
    assert await _get(rec.connection) is False
    assert await _get(rec.connection) is True
    assert attempts == [0, 1, 2, 0]


def test_unrelated_events_are_dropped_before_parsing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    rpc = shelly._Rpc(None, lambda params: pytest.fail("must not dispatch"))  # type: ignore[arg-type]

    def no_parse(text: str) -> None:
        pytest.fail("must not parse")

    monkeypatch.setattr(shelly.json, "loads", no_parse)
    rpc._handle(
        json.dumps(_event("script:1", "ble.scan_result"), separators=(",", ":"))
    )
    rpc._handle(json.dumps(NOTIFY_STATUS, separators=(",", ":")))


# --- live tracking ---------------------------------------------------------


async def test_live_track_at_once_and_renewed(
    fake: FakeShelly, source: tuple[shelly.ShellySource, Recorder], fast: None
) -> None:
    src, rec = source
    loop = asyncio.get_running_loop()
    await src.async_start()
    # The firmware version is read once per connection, before tracking.
    assert await _get(fake.requests) == DEVICE_INFO
    assert await _get(fake.requests) == LIVE_TRACK
    first = loop.time()
    assert await _get(fake.requests) == LIVE_TRACK
    assert loop.time() - first >= 0.05 * 0.9
    assert await _get(fake.requests) == LIVE_TRACK
    assert fake.methods == [DEVICE_INFO] + [LIVE_TRACK] * 3
    assert src.firmware == "2.2.2"


async def test_silence_with_answered_renewals_stays_connected(
    fake: FakeShelly, source: tuple[shelly.ShellySource, Recorder], fast: None
) -> None:
    src, rec = source
    await src.async_start()
    for _ in range(4):
        await _get(fake.requests)
    assert src.connected
    assert await _get(rec.connection) is True
    assert rec.connection.empty()
    assert fake.connections == 1


# --- interruptions ---------------------------------------------------------


async def _close(fake: FakeShelly) -> None:
    assert fake.ws is not None
    await fake.ws.close()


async def _reset(fake: FakeShelly) -> None:
    assert fake.request is not None and fake.request.transport is not None
    fake.request.transport.abort()


async def _mute(fake: FakeShelly) -> None:
    fake.unanswered = 1


@pytest.mark.parametrize("interrupt", [_close, _reset, _mute], ids=lambda f: f.__name__)
async def test_interruption_reconnects_and_logs_once(
    fake: FakeShelly,
    source: tuple[shelly.ShellySource, Recorder],
    fast: None,
    caplog: pytest.LogCaptureFixture,
    interrupt: Any,
) -> None:
    src, rec = source
    await src.async_start()
    assert await _get(rec.connection) is True
    caplog.clear()
    caplog.set_level(logging.DEBUG, logger=shelly.__name__)

    # Two failed attempts before the device is back: still one log line each.
    fake.refuse = 2
    await interrupt(fake)
    assert await _get(rec.connection) is False
    assert not src.connected
    assert await _get(rec.connection) is True
    assert src.connected
    assert fake.connections == 4

    loud = [r for r in _ours(caplog) if r.levelno >= logging.INFO]
    assert [r.levelno for r in loud] == [logging.WARNING, logging.INFO]


async def test_error_answer_counts_as_lost(
    fake: FakeShelly, source: tuple[shelly.ShellySource, Recorder], fast: None
) -> None:
    src, rec = source
    fake.errors[LIVE_TRACK] = {"code": 500, "message": "busy"}
    await src.async_start()
    while fake.connections < 2:
        await _get(fake.requests)
    assert not src.connected
    del fake.errors[LIVE_TRACK]
    assert await _get(rec.connection) is True


async def test_no_host_or_position_in_logs(
    fake: FakeShelly,
    source: tuple[shelly.ShellySource, Recorder],
    fast: None,
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG)
    src, rec = source
    await src.async_start()
    assert await _get(rec.connection) is True
    await fake.send(POSITION)
    await _get(rec.sightings)
    await _close(fake)
    assert await _get(rec.connection) is False
    assert await _get(rec.connection) is True

    loud = [r.getMessage() for r in _ours(caplog) if r.levelno >= logging.INFO]
    assert loud
    for message in loud:
        assert "127.0.0.1" not in message
        assert fake.host not in message
        for value in ("2.7", "4.79", "1.1", "1.25", "2.5", "0.4"):
            assert value not in message
    # Positions never reach a log line, not even at debug level.
    for record in _ours(caplog):
        assert "4.79" not in record.getMessage()


# --- stop ------------------------------------------------------------------


async def test_stop_while_connected(
    fake: FakeShelly, source: tuple[shelly.ShellySource, Recorder]
) -> None:
    src, rec = source
    await src.async_start()
    assert await _get(rec.connection) is True
    task = src._task
    async with asyncio.timeout(5):
        await src.async_stop()
    assert task is not None and task.done()
    assert not src.connected
    assert rec.connection.empty()


async def test_stop_while_reconnect_waits(
    fake: FakeShelly,
    source: tuple[shelly.ShellySource, Recorder],
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    monkeypatch.setattr(shelly, "RECONNECT_DELAYS", (3600.0,))
    fake.refuse = 1
    src, rec = source
    await src.async_start()
    async with asyncio.timeout(5):
        while not any(r.levelno == logging.WARNING for r in caplog.records):
            await asyncio.sleep(0.01)
    task = src._task
    async with asyncio.timeout(1):
        await src.async_stop()
    assert task is not None and task.done()
    assert fake.connections == 1


class SilentWs:
    """Accepts every request and never answers.

    When its reader is cancelled it calls ``on_cancel`` and yields once to
    the loop before letting the cancellation through: the moment a stop
    arrives while a lost connection is being cleaned up (issue #31).
    """

    def __init__(self, on_cancel: Any) -> None:
        self.on_cancel = on_cancel
        self.closed = False
        self.sent: list[dict[str, Any]] = []

    async def send_json(self, data: dict[str, Any]) -> None:
        self.sent.append(data)

    def __aiter__(self) -> SilentWs:
        return self

    async def __anext__(self) -> Any:
        try:
            await asyncio.get_running_loop().create_future()
        except asyncio.CancelledError:
            self.on_cancel()
            await asyncio.sleep(0)
            raise
        raise StopAsyncIteration  # pragma: no cover

    async def close(self) -> None:
        self.closed = True


def _no_unretrieved(caplog: pytest.LogCaptureFixture) -> None:
    gc.collect()
    assert not [r for r in caplog.records if "never retrieved" in r.getMessage()]


async def test_stop_while_lost_connection_is_cleaned_up(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    monkeypatch.setattr(shelly, "ANSWER_TIMEOUT", 0.01)
    monkeypatch.setattr(shelly, "RECONNECT_DELAYS", (0.0,))
    stops: list[asyncio.Task[None]] = []
    sockets: list[SilentWs] = []
    src = shelly.ShellySource(
        None,  # type: ignore[arg-type]
        "sensor.invalid",
        "Study",
        lambda s: None,
        lambda c: None,
    )

    def on_cancel() -> None:
        if not stops:
            stops.append(asyncio.create_task(src.async_stop()))

    async def connect(session: Any, host: str) -> SilentWs:
        sockets.append(SilentWs(on_cancel))
        return sockets[-1]

    monkeypatch.setattr(shelly, "_ws_connect", connect)
    await src.async_start()
    task = src._task
    async with asyncio.timeout(5):
        while not stops:
            await asyncio.sleep(0.01)
        await stops[0]
    assert task is not None and task.done() and task.cancelled()
    assert len(sockets) == 1
    assert sockets[0].closed
    assert [frame["method"] for frame in sockets[0].sent] == [DEVICE_INFO]
    _no_unretrieved(caplog)


async def test_probe_lets_cancellation_through_while_cleaning_up(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    monkeypatch.setattr(shelly, "ANSWER_TIMEOUT", 0.01)
    sockets: list[SilentWs] = []
    probe: list[asyncio.Task[shelly.DeviceInfo]] = []

    def on_cancel() -> None:
        probe[0].cancel()

    async def connect(session: Any, host: str) -> SilentWs:
        sockets.append(SilentWs(on_cancel))
        return sockets[-1]

    monkeypatch.setattr(shelly, "_ws_connect", connect)
    probe.append(asyncio.create_task(shelly.async_probe(None, "sensor.invalid")))  # type: ignore[arg-type]
    with pytest.raises(asyncio.CancelledError):
        async with asyncio.timeout(5):
            await probe[0]
    assert probe[0].cancelled()
    assert len(sockets) == 1
    assert sockets[0].closed
    _no_unretrieved(caplog)


# --- probe -----------------------------------------------------------------


async def test_probe(fake: FakeShelly, session: aiohttp.ClientSession) -> None:
    info = await shelly.async_probe(session, fake.host)
    assert info == shelly.DeviceInfo(DEVICE, "S4SN-0U61X", "2.2.2", "Study")
    assert fake.methods == [DEVICE_INFO, LIVE_TRACK]


async def test_probe_without_name(
    fake: FakeShelly, session: aiohttp.ClientSession
) -> None:
    fake.device_info["name"] = None
    info = await shelly.async_probe(session, fake.host)
    assert info.name is None


async def test_probe_cannot_connect(
    fake: FakeShelly, session: aiohttp.ClientSession
) -> None:
    fake.refuse = 1
    with pytest.raises(shelly.CannotConnect):
        await shelly.async_probe(session, fake.host)


async def test_probe_no_answer(
    fake: FakeShelly, session: aiohttp.ClientSession, fast: None
) -> None:
    fake.silent.add(DEVICE_INFO)
    with pytest.raises(shelly.CannotConnect):
        await shelly.async_probe(session, fake.host)


async def test_probe_not_presence(
    fake: FakeShelly, session: aiohttp.ClientSession
) -> None:
    fake.device_info.update(model="OTHER-MODEL", app="OtherApp")
    with pytest.raises(shelly.NotPresenceGen4):
        await shelly.async_probe(session, fake.host)
    assert fake.methods == [DEVICE_INFO]


async def test_probe_authentication_on(
    fake: FakeShelly, session: aiohttp.ClientSession
) -> None:
    fake.device_info["auth_en"] = True
    with pytest.raises(shelly.AuthenticationRequired):
        await shelly.async_probe(session, fake.host)
    assert fake.methods == [DEVICE_INFO]


async def test_probe_authentication_error_answer(
    fake: FakeShelly, session: aiohttp.ClientSession
) -> None:
    fake.errors[LIVE_TRACK] = {"code": 401, "message": "Unauthorized"}
    with pytest.raises(shelly.AuthenticationRequired):
        await shelly.async_probe(session, fake.host)


async def test_probe_live_track_not_supported(
    fake: FakeShelly, session: aiohttp.ClientSession
) -> None:
    fake.errors[LIVE_TRACK] = {"code": 404, "message": f"No handler for {LIVE_TRACK}"}
    with pytest.raises(shelly.LiveTrackNotSupported):
        await shelly.async_probe(session, fake.host)


# --- ADR-0002 --------------------------------------------------------------


def _adr_methods() -> set[str]:
    text = (ROOT / "docs/adr/0002-local-positions-from-shelly-presence.md").read_text(
        encoding="utf-8"
    )
    sentence = re.search(r"calls only (.*?)\.\s", text, re.S)
    assert sentence, "ADR-0002 no longer lists the allowed methods"
    return set(re.findall(r"`([\w.]+)`", sentence.group(1)))


def test_adr_lists_three_methods() -> None:
    assert _adr_methods() == {
        "Shelly.GetDeviceInfo",
        "Presence.GetConfig",
        "Presence.LiveTrack",
    }


async def test_every_sent_method_is_allowed_by_adr(
    fake: FakeShelly,
    session: aiohttp.ClientSession,
    source: tuple[shelly.ShellySource, Recorder],
    fast: None,
) -> None:
    await shelly.async_probe(session, fake.host)
    src, rec = source
    await src.async_start()
    assert await _get(rec.connection) is True
    await _get(fake.requests)
    await _get(fake.requests)
    await _get(fake.requests)
    await _close(fake)
    assert await _get(rec.connection) is False
    assert await _get(rec.connection) is True

    assert fake.methods
    assert set(fake.methods) <= _adr_methods()
    assert shelly.ALLOWED_METHODS == _adr_methods()


def test_module_names_no_other_method() -> None:
    tree = ast.parse(Path(shelly.__file__).read_text(encoding="utf-8"))
    literals = {
        node.value
        for node in ast.walk(tree)
        if isinstance(node, ast.Constant) and isinstance(node.value, str)
    }
    rpc_like = {s for s in literals if re.fullmatch(r"[A-Z]\w*\.[A-Z]\w*", s)}
    assert rpc_like <= _adr_methods()


async def test_refuses_a_method_outside_adr() -> None:
    rpc = shelly._Rpc(None, lambda params: None)  # type: ignore[arg-type]
    with pytest.raises(ValueError):
        await rpc.call("Presence.SetConfig")
