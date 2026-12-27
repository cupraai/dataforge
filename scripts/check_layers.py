"""Check backend and frontend architecture layer rules and module cycles.

Run from the project root:
  backend/.venv/Scripts/python scripts/check_layers.py [--scope SCOPE]
"""

from __future__ import annotations

import argparse
import ast
import json
import posixpath
import re
import sys
from dataclasses import dataclass
from pathlib import Path

from py_version import require_python

require_python()

ROOT = Path(__file__).resolve().parent.parent
BACKEND_PKG = ROOT / "backend" / "dataforge"
FRONTEND_SRC = ROOT / "frontend" / "src"
BASELINE_PATH = Path(__file__).resolve().with_name("layer_baseline.json")

BACKEND_LEVELS: dict[str, int] = {
    "platform": 0,
    "assets": 1,
    "engine": 2,
    "modules": 3,
    "library": 4,
    "workflows": 5,
    "app": 6,
}

BACKEND_MODULE_LINKS: dict[str, frozenset[str]] = {
    "generation": frozenset({"captions", "editing"}),
    "timeline": frozenset({"captions", "editing"}),
}

FRONTEND_LEVELS: dict[str, int] = {
    "shared": 0,
    "entities": 1,
    "features": 2,
    "workspaces": 3,
    "app": 4,
}

ENTITY_ORDER: tuple[str, ...] = (
    "preferences",
    "caption",
    "asset",
    "edit",
    "folder",
    "service",
    "operation",
    "comfy",
    "project",
    "navigation",
)
ENTITY_RANK: dict[str, int] = {name: index for index, name in enumerate(ENTITY_ORDER)}

_TS_BLOCK_COMMENT = re.compile(r"/\*[\s\S]*?\*/")
_TS_LINE_COMMENT = re.compile(r"(?<!:)//[^\n]*")
_TS_STATIC_IMPORT = re.compile(
    r"""(?:^|[\n;])\s*(import|export)\s+(type\s+)?([\s\S]*?\s+from\s+)?["']([^"']+)["']"""
)
_TS_DYNAMIC_IMPORT = re.compile(r"""\bimport\(\s*["']([^"']+)["']\s*\)""")
_TS_URL_IMPORT = re.compile(
    r"""new\s+URL\(\s*["']([^"']+)["']\s*,\s*import\.meta\.url\s*\)"""
)


@dataclass(frozen=True)
class BackendAnalysis:
    violations: list[str]
    http_violations: list[str]
    cycles: list[str]
    errors: list[str]


@dataclass(frozen=True)
class FrontendAnalysis:
    violations: list[str]
    cycles: list[str]
    errors: list[str]


def _backend_layer(module: str) -> tuple[str, str | None] | None:
    parts = module.split(".")
    if len(parts) < 2 or parts[0] != "dataforge":
        return None
    top = parts[1]
    if top not in BACKEND_LEVELS:
        return None
    if top == "modules" and len(parts) >= 3:
        return ("modules", parts[2])
    return (top, None)


def _backend_allowed(src: tuple[str, str | None], dst: tuple[str, str | None]) -> bool:
    if src == dst:
        return True
    src_level = BACKEND_LEVELS[src[0]]
    dst_level = BACKEND_LEVELS[dst[0]]
    if dst_level < src_level:
        return True
    if src_level == 3 and dst_level == 3 and src[1] and dst[1]:
        return dst[1] in BACKEND_MODULE_LINKS.get(src[1], frozenset())
    return False


