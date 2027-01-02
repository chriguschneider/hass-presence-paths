"""ADR-0003: the engine never imports Home Assistant."""

from __future__ import annotations

import ast
from pathlib import Path

ENGINE = Path(__file__).resolve().parent.parent / (
    "custom_components/silly_walks/engine"
)


def _imports(tree: ast.AST) -> set[str]:
    found: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            found |= {alias.name for alias in node.names}
        elif isinstance(node, ast.ImportFrom):
            # A relative import above engine/ would pull in HA modules too.
            found.add("." * node.level + (node.module or ""))
    return found


HOUSEHOLD = ENGINE.parent / "household"


def test_engine_does_not_import_home_assistant() -> None:
    files = sorted(ENGINE.rglob("*.py"))
    assert files, "engine/ is missing"
    for path in files:
        for name in _imports(ast.parse(path.read_text(encoding="utf-8"))):
            assert name.split(".")[0] != "homeassistant", f"{path.name}: {name}"
            assert not name.startswith(".."), f"{path.name}: {name}"


def test_household_imports_only_itself() -> None:
    """ADR-0010: no Home Assistant, nothing above itself, not engine/."""
    files = sorted(HOUSEHOLD.rglob("*.py"))
    assert files, "household/ is missing"
    for path in files:
        for name in _imports(ast.parse(path.read_text(encoding="utf-8"))):
            assert name.split(".")[0] != "homeassistant", f"{path.name}: {name}"
            assert not name.startswith(".."), f"{path.name}: {name}"
            assert "engine" not in name.split("."), f"{path.name}: {name}"
            assert not name.startswith("custom_components"), f"{path.name}: {name}"


def test_engine_does_not_import_household() -> None:
    for path in sorted(ENGINE.rglob("*.py")):
        for name in _imports(ast.parse(path.read_text(encoding="utf-8"))):
            assert "household" not in name.split("."), f"{path.name}: {name}"
