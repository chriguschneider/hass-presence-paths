"""Checks for values read back from a snapshot, shared by places, rooms and floor."""

from __future__ import annotations

from typing import Any


def is_time(value: Any) -> bool:
    """A time of a snapshot: a number or None, never a bool."""
    return value is None or (
        isinstance(value, (int, float)) and not isinstance(value, bool)
    )
