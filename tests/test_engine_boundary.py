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


def test_engine_does_not_import_home_assistant() -> None:
    files = sorted(ENGINE.rglob("*.py"))
    assert files, "engine/ is missing"
    for path in files:
        for name in _imports(ast.parse(path.read_text(encoding="utf-8"))):
            assert name.split(".")[0] != "homeassistant", f"{path.name}: {name}"
            assert not name.startswith(".."), f"{path.name}: {name}"
