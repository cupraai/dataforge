from __future__ import annotations

import functools
import importlib.util
import json
import sys
import tempfile
import unittest
from pathlib import Path
from types import ModuleType

ROOT = Path(__file__).resolve().parents[2]
SCRIPTS = ROOT / "scripts"
CHECK_LAYERS_PATH = SCRIPTS / "check_layers.py"


@functools.cache
def _load_check_layers() -> ModuleType:
    sys.path.insert(0, str(SCRIPTS))
    try:
        spec = importlib.util.spec_from_file_location("dataforge_check_layers", CHECK_LAYERS_PATH)
        if spec is None or spec.loader is None:
            raise RuntimeError(f"Cannot load {CHECK_LAYERS_PATH}")
        module = importlib.util.module_from_spec(spec)
        sys.modules[spec.name] = module
        spec.loader.exec_module(module)
        return module
    finally:
        sys.path.remove(str(SCRIPTS))


def _write(base: Path, rel: str, content: str) -> None:
    path = base / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content, encoding="utf-8")


class CheckLayersBackendTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.mod = _load_check_layers()

    def test_enforces_backend_layers_function_imports_module_links_and_fastapi(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            pkg = Path(raw) / "dataforge"
            _write(pkg, "__init__.py", "")
            _write(pkg, "platform/db.py", "def ok(): pass\n")
            _write(pkg, "assets/files.py", "from dataforge.platform import db\n")
            _write(
                pkg,
                "assets/bad.py",
                "from fastapi import HTTPException\n"
                "def f():\n"
                "    from dataforge.library import listing\n",
            )
            _write(pkg, "library/listing.py", "from dataforge.assets import files\n")
            _write(pkg, "modules/captions/c.py", "from dataforge.platform import db\n")
            _write(pkg, "modules/editing/e.py", "from dataforge.modules.captions import c\n")
            _write(
                pkg,
                "modules/generation/g.py",
                "from dataforge.modules.captions import c\n"
                "from dataforge.modules.editing import e\n",
            )
            _write(
                pkg,
                "modules/timeline/t.py",
                "from dataforge.modules.captions import c\n"
                "from dataforge.modules.editing import e\n",
            )
            _write(pkg, "app/routes.py", "from fastapi import APIRouter\n")
            _write(pkg, "app/__init__.py", "from dataforge.app import routes\n")

            result = self.mod.analyze_backend(pkg)

        self.assertEqual(
            result.violations,
            [
                "dataforge.assets.bad -> dataforge.library.listing",
                "dataforge.modules.editing.e -> dataforge.modules.captions.c",
            ],
        )
        self.assertEqual(result.http_violations, ["dataforge.assets.bad -> fastapi"])
        self.assertEqual(result.cycles, [])
        self.assertEqual(len(result.errors), 1)
        self.assertIn("Non-empty __init__.py", result.errors[0])

    def test_detects_backend_cycles_but_ignores_type_checking_cycles(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            pkg = Path(raw) / "dataforge"
            _write(pkg, "platform/a.py", "from dataforge.platform import b\n")
            _write(pkg, "platform/b.py", "from dataforge.platform import a\n")
            _write(
                pkg,
                "assets/x.py",
                "from typing import TYPE_CHECKING\n"
                "if TYPE_CHECKING:\n"
                "    from dataforge.assets import y\n",
            )
            _write(pkg, "assets/y.py", "from dataforge.assets import x\n")

            result = self.mod.analyze_backend(pkg)

        self.assertEqual(result.cycles, ["dataforge.platform.a <-> dataforge.platform.b"])


class CheckLayersFrontendTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.mod = _load_check_layers()

    def test_enforces_frontend_layers_entity_order_and_type_only_cycles(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            src = Path(raw) / "src"
            _write(src, "shared/util.ts", "export const x = 1;\n")
            _write(src, "entities/preferences/p.ts", 'import { a } from "@/entities/asset/a";\n')
            _write(src, "entities/asset/a.ts", 'import { x } from "@/shared/util";\n')
            _write(
                src,
                "entities/folder/f.ts",
                'import { a } from "@/entities/asset/a";\n'
                'const lazy = () => import("@/features/gallery/g");\n',
            )
            _write(src, "features/gallery/g.ts", 'import { v } from "@/features/viewer/v";\n')
            _write(src, "features/viewer/v.ts", 'import { a } from "@/entities/asset/a";\n')
            _write(
                src,
                "workspaces/timeline/a.ts",
                'import type { B } from "./b";\nexport type A = B;\n',
            )
            _write(
                src,
                "workspaces/timeline/b.ts",
                'import { type A } from "./a";\nexport interface B { a?: A }\n',
            )
            _write(
                src, "workspaces/library/c.ts", 'import { d } from "./d";\nexport const c = d;\n'
            )
            _write(
                src, "workspaces/library/d.ts", 'import { c } from "./c";\nexport const d = c;\n'
            )

            result = self.mod.analyze_frontend(src)

        self.assertEqual(
            result.violations,
            [
                "entities/folder/f.ts -> features/gallery/g.ts",
                "entities/preferences/p.ts -> entities/asset/a.ts",
                "features/gallery/g.ts -> features/viewer/v.ts",
            ],
        )
        self.assertEqual(
            result.cycles,
            ["workspaces/library/c.ts <-> workspaces/library/d.ts"],
        )


class CheckLayersBaselineTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.mod = _load_check_layers()

    def test_fails_on_new_or_stale_baseline_entries(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            root = Path(raw)
            pkg = root / "dataforge"
            src = root / "src"
            _write(pkg, "platform/p.py", "from dataforge.assets import a\n")
            _write(pkg, "assets/a.py", "x = 1\n")
            _write(src, "shared/s.ts", "export const s = 1;\n")
            baseline = root / "baseline.json"
            baseline.write_text(
                json.dumps(
                    {
                        "backend": ["dataforge.platform.p -> dataforge.assets.a"],
                        "backend_http": [],
                        "backend_cycles": [],
                        "frontend": [],
                        "frontend_cycles": [],
                    }
                ),
                encoding="utf-8",
            )

            self.assertEqual(
                self.mod.check_layers(
                    "all", baseline_path=baseline, backend_root=pkg, frontend_root=src
                ),
                [],
            )

            baseline.write_text(
                json.dumps(
                    {
                        "backend": ["dataforge.assets.stale -> dataforge.library.x"],
                        "backend_http": [],
                        "backend_cycles": [],
                        "frontend": [],
                        "frontend_cycles": [],
                    }
                ),
                encoding="utf-8",
            )
            problems = self.mod.check_layers(
                "all", baseline_path=baseline, backend_root=pkg, frontend_root=src
            )
            self.assertEqual(len(problems), 2)
            self.assertTrue(any("New backend layer violation" in p for p in problems))
            self.assertTrue(any("Stale backend layer violation" in p for p in problems))


if __name__ == "__main__":
    unittest.main()
