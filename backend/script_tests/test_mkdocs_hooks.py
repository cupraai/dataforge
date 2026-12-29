"""Keep the MkDocs hooks, theme tokens, navigation, alerts, and links in sync."""

from __future__ import annotations

import importlib.util
import posixpath
import re
import sys
import tempfile
import types
import unicodedata
import unittest
from pathlib import Path
from types import ModuleType

ROOT = Path(__file__).resolve().parents[2]
DOCS = ROOT / "docs"
HOOKS_PATH = ROOT / "scripts" / "mkdocs_hooks.py"

LINK = re.compile(r"\]\(([^)\s]+)")
HTML_IMG = re.compile(r'<img\b[^>]*?\bsrc="([^"]+)"')
EXTERNAL = re.compile(r"^(?:[a-z][a-z0-9+.-]*:|/)", re.IGNORECASE)
FENCE = re.compile(r"^\s*(```|~~~)")
ALERT_LINE = re.compile(r"^(\s*)> \[!([A-Z]+)\]")
CONSECUTIVE_ALERTS = re.compile(
    r"(^> \[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:\n>.*)*)"
    r"\n+(> \[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\])",
    re.MULTILINE,
)


def _load_hooks() -> ModuleType:
    """Import scripts/mkdocs_hooks.py without requiring mkdocs in the backend venv."""
    stubbed: list[str] = []
    for name in (
        "mkdocs",
        "mkdocs.config",
        "mkdocs.config.defaults",
        "mkdocs.structure",
        "mkdocs.structure.files",
        "mkdocs.structure.pages",
    ):
        if name not in sys.modules:
            sys.modules[name] = types.ModuleType(name)
            stubbed.append(name)
    if "mkdocs.config.defaults" in stubbed:
        sys.modules["mkdocs.config.defaults"].MkDocsConfig = object  # type: ignore[attr-defined]
    if "mkdocs.structure.files" in stubbed:
        sys.modules["mkdocs.structure.files"].File = object  # type: ignore[attr-defined]
        sys.modules["mkdocs.structure.files"].Files = object  # type: ignore[attr-defined]
    if "mkdocs.structure.pages" in stubbed:
        sys.modules["mkdocs.structure.pages"].Page = object  # type: ignore[attr-defined]

    spec = importlib.util.spec_from_file_location("dataforge_mkdocs_hooks", HOOKS_PATH)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Cannot load {HOOKS_PATH}")
    module = importlib.util.module_from_spec(spec)
    try:
        spec.loader.exec_module(module)
    finally:
        for name in stubbed:
            sys.modules.pop(name, None)
    return module


def _slugify(text: str) -> str:
    cleaned = re.sub(r"<[^>]+>", "", text)
    cleaned = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", cleaned)
    cleaned = cleaned.replace("`", "").replace("*", "").replace("_", "")
    cleaned = unicodedata.normalize("NFKD", cleaned).encode("ascii", "ignore").decode("ascii")
    cleaned = re.sub(r"[^\w\s-]", "", cleaned).strip().lower()
    return re.sub(r"[-\s]+", "-", cleaned)


def _collect_anchors(path: Path) -> set[str]:
    anchors: set[str] = set()
    counts: dict[str, int] = {}
    in_fence: str | None = None
    for line in path.read_text(encoding="utf-8").splitlines():
        fence = FENCE.match(line)
        if fence:
            if in_fence is None:
                in_fence = fence.group(1)
            elif fence.group(1) == in_fence:
                in_fence = None
            continue
        if in_fence:
            continue
        anchors.update(re.findall(r'<a\s+id="([^"]+)"', line))
        heading = re.match(r"^#{1,6}\s+(.*)$", line)
        if heading:
            base = _slugify(heading.group(1))
            if base in counts:
                counts[base] += 1
                anchors.add(f"{base}-{counts[base]}")
            else:
                counts[base] = 0
                anchors.add(base)
    return anchors


def _lines_outside_fences(text: str) -> list[tuple[int, str]]:
    out: list[tuple[int, str]] = []
    in_fence: str | None = None
    for idx, line in enumerate(text.splitlines(), 1):
        fence = FENCE.match(line)
        if fence:
            if in_fence is None:
                in_fence = fence.group(1)
            elif fence.group(1) == in_fence:
                in_fence = None
            continue
        if not in_fence:
            out.append((idx, line))
    return out


class MkDocsHooksTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.hooks = _load_hooks()

    def test_stylesheet_tokens_exist_in_generated_tokens_css(self) -> None:
        tokens_css = self.hooks._tokens_css()
        defined = set(re.findall(r"(--df-[\w-]+)\s*:", tokens_css))
        stylesheet = (DOCS / "assets" / "stylesheets" / "dataforge.css").read_text(encoding="utf-8")
        used = set(re.findall(r"--df-[\w-]+", stylesheet))
        self.assertEqual(sorted(used - defined), [])

    def test_mkdocs_nav_covers_every_doc_page_with_no_missing_targets(self) -> None:
        mkdocs_text = (ROOT / "mkdocs.yml").read_text(encoding="utf-8")
        nav_block = mkdocs_text[mkdocs_text.index("nav:") : mkdocs_text.index("\ntheme:")]
        nav_pages = re.findall(r":\s+([\w./-]+\.md)\s*$", nav_block, re.MULTILINE)
        self.assertTrue(nav_pages)

        listed_repo_files: set[str] = set()
        for site_path in nav_pages:
            repo_path = self.hooks.SOURCE_OF.get(site_path, f"docs/{site_path}")
            listed_repo_files.add(repo_path)
            self.assertTrue((ROOT / repo_path).is_file(), f"Missing nav target: {repo_path}")

        actual_doc_files = {p.relative_to(ROOT).as_posix() for p in DOCS.rglob("*.md")}
        self.assertEqual(sorted(actual_doc_files - listed_repo_files), [])

    def test_all_links_anchors_breadcrumbs_and_alerts_validate(self) -> None:
        all_md = [ROOT / "README.md", ROOT / "CHANGELOG.md", *sorted(DOCS.rglob("*.md"))]
        anchors = {p.relative_to(ROOT).as_posix(): _collect_anchors(p) for p in all_md}
        site_to_repo = {
            **self.hooks.SOURCE_OF,
            **{
                p.relative_to(DOCS).as_posix(): p.relative_to(ROOT).as_posix()
                for p in DOCS.rglob("*.md")
                if p.name != "README.md"
            },
        }

        for md in all_md:
            repo_path = md.relative_to(ROOT).as_posix()
            site_path = self.hooks.RENAMED.get(
                repo_path,
                md.relative_to(DOCS).as_posix() if md.is_relative_to(DOCS) else repo_path,
            )
            text = md.read_text(encoding="utf-8")
            self.assertIsNone(
                CONSECUTIVE_ALERTS.search(text),
                f"Consecutive alert boxes in {repo_path}",
            )

            # Check raw alert blocks are unindented and valid.
            for idx, line in _lines_outside_fences(text):
                match = ALERT_LINE.match(line)
                if match:
                    self.assertEqual(match.group(1), "", f"Indented alert in {repo_path}:{idx}")
                    self.assertIn(match.group(2), self.hooks.ADMONITIONS)

            # Simulate MkDocs hook transformation and verify every resulting site link and anchor.
            fake_page = types.SimpleNamespace(file=types.SimpleNamespace(src_uri=site_path))
            transformed = self.hooks.on_page_markdown(text, fake_page, None, None)
            if repo_path.startswith("docs/"):
                self.assertNotIn("[Documentation](", transformed, f"Breadcrumb left in {repo_path}")
                before_h2 = transformed.split("\n## ", 1)[0]
                for line in before_h2.splitlines():
                    self.assertIsNone(
                        self.hooks.CONTENTS_LINE.match(line),
                        f"Page contents not stripped in {repo_path}: {line}",
                    )

            for idx, line in _lines_outside_fences(transformed):
                for target in LINK.findall(line) + HTML_IMG.findall(line):
                    if EXTERNAL.match(target):
                        continue
                    path_part, _, anchor = target.partition("#")
                    target_site = (
                        site_path
                        if not path_part
                        else posixpath.normpath(
                            posixpath.join(posixpath.dirname(site_path), path_part)
                        )
                    )
                    if target_site in site_to_repo:
                        target_repo = site_to_repo[target_site]
                        if anchor:
                            self.assertIn(
                                anchor,
                                anchors[target_repo],
                                f"Broken anchor {target} from {site_path}:{idx}",
                            )
                    else:
                        exists = (DOCS / target_site).exists() or (
                            target_site in self.hooks.SHARED_ASSETS.values()
                        )
                        self.assertTrue(
                            exists,
                            f"Broken site asset/link {target} -> {target_site} from {site_path}:{idx}",
                        )

    def test_keycaps_cover_shortcuts_page_and_key_columns_without_misfiring(self) -> None:
        shortcuts_md = (DOCS / "reference" / "shortcuts.md").read_text(encoding="utf-8")
        rendered_shortcuts = self.hooks._keycaps(shortcuts_md)
        for expected in (
            "<kbd>U</kbd>",
            "<kbd>V</kbd>",
            "<kbd>@</kbd>",
            "<kbd>Ctrl</kbd>+<kbd>P</kbd>",
        ):
            self.assertIn(expected, rendered_shortcuts)
        self.assertNotIn("<kbd>1</kbd> frame", rendered_shortcuts)

        sample = (
            "## Mode table\n\n"
            "| Mode | Shortcut | Behavior |\n"
            "| --- | --- | --- |\n"
            "| Ripple | `T` (or `Shift`+drag) | Keeps `a` in prose as code |\n"
        )
        rendered = self.hooks._keycaps(sample)
        self.assertIn("<kbd>T</kbd>", rendered)
        self.assertIn("<kbd>Shift</kbd>", rendered)
        self.assertIn("Keeps `a` in prose as code", rendered)

    def test_legacy_redirects_are_generated_without_overwriting_real_pages(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            site_dir = Path(tmp)
            existing = site_dir / "fizgig" / "index.html"
            existing.parent.mkdir(parents=True)
            existing.write_text("keep", encoding="utf-8")

            self.hooks.on_post_build(types.SimpleNamespace(site_dir=str(site_dir)))

            self.assertEqual(existing.read_text(encoding="utf-8"), "keep")
            cfg_stub = (site_dir / "configuration" / "index.html").read_text(encoding="utf-8")
            self.assertIn("../reference/settings/", cfg_stub)
            self.assertIn("../integrations/vision-models/#tested-models", cfg_stub)
            ug_stub = (site_dir / "user-guide" / "index.html").read_text(encoding="utf-8")
            self.assertIn("../guides/gallery/", ug_stub)


if __name__ == "__main__":
    unittest.main()