def _tarjan_sccs(graph: dict[str, set[str]]) -> list[list[str]]:
    index = 0
    indices: dict[str, int] = {}
    lowlink: dict[str, int] = {}
    stack: list[str] = []
    on_stack: set[str] = set()
    sccs: list[list[str]] = []

    def strongconnect(node: str) -> None:
        nonlocal index
        indices[node] = index
        lowlink[node] = index
        index += 1
        stack.append(node)
        on_stack.add(node)

        for neighbor in sorted(graph.get(node, ())):
            if neighbor not in graph:
                continue
            if neighbor not in indices:
                strongconnect(neighbor)
                lowlink[node] = min(lowlink[node], lowlink[neighbor])
            elif neighbor in on_stack:
                lowlink[node] = min(lowlink[node], indices[neighbor])

        if lowlink[node] == indices[node]:
            component: list[str] = []
            while True:
                member = stack.pop()
                on_stack.remove(member)
                component.append(member)
                if member == node:
                    break
            if len(component) > 1 or node in graph.get(node, ()):
                sccs.append(sorted(component))

    for node in sorted(graph):
        if node not in indices:
            strongconnect(node)
    return sorted(sccs)


def _backend_module_name(path: Path, root: Path) -> str:
    rel = path.relative_to(root).with_suffix("")
    return "dataforge." + ".".join(rel.parts)


def _is_type_checking_guard(node: ast.If) -> bool:
    test = node.test
    if isinstance(test, ast.Name) and test.id == "TYPE_CHECKING":
        return True
    return isinstance(test, ast.Attribute) and test.attr == "TYPE_CHECKING"


def _iter_python_imports(
    node: ast.AST,
    module: str,
    known: set[str],
    *,
    in_type_checking: bool = False,
) -> list[tuple[str, bool]]:
    """Return ``(target_module, is_runtime)`` pairs, including imports inside functions."""
    found: list[tuple[str, bool]] = []
    package_parts = module.split(".")[:-1]

    def visit(current: ast.AST, type_only: bool) -> None:
        if isinstance(current, ast.If) and _is_type_checking_guard(current):
            for stmt in current.body:
                visit(stmt, True)
            for stmt in current.orelse:
                visit(stmt, type_only)
            return

        if isinstance(current, ast.Import):
            for alias in current.names:
                found.append((alias.name, not type_only))
            return

        if isinstance(current, ast.ImportFrom):
            if current.level:
                base = package_parts[: len(package_parts) - (current.level - 1)]
                prefix = ".".join([*base, current.module] if current.module else base)
            else:
                prefix = current.module or ""
            if not prefix:
                return
            emitted_submodule = False
            for alias in current.names:
                candidate = f"{prefix}.{alias.name}"
                if candidate in known:
                    found.append((candidate, not type_only))
                    emitted_submodule = True
            if not emitted_submodule:
                found.append((prefix, not type_only))
            return

        for child in ast.iter_child_nodes(current):
            visit(child, type_only)

    visit(node, in_type_checking)
    return found


def analyze_backend(root: Path = BACKEND_PKG) -> BackendAnalysis:
    if not root.is_dir():
        return BackendAnalysis(
            [], [], [], [f"Missing backend package directory: {root}"]
        )

    errors: list[str] = []
    prod_files: list[Path] = []
    for path in sorted(root.rglob("*.py")):
        if "__pycache__" in path.parts:
            continue
        if path.name == "__init__.py":
            if path.read_text(encoding="utf-8").strip():
                try:
                    shown = path.relative_to(ROOT).as_posix()
                except ValueError:
                    shown = path.relative_to(root).as_posix()
                errors.append(f"Non-empty __init__.py (barrels are forbidden): {shown}")
            continue
        if path.name.startswith("test_") or path.name == "_test_client.py":
            continue
        prod_files.append(path)

    known_modules = {_backend_module_name(path, root) for path in prod_files}
    graph: dict[str, set[str]] = {mod: set() for mod in known_modules}
    violations: set[str] = set()
    http_violations: set[str] = set()

    for path in prod_files:
        src_mod = _backend_module_name(path, root)
        src_layer = _backend_layer(src_mod)
        if src_layer is None:
            continue
        tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
        for target, is_runtime in _iter_python_imports(tree, src_mod, known_modules):
            if target == "fastapi" or target.startswith("fastapi."):
                if src_layer[0] != "app":
                    http_violations.add(f"{src_mod} -> fastapi")
                continue
            if not target.startswith("dataforge."):
                continue
            if is_runtime and target in known_modules:
                graph[src_mod].add(target)
            dst_layer = _backend_layer(target)
            if dst_layer is not None and not _backend_allowed(src_layer, dst_layer):
                violations.add(f"{src_mod} -> {target}")

    cycles = [" <-> ".join(scc) for scc in _tarjan_sccs(graph)]
    return BackendAnalysis(
        sorted(violations), sorted(http_violations), cycles, sorted(errors)
    )


