from __future__ import annotations

import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LOCKS = (
    ("backend/requirements.in", "backend/requirements.txt"),
    ("backend/requirements-dev.in", "backend/requirements-dev.txt"),
    (".github/docs-requirements.in", ".github/docs-requirements.txt"),
)
_PIN = re.compile(r"^([A-Za-z0-9][A-Za-z0-9._-]*)(?:\[[^\]]*\])?==([^\s;\\]+)")


def _pins(text: str) -> dict[str, str]:
    pins: dict[str, str] = {}
    for line in text.splitlines():
        if match := _PIN.match(line):
            pins[re.sub(r"[-_.]+", "-", match[1]).lower()] = match[2]
    return pins


class RequirementLockTests(unittest.TestCase):
    def test_every_source_pin_is_locked_at_the_same_version(self) -> None:
        for source, lock in LOCKS:
            locked = _pins((ROOT / lock).read_text())
            for name, version in _pins((ROOT / source).read_text()).items():
                with self.subTest(lock=lock, package=name):
                    self.assertEqual(locked.get(name), version, "run scripts/lock_requirements.py")

    def test_every_locked_requirement_carries_a_hash(self) -> None:
        # pip installs nothing from a file once one entry lacks a hash.
        for _, lock in LOCKS:
            for entry in re.split(r"\n(?=\S)", (ROOT / lock).read_text()):
                if _PIN.match(entry):
                    with self.subTest(lock=lock, entry=entry.split()[0]):
                        self.assertIn("--hash=sha256:", entry)


if __name__ == "__main__":
    unittest.main()
