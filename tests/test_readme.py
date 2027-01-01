"""The README stays short and names only what exists (issue #40).

Stdlib only, apart from the engine, which imports nothing of Home Assistant.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

from custom_components.silly_walks.engine.floor import FloorReason
from custom_components.silly_walks.engine.places import Reason

ROOT = Path(__file__).resolve().parent.parent
README = (ROOT / "README.md").read_text(encoding="utf-8")
STRINGS = json.loads(
    (ROOT / "custom_components" / "silly_walks" / "strings.json").read_text(
        encoding="utf-8"
    )
)
MAX_WORDS = 1500

# Words of Home Assistant's own UI, and states the README stresses.
UI_WORDS = {
    "Custom repositories",
    "Integration",
    "Silly Walks",
    "Reconfigure",
    "Include pre-releases",
    "unknown",
}
# Backticked words in the Entities section that are not reasons.
ENTITY_WORDS = {
    "occupancy",
    "enum",
    "connectivity",
    "on",
    "off",
    "reason",
    "last_seen",
    "sensors_missing",
    "ends",
}


def _texts(obj: object) -> set[str]:
    if isinstance(obj, dict):
        return set().union(*(_texts(value) for value in obj.values()))
    return {obj} if isinstance(obj, str) else set()


def _section(title: str) -> str:
    match = re.search(rf"^## {title}\n(.*?)(?=^## )", README, re.M | re.S)
    assert match, f"README has no section {title!r}"
    return match.group(1)


def test_readme_is_short() -> None:
    words = len(README.split())
    assert words <= MAX_WORDS, f"README has {words} words, at most {MAX_WORDS}"


def test_every_label_in_italics_exists() -> None:
    """*Door contact*, *Add place*, ...: the forms and entities carry them."""
    labels = _texts(STRINGS)
    services = {
        f"Silly Walks: {service['name']}" for service in STRINGS["services"].values()
    }
    known = labels | services | UI_WORDS
    named = {
        " ".join(match.split())
        for match in re.findall(r"(?<![*\w])\*([^*]+?)\*(?![*\w])", README)
    }
    assert named, "no label found; did the pattern break?"
    assert named <= known, f"README names labels that do not exist: {named - known}"


def test_reasons_match_the_engine() -> None:
    """The Entities section lists every reason, and no other."""
    words = set(re.findall(r"`([a-z_]+)`", _section("Entities")))
    reasons = {r.value for r in Reason} | {r.value for r in FloorReason}
    assert reasons <= words, f"README misses reasons: {reasons - words}"
    assert words - ENTITY_WORDS <= reasons, (
        f"README names reasons that do not exist: {words - ENTITY_WORDS - reasons}"
    )


def test_readme_links_the_setup_guide() -> None:
    assert (ROOT / "docs" / "setup.md").is_file()
    assert "(docs/setup.md)" in _section("Configuration")