def _strip_ts_comments(source: str) -> str:
    without_block = _TS_BLOCK_COMMENT.sub("", source)
    return _TS_LINE_COMMENT.sub("", without_block)


def _frontend_layer(rel_posix: str) -> tuple[str, str | None] | None:
    parts = rel_posix.split("/")
    if not parts or parts[0] not in FRONTEND_LEVELS:
        return None
    top = parts[0]
    if top in ("entities", "features", "workspaces") and len(parts) >= 2:
        return (top, parts[1])
    return (top, None)


def _frontend_allowed(src: tuple[str, str | None], dst: tuple[str, str | None]) -> bool:
    if src == dst:
        return True
    src_level = FRONTEND_LEVELS[src[0]]
    dst_level = FRONTEND_LEVELS[dst[0]]
    if dst_level < src_level:
        return True
    if src_level == 1 and dst_level == 1 and src[1] and dst[1]:
        return ENTITY_RANK.get(dst[1], 999) < ENTITY_RANK.get(src[1], -1)
    return False


def _is_type_only_clause(type_kw: str | None, clause: str | None) -> bool:
    if type_kw:
        return True
    if not clause:
        return False
    stripped = clause.strip()
    if stripped.endswith("from"):
        stripped = stripped[:-4].strip()
    if not (stripped.startswith("{") and stripped.endswith("}")):
        return False
    members = [part.strip() for part in stripped[1:-1].split(",") if part.strip()]
    return bool(members) and all(re.match(r"^type\s+", member) for member in members)


def _resolve_ts_target(src_rel: str, spec: str, known: dict[str, str]) -> str | None:
    if spec.startswith("@/"):
        raw = spec[2:]
    elif spec.startswith("."):
        parent = posixpath.dirname(src_rel)
        raw = posixpath.normpath(posixpath.join(parent, spec))
        if raw.startswith(".."):
            return None
    else:
        return None

    for suffix in ("", ".ts", ".tsx", "/index.ts", "/index.tsx"):
        candidate = raw + suffix
        if candidate in known:
            return known[candidate]
    return raw


def _iter_ts_imports(source: str) -> list[tuple[str, bool]]:
    """Return ``(specifier, is_runtime)`` pairs from comment-stripped TypeScript source."""
    found: list[tuple[str, bool]] = []
    for match in _TS_STATIC_IMPORT.finditer(source):
        type_only = _is_type_only_clause(match.group(2), match.group(3))
        found.append((match.group(4), not type_only))
    for pattern in (_TS_DYNAMIC_IMPORT, _TS_URL_IMPORT):
        for spec in pattern.findall(source):
            found.append((spec, True))
    return found


