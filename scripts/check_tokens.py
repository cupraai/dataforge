"""Check that stylesheets size type, round corners and set lines from the scale tokens."""

from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
STYLES = ROOT / "frontend" / "src" / "styles"
# The scales themselves are defined here.
EXEMPT_DIRS = ("abstracts/", "tokens/")

_FONT_SIZE = re.compile(r"(?<![\w$-])font-size\s*:\s*([^;{}]+);")
_ALLOWED = re.compile(
    r"^(?:var\(--text-[\w-]+\)|\$[\w-]+|inherit|100%"
    # Text drawn on a picture grows with it.
    r"|calc\(var\(--[\w-]+\) \* 100cq[hw]\))$"
)
_RADIUS = re.compile(r"(?<![\w$-])border(?:-[a-z]+)*-radius\s*:\s*([^;{}]+);")
_RADIUS_PART = re.compile(r"^(?:var\(--radius(?:-[\w-]+)?\)|\$[\w-]+|0|50%|inherit|[12]px)$")
_LINE_HEIGHT = re.compile(r"(?<![\w$-])line-height\s*:")
# Rounds every element's line from `--line`, so text sits on whole pixels.
_LINE_HEIGHT_HOME = "styles/base/_typography.scss"
_LINE_COMMENT = re.compile(r"(?<!:)//.*$")


def problems_in(relative: str, source: str) -> list[str]:
    found = []
    for number, line in enumerate(source.splitlines(), start=1):
        code = _LINE_COMMENT.sub("", line)
        for match in _FONT_SIZE.finditer(code):
            value = match.group(1).strip()
            if not _ALLOWED.match(value):
                found.append(f"{relative}:{number}: font-size {value!r}; use a var(--text-*) token")
        for match in _RADIUS.finditer(code):
            value = match.group(1).strip()
            if not all(_RADIUS_PART.match(part) for part in value.split()):
                found.append(f"{relative}:{number}: radius {value!r}; use a var(--radius-*) token")
        if _LINE_HEIGHT.search(code) and relative != _LINE_HEIGHT_HOME:
            found.append(f"{relative}:{number}: line-height; set `--line` instead")
    return found


def collect_problems() -> list[str]:
    found = []
    for path in sorted(STYLES.rglob("*.scss")):
        relative = path.relative_to(STYLES).as_posix()
        if relative.startswith(EXEMPT_DIRS):
            continue
        found.extend(problems_in(f"styles/{relative}", path.read_text(encoding="utf-8")))
    return found


def main() -> int:
    found = collect_problems()
    for problem in found:
        print(problem)
    if found:
        print(f"\n{len(found)} value(s) off the type, radius or line scale.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
