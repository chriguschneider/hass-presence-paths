"""ADR-0014: sleep/ imports nothing of Home Assistant or of its neighbours."""

from __future__ import annotations

import ast
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent / "custom_components/silly_walks"
SLEEP = ROOT / "sleep"


def _imports(tree: ast.AST) -> set[str]:
    found: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            found |= {alias.name for alias in node.names}
        elif isinstance(node, ast.ImportFrom):
            found.add("." * node.level + (node.module or ""))
    return found


def _names(folder: Path) -> list[tuple[str, str]]:
    return [
        (path.name, name)
        for path in sorted(folder.rglob("*.py"))
        for name in _imports(ast.parse(path.read_text(encoding="utf-8")))
    ]


def test_sleep_imports_only_itself() -> None:
    found = _names(SLEEP)
    assert found, "sleep/ is missing"
    for file, name in found:
        assert name.split(".")[0] != "homeassistant", f"{file}: {name}"
        assert not name.startswith(".."), f"{file}: {name}"
        assert "engine" not in name.split("."), f"{file}: {name}"
        assert "household" not in name.split("."), f"{file}: {name}"
        assert not name.startswith("custom_components"), f"{file}: {name}"


def test_engine_and_household_do_not_import_sleep() -> None:
    for folder in (ROOT / "engine", ROOT / "household"):
        assert list(folder.rglob("*.py")), f"{folder.name}/ is missing"
        for file, name in _names(folder):
            assert "sleep" not in name.split("."), f"{file}: {name}"
