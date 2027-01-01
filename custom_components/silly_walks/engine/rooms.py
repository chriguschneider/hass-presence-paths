"""Rooms of a floor (docs/engine.md, sections 1 and 7, ADR-0008)."""

from __future__ import annotations

from collections.abc import Collection, Iterable, Mapping
from dataclasses import dataclass, field
from enum import StrEnum
from typing import Any

from .geometry import ROOM_MARGIN_M, Box, Point
from .places import PlaceState
from .places import Reason as PlaceReason
from .saved import is_time
from .seen import HOLD_S, Seen
from .signals import HOLD_CAP_S
from .tracks import CONTINUE_S, Track

# A track stays in its room while it is at most this far from it (metres), so
# somebody standing on the edge between two rooms does not flip between them.
ROOM_KEEP_M = 0.3
# A path into another room ends a room's hold once it has been there this long
# and nobody was seen in the old room for as long.
PATH_OUT_S = 3.0
# Only a track that was in the room this recently can end its hold.
PATH_WITHIN_S = 60.0


@dataclass(frozen=True)
class RoomConfig:
    """A room: one or more boxes on the plan (several make an L-shape).

    `sensors` are the ids of the sensors that see it (empty: none does),
    `hold_s` how long it stays occupied after someone was last seen steadily.
    """

    id: str
    boxes: tuple[Box, ...]
    sensors: frozenset[str] = frozenset()
    hold_s: float = HOLD_S

    def __post_init__(self) -> None:
        if not self.boxes:
            raise ValueError("a room needs at least one box")
        if not self.hold_s > 0:
            raise ValueError("hold_s must be positive")

    def distance(self, point: Point) -> float:
        """The smallest distance to one of the boxes, 0 inside, edges included."""
        return min(box.distance(point) for box in self.boxes)


class RoomReason(StrEnum):
    """Why a room is occupied or empty."""

    SEEN = "seen"
    PLACE = "place"
    RECENT = "recent"
    WITNESS = "witness"
    PATH_OUT = "path_out"
    TIMEOUT = "timeout"
    UNKNOWN = "unknown"


_EMPTY_REASONS = frozenset({RoomReason.PATH_OUT, RoomReason.TIMEOUT})


@dataclass(frozen=True)
class RoomState:
    """What a room publishes after one step. None means unknown."""

    count: int | None
    occupied: bool | None
    reason: RoomReason
    since: float | None
    last_seen: float | None


@dataclass
class _Exit:
    """A track left a room: when it was last in it, when it was first in another."""

    left_at: float
    other_since: float | None = None


@dataclass
class _TrackRoom:
    room: str | None
    last_seen: float
    # Rooms the track left and has not been back to, by room id.
    exits: dict[str, _Exit] = field(default_factory=dict)


class _Room:
    def __init__(self, config: RoomConfig) -> None:
        self.config = config
        self.seen = Seen()
        # The room's own decision, before "unknown" is laid over it.
        self.active = False
        # A path ended the hold, and nobody was seen in the room since.
        self.left_by_path = False
        self.empty_reason = RoomReason.TIMEOUT
        self.occupied: bool | None = None
        self.since: float | None = None

    def snapshot(self) -> dict[str, Any]:
        snapshot = {
            "active": self.active,
            **self.seen.snapshot(),
            "since": self.since,
            "reason": self.empty_reason.value,
        }
        if self.left_by_path:
            snapshot["left_by_path"] = True
        return snapshot

    def restore(self, snapshot: Any) -> None:
        if not isinstance(snapshot, Mapping):
            return
        try:
            reason = RoomReason(snapshot.get("reason"))
        except ValueError:
            return
        active = snapshot.get("active")
        since = snapshot.get("since")
        if reason not in _EMPTY_REASONS or not isinstance(active, bool):
            return
        if not Seen.valid(snapshot) or not is_time(since):
            return
        self.active = active
        self.seen.restore(snapshot)
        self.since = since
        self.empty_reason = reason
        self.left_by_path = snapshot.get("left_by_path") is True
        self.occupied = active if since is not None else None

    def state(
        self, now: float, count: int | None, occupied: bool | None, reason: RoomReason
    ) -> RoomState:
        if self.since is None or occupied != self.occupied:
            self.occupied = occupied
            self.since = now
        return RoomState(count, occupied, reason, self.since, self.seen.last_seen)


