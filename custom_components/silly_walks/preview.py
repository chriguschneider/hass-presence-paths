"""A trial of the last 24 hours for the signals of a room (ADR-0012).

Reads the recorder's history of the signals given, saved or not, and lets the
engine replay it. Nothing is stored and no entity id is answered.
"""

from __future__ import annotations

from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from .engine.signals import Signal, timeline, value_of
from .signal_rooms import _domain, _signal, parse_signals, signal_kind

WINDOW_S = 24 * 3600.0

_NAMES = {True: "occupied", False: "empty", None: "unknown"}


def recorder_loaded(hass: HomeAssistant) -> bool:
    return "recorder" in hass.config.components


def _history(
    hass: HomeAssistant, entity_ids: list[str], start: float, end: float
) -> dict[str, list[Any]]:
    """Runs in the recorder's executor."""
    from homeassistant.components.recorder.history import get_significant_states

    return get_significant_states(
        hass,
        dt_util.utc_from_timestamp(start),
        dt_util.utc_from_timestamp(end),
        entity_ids,
        include_start_time_state=True,
        significant_changes_only=False,
        no_attributes=True,
    )


def _segments(
    signals: list[Signal],
    history: dict[str, list[Any]],
    start: float,
    end: float,
) -> list[dict[str, Any]]:
    """Runs in the executor: the engine's replay of the history."""
    events = sorted(
        (
            (
                state.last_updated.timestamp(),
                entity_id,
                value_of(_domain(entity_id), state.state),
            )
            for entity_id, states in history.items()
            for state in states
        ),
        key=lambda event: event[0],
    )
    return [
        {"from": low, "to": high, "state": _NAMES[occupied]}
        for low, high, occupied in timeline(signals, events, start, end)
    ]


async def async_preview(
    hass: HomeAssistant, stored: list[dict[str, Any]]
) -> dict[str, Any]:
    """How the last 24 hours would have been with these (valid) signals."""
    from homeassistant.components.recorder import get_instance

    end = dt_util.utcnow().timestamp()
    start = end - WINDOW_S
    signals = [
        _signal(item, signal_kind(hass, item.entity_id))
        for item in parse_signals({"signals": stored})
    ]
    history: dict[str, list[Any]] = {}
    if signals:
        instance = get_instance(hass)
        history = await instance.async_add_executor_job(
            _history, hass, [s.id for s in signals], start, end
        )
    segments = await get_instance(hass).async_add_executor_job(
        _segments, signals, history, start, end
    )
    return {"start": start, "end": end, "segments": segments}