def analyze_frontend(root: Path = FRONTEND_SRC) -> FrontendAnalysis:
    if not root.is_dir():
        return FrontendAnalysis([], [], [f"Missing frontend source directory: {root}"])

    prod_files: list[Path] = []
    for path in sorted(root.rglob("*")):
        if path.suffix not in (".ts", ".tsx"):
            continue
        if (
            path.name.endswith(".d.ts")
            or ".test." in path.name
            or ".spec." in path.name
        ):
            continue
        rel = path.relative_to(root).as_posix()
        top = rel.split("/", 1)[0]
        if top not in FRONTEND_LEVELS:
            continue
        prod_files.append(path)

    known: dict[str, str] = {}
    for path in prod_files:
        rel = path.relative_to(root).as_posix()
        known[rel] = rel
        known[rel.rsplit(".", 1)[0]] = rel

    graph: dict[str, set[str]] = {
        path.relative_to(root).as_posix(): set() for path in prod_files
    }
    violations: set[str] = set()

    for path in prod_files:
        src_rel = path.relative_to(root).as_posix()
        src_layer = _frontend_layer(src_rel)
        if src_layer is None:
            continue
        cleaned = _strip_ts_comments(path.read_text(encoding="utf-8"))
        for spec, is_runtime in _iter_ts_imports(cleaned):
            target = _resolve_ts_target(src_rel, spec, known)
            if target is None:
                continue
            if is_runtime and target in graph:
                graph[src_rel].add(target)
            dst_layer = _frontend_layer(target)
            if dst_layer is not None and not _frontend_allowed(src_layer, dst_layer):
                violations.add(f"{src_rel} -> {target}")

    cycles = [" <-> ".join(scc) for scc in _tarjan_sccs(graph)]
    return FrontendAnalysis(sorted(violations), cycles, [])


def _compare(label: str, actual: list[str], baseline: list[str]) -> list[str]:
    actual_set = set(actual)
    baseline_set = set(baseline)
    problems: list[str] = []
    for item in sorted(actual_set - baseline_set):
        problems.append(f"New {label}: {item}")
    for item in sorted(baseline_set - actual_set):
        problems.append(f"Stale {label} in baseline (remove it): {item}")
    return problems


def check_layers(
    scope: str = "all",
    *,
    baseline_path: Path = BASELINE_PATH,
    backend_root: Path = BACKEND_PKG,
    frontend_root: Path = FRONTEND_SRC,
) -> list[str]:
    baseline = (
        json.loads(baseline_path.read_text(encoding="utf-8"))
        if baseline_path.is_file()
        else {}
    )
    problems: list[str] = []
    if scope in ("all", "backend"):
        result = analyze_backend(backend_root)
        problems.extend(result.errors)
        problems.extend(
            _compare(
                "backend layer violation",
                result.violations,
                baseline.get("backend", []),
            )
        )
        problems.extend(
            _compare(
                "backend FastAPI import outside app",
                result.http_violations,
                baseline.get("backend_http", []),
            )
        )
        problems.extend(
            _compare(
                "backend import cycle",
                result.cycles,
                baseline.get("backend_cycles", []),
            )
        )
    if scope in ("all", "frontend"):
        result = analyze_frontend(frontend_root)
        problems.extend(result.errors)
        problems.extend(
            _compare(
                "frontend layer violation",
                result.violations,
                baseline.get("frontend", []),
            )
        )
        problems.extend(
            _compare(
                "frontend import cycle",
                result.cycles,
                baseline.get("frontend_cycles", []),
            )
        )
    return problems


def _build_baseline_payload(
    backend_root: Path = BACKEND_PKG, frontend_root: Path = FRONTEND_SRC
) -> dict[str, list[str]]:
    backend = analyze_backend(backend_root)
    frontend = analyze_frontend(frontend_root)
    return {
        "backend": backend.violations,
        "backend_http": backend.http_violations,
        "backend_cycles": backend.cycles,
        "frontend": frontend.violations,
        "frontend_cycles": frontend.cycles,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--scope", choices=("all", "backend", "frontend"), default="all"
    )
    parser.add_argument(
        "--print-baseline",
        action="store_true",
        help="Print the current violations and cycles as JSON.",
    )
    args = parser.parse_args(argv)

    if args.print_baseline:
        print(json.dumps(_build_baseline_payload(), indent=2))
        return 0

    problems = check_layers(args.scope)
    for problem in problems:
        print(problem)
    if problems:
        print(f"\nFound {len(problems)} layer problems.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