class Rooms:
    """Occupancy of every room of a floor, step by step (ADR-0008).

    The numbers of the rooms are not added up to the floor's: someone on the
    way is held in one room and seen in the next.
    """

    def __init__(
        self, rooms: Iterable[RoomConfig], snapshot: Mapping[str, Any] | None = None
    ) -> None:
        self._rooms = {cfg.id: _Room(cfg) for cfg in rooms}
        self._tracks: dict[int, _TrackRoom] = {}
        # The room of each track of the last step, for the card only.
        self.track_rooms: dict[int, str] = {}
        if isinstance(snapshot, Mapping):
            for room_id, room in self._rooms.items():
                room.restore(snapshot.get(room_id))

    def snapshot(self) -> dict[str, dict[str, Any]]:
        """Each room's hold to restore after a restart. No position, no track."""
        return {room_id: room.snapshot() for room_id, room in self._rooms.items()}

    def step(
        self,
        now: float,
        tracks: Iterable[Track],
        places: Mapping[str, Iterable[PlaceState]],
        home: int | None = None,
        offline: Collection[str] = (),
        waiting: Collection[str] = (),
        held: Collection[str] = (),
    ) -> dict[str, RoomState]:
        """Update with the tracks of one step and the place states per room id.

        `offline` and `waiting` are sensor ids as for the floor; a sensor in
        both is offline. `held` are the ids of rooms a signal holds: one that
        was occupied stays so up to HOLD_CAP_S after the last steady sighting.
        """
        held = frozenset(held)
        offline = frozenset(offline)
        waiting = frozenset(waiting) - offline
        in_room: dict[str, list[Track]] = {room_id: [] for room_id in self._rooms}
        self.track_rooms = {}
        for track in tracks:
            room_id = self._place_track(now, track)
            if room_id is not None:
                in_room[room_id].append(track)
                self.track_rooms[track.id] = room_id
        self._tracks = {
            tid: t for tid, t in self._tracks.items() if now - t.last_seen <= CONTINUE_S
        }
        left = [rid for t in self._tracks.values() for rid in _due_exits(now, t)]

        steady: dict[str, bool] = {}
        for room_id, room in self._rooms.items():
            all_offline = bool(room.config.sensors) and room.config.sensors <= offline
            steady[room_id] = room.seen.step(
                now, in_room[room_id], all_offline, room.active
            )

        ended: set[str] = set()
        # Checked once per change of room: if somebody else is still seen in
        # the old room now, that person may only sit still later.
        for room_id in left:
            room = self._rooms[room_id]
            sensors = room.config.sensors
            if in_room[room_id] or sensors & (offline | waiting):
                continue
            last = room.seen.last_seen
            if last is not None and last > now - PATH_OUT_S:
                continue
            room.seen.forget()
            room.left_by_path = True
            ended.add(room_id)

        return {
            room_id: self._decide(
                now,
                room,
                list(places.get(room_id, ())),
                home,
                offline,
                waiting,
                ended=room_id in ended,
                held=room_id in held,
            )
            for room_id, room in self._rooms.items()
        }

    def _place_track(self, now: float, track: Track) -> str | None:
        """Find the track's room and note a room it left."""
        point = (track.x, track.y)
        state = self._tracks.get(track.id)
        if state is not None and now - state.last_seen > CONTINUE_S:
            state = None
        before = state.room if state is not None else None
        room_id: str | None = None
        if before is not None and before in self._rooms:
            if self._rooms[before].config.distance(point) <= ROOM_KEEP_M:
                room_id = before
        if room_id is None:
            best: float | None = None
            for rid, room in self._rooms.items():
                d = room.config.distance(point)
                if d <= ROOM_MARGIN_M and (best is None or d < best):
                    room_id, best = rid, d
        if state is None:
            state = _TrackRoom(room_id, now)
            self._tracks[track.id] = state
        if before is not None and room_id != before:
            state.exits[before] = _Exit(state.last_seen)
        if room_id is not None:
            state.exits.pop(room_id, None)
            for ex in state.exits.values():
                if ex.other_since is None:
                    ex.other_since = now
        state.room = room_id
        state.last_seen = now
        return room_id

    def _decide(
        self,
        now: float,
        room: _Room,
        places: list[PlaceState],
        home: int | None,
        offline: frozenset[str],
        waiting: frozenset[str],
        ended: bool,
        held: bool = False,
    ) -> RoomState:
        cfg = room.config
        sensors = cfg.sensors
        all_offline = bool(sensors) and sensors <= offline
        quiet = room.seen.quiet(now)
        recent = room.active and quiet is not None and quiet < cfg.hold_s
        if room.seen.seen:
            room.left_by_path = False
            reason = RoomReason.SEEN
        elif any(p.occupied for p in places):
            reason = RoomReason.PLACE
        elif recent:
            reason = RoomReason.RECENT
        elif (
            room.active
            and held
            and room.seen.last_steady is not None
            and now < room.seen.last_steady + HOLD_CAP_S
        ):
            # A signal holds the room; it never starts one. A path out forgot
            # `last_steady`, so it ends this hold too.
            reason = RoomReason.WITNESS
        elif room.active and all_offline:
            # The hold ran out while nobody could see: not forgotten.
            return room.state(now, None, None, RoomReason.UNKNOWN)
        else:
            if room.active:
                by_path = ended or (room.left_by_path and _last_left_by_path(places))
                room.empty_reason = (
                    RoomReason.PATH_OUT if by_path else RoomReason.TIMEOUT
                )
                room.left_by_path = False
            reason = room.empty_reason
        room.active = reason not in _EMPTY_REASONS

        if not room.active and (
            not sensors
            or all_offline
            or sensors & waiting
            or any(p.maybe for p in places)
        ):
            return room.state(now, None, None, RoomReason.UNKNOWN)
        if not room.active:
            return room.state(now, 0, False, reason)
        count = sum(p.count or 0 for p in places)
        if home is not None:
            count = min(count, home)
        count = max(count, room.seen.count(now), 1)
        return room.state(now, count, True, reason)


def _last_left_by_path(places: Iterable[PlaceState]) -> bool:
    """Whether the place that emptied last did so with `path_out`.

    The others keep the reason they once emptied with, which says nothing now.
    """
    empty = [p for p in places if p.occupied is False and p.since is not None]
    if not empty:
        return False
    last = max(p.since for p in empty)
    return any(p.since == last and p.reason is PlaceReason.PATH_OUT for p in empty)


def _due_exits(now: float, state: _TrackRoom) -> list[str]:
    """The rooms a track left that are due for their one check, and drop them."""
    due: list[str] = []
    for room_id, ex in list(state.exits.items()):
        if now - ex.left_at > PATH_WITHIN_S:
            del state.exits[room_id]
        elif ex.other_since is not None and now - ex.other_since >= PATH_OUT_S:
            del state.exits[room_id]
            due.append(room_id)
    return due
