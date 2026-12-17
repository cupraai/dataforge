"""Hash-lock the Python requirement files for every platform from their hand-edited .in sources.

Extra arguments, such as ``--upgrade-package NAME``, go to every compilation.
"""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LOCKS = (
    ("backend/requirements.in", "backend/requirements.txt"),
    ("backend/requirements-dev.in", "backend/requirements-dev.txt"),
    (".github/docs-requirements.in", ".github/docs-requirements.txt"),
)
#: Matches min-release-age in frontend/.npmrc: hijacked releases are usually pulled within days.
COOLDOWN = "7 days"


def main(argv: list[str]) -> int:
    series = ".".join((ROOT / ".python-version").read_text().strip().split(".")[:2])
    for source, output in LOCKS:
        command = [
            sys.executable,
            "-m",
            "uv",
            "pip",
            "compile",
            source,
            "--output-file",
            output,
            "--universal",
            "--python-version",
            series,
            "--generate-hashes",
            "--exclude-newer",
            COOLDOWN,
            "--custom-compile-command",
            "python scripts/lock_requirements.py",
            "--quiet",
            *argv,
        ]
        result = subprocess.run(command, cwd=ROOT, check=False)
        if result.returncode != 0:
            return result.returncode
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
