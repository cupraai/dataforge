"""MkDocs hooks that turn the repository's Markdown into the documentation site.

The Markdown stays written for GitHub's renderer; these hooks map it onto the site at build time.
The root README becomes the home page, docs/README.md the topic index, and CHANGELOG.md a page.
Links to other files outside docs/ point at the repository on GitHub. GitHub alerts become
admonitions, key combinations in code spans become keycaps, and the manual page contents and
breadcrumb that the site's navigation replaces are dropped. The theme reads the app's own colour
tokens, generated here from the frontend SCSS so the two cannot drift.
"""

from __future__ import annotations

import json
import posixpath
import re
from collections.abc import Callable
from functools import partial
from html import escape
from pathlib import Path

from mkdocs.config.defaults import MkDocsConfig
from mkdocs.structure.files import File, Files
from mkdocs.structure.pages import Page

ROOT = Path(__file__).resolve().parent.parent
REPO_URL = "https://github.com/cupraai/dataforge"
DOCS = "docs"
STYLES = ROOT / "frontend" / "src" / "styles"

# Repository path -> site path for the pages that are not published under their own name.
RENAMED = {
    "README.md": "index.md",
    "docs/README.md": "topics.md",
    "CHANGELOG.md": "changelog.md",
}
# Historical doc paths kept working for released entries in CHANGELOG.md.
HISTORICAL_LINKS: dict[tuple[str, str], tuple[str, str]] = {
    ("docs/configuration.md", "tested-models"): ("integrations/vision-models.md", "tested-models"),
    ("docs/fizgig.md", ""): ("integrations/fizgig.md", ""),
}
# Old top-level site routes -> (default target, anchor -> target) for client-side redirects.
LEGACY_REDIRECTS: dict[str, tuple[str, dict[str, str]]] = {
    "user-guide": (
        "../guides/gallery/",
        {
            "#captions": "../guides/captions/",
            "#folder-instructions": "../guides/captions/#folder-instructions",
            "#caption-rules": "../guides/captions/#caption-rules",
            "#caption-issues": "../guides/review/#caption-issues",
            "#duplicates": "../guides/review/#duplicates",
            "#edit-media": "../guides/media-editing/",
            "#generative-fill": "../guides/media-editing/#generative-fill",
            "#jobs": "../guides/automation/",
            "#scope": "../guides/automation/#scope",
            "#workflows": "../guides/automation/#workflows",
            "#supported-formats": "../reference/formats-and-files/#supported-formats",
            "#files-dataforge-creates": "../reference/formats-and-files/#files-dataforge-creates",
            "#keyboard-shortcuts": "../reference/shortcuts/",
        },
    ),
    "configuration": (
        "../reference/settings/",
        {
            "#connect-a-vision-model": "../integrations/vision-models/#connect-a-vision-model",
            "#tested-models": "../integrations/vision-models/#tested-models",
            "#vision-model-settings": "../integrations/vision-models/#vision-model-settings",
            "#media-input-budgets": "../integrations/vision-models/#media-input-budgets",
            "#sampling": "../integrations/vision-models/#sampling-and-thinking",
            "#how-settings-are-loaded": "../reference/environment/#how-settings-are-loaded",
            "#server-storage-and-logging": "../reference/environment/#server-storage-and-logging",
            "#data-sent-to-integrations": "../reference/environment/#data-sent-to-integrations",
            "#hardware-sensors-on-windows": "../reference/environment/#hardware-sensors-on-windows",
            "#troubleshooting": "../integrations/vision-models/#troubleshooting",
        },
    ),
    "comfyui": (
        "../integrations/comfyui/",
        {
            "#write-a-preset": "../integrations/comfyui-presets/#write-a-preset",
            "#generative-fill": "../integrations/comfyui-presets/#generative-fill-setup",
            "#showcases": "../integrations/comfyui/#lora-showcases",
            "#review-candidates": "../guides/review/#candidates",
        },
    ),
    "ai-toolkit": ("../integrations/ai-toolkit/", {}),
    "fizgig": ("../integrations/fizgig/", {}),
}
SOURCE_OF = {site: repo for repo, site in RENAMED.items()}
# Repository path -> site path for assets shared with the app.
SHARED_ASSETS = {"frontend/public/favicon.svg": "assets/favicon.svg"}
TOKENS_CSS = "assets/stylesheets/tokens.css"

# Inline Markdown links and images; the target stops at whitespace (a title) or ")".
LINK = re.compile(r"(\]\()([^)\s]+)")
# HTML images, which the README uses where Markdown cannot size or align one.
HTML_IMAGE = re.compile(r'(<img\b[^>]*?\bsrc=")([^"]+)')
EXTERNAL = re.compile(r"^(?:[a-z][a-z0-9+.-]*:|#|/)", re.IGNORECASE)
FENCE = re.compile(r"^\s*(```|~~~)")
CODE_SPAN = re.compile(r"(?<!`)`([^`\n]+)`(?!`)")
BREADCRUMB = re.compile(
    r"^\[Documentation\]\((?:\.\./)*README\.md\)(?: · \[[^\]]+\]\([^)]+\))*\n+",
    re.MULTILINE,
)
CONTENTS_LINE = re.compile(r"^ *- \[[^\]]+\]\(#[^)]+\)( · \[[^\]]+\]\(#[^)]+\))*$")
ALERT = re.compile(r"^> \[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\n((?:>.*\n?)*)", re.MULTILINE)
ADMONITIONS = {
    "NOTE": "note",
    "TIP": "tip",
    "IMPORTANT": 'info "Important"',
    "WARNING": "warning",
    "CAUTION": 'danger "Caution"',
}

MODIFIERS = {"Ctrl", "Alt", "Shift", "Cmd", "Option", "⌘", "⌥"}
NAMED_KEYS = {
    *("Escape", "Esc", "Enter", "Space", "Tab", "Home", "End", "Delete", "Backspace"),
    *("PageUp", "PageDown", "Insert", "Up", "Down", "Left", "Right", "←", "↑", "→", "↓"),
    *(f"F{n}" for n in range(1, 13)),
    *MODIFIERS,
}
# Mouse actions read as words beside the keycaps.
POINTER = {"click", "drag", "scroll", "wheel", "double-click"}
KEY_COLUMN_HEADERS = {"key", "keys", "shortcut", "shortcuts"}
TABLE_SEPARATOR = re.compile(r"^\s*\|?(?:\s*:?-+:?\s*\|)+\s*$")


def on_files(files: Files, config: MkDocsConfig) -> Files:
    docs_index = files.get_file_from_path("README.md")
    if docs_index is not None:
        files.remove(docs_index)
    for repo_path, site_path in {**RENAMED, **SHARED_ASSETS}.items():
        files.append(File.generated(config, site_path, abs_src_path=str(ROOT / repo_path)))
    files.append(File.generated(config, TOKENS_CSS, content=_tokens_css()))
    return files


def on_page_markdown(markdown: str, page: Page, config: MkDocsConfig, files: Files) -> str:
    site_path = page.file.src_uri
    repo_path = SOURCE_OF.get(site_path, f"{DOCS}/{site_path}")
    if repo_path.startswith(f"{DOCS}/"):
        markdown = _drop_page_contents(BREADCRUMB.sub("", markdown, count=1))

    def rewrite(match: re.Match[str]) -> str:
        target = match.group(2)
        if EXTERNAL.match(target):
            return match.group(0)
        path, hash_, anchor = target.partition("#")
        resolved = posixpath.normpath(posixpath.join(posixpath.dirname(repo_path), path))
        moved = HISTORICAL_LINKS.get((resolved, anchor))
        if moved is not None:
            site_target, moved_anchor = moved
            rel = posixpath.relpath(site_target, posixpath.dirname(site_path) or ".")
            return match.group(1) + rel + (f"#{moved_anchor}" if moved_anchor else "")
        return match.group(1) + _site_link(resolved, site_path, path.endswith("/")) + hash_ + anchor

    markdown = _outside_fences(markdown, lambda text: ALERT.sub(_admonition, text))
    markdown = _keycaps(markdown)
    return _outside_fences(markdown, lambda text: HTML_IMAGE.sub(rewrite, LINK.sub(rewrite, text)))


def on_post_build(config: MkDocsConfig) -> None:
    """Write lightweight HTML redirects for top-level pages moved into subdirectories."""
    site_dir = Path(config.site_dir)
    for old_slug, (default_target, anchor_map) in LEGACY_REDIRECTS.items():
        stub = site_dir / old_slug / "index.html"
        if stub.exists():
            continue
        stub.parent.mkdir(parents=True, exist_ok=True)
        stub.write_text(_redirect_html(default_target, anchor_map), encoding="utf-8")


def _redirect_html(default_target: str, anchor_map: dict[str, str]) -> str:
    safe_target = escape(default_target, quote=True)
    anchors_json = json.dumps(anchor_map)
    default_json = json.dumps(default_target)
    return (
        "<!doctype html>\n"
        '<html lang="en">\n'
        "<head>\n"
        '  <meta charset="utf-8">\n'
        "  <title>Redirecting...</title>\n"
        f'  <link rel="canonical" href="{safe_target}">\n'
        f'  <meta http-equiv="refresh" content="0; url={safe_target}">\n'
        "  <script>\n"
        f"    var anchors = {anchors_json};\n"
        f"    var fallback = {default_json};\n"
        "    var h = location.hash || '';\n"
        "    location.replace(anchors[h] || (fallback + h));\n"
        "  </script>\n"
        "</head>\n"
        "<body>\n"
        f'  <p>This page moved to <a href="{safe_target}">{safe_target}</a>.</p>\n'
        "</body>\n"
        "</html>\n"
    )


def _site_link(repo_target: str, from_site_path: str, is_dir: bool) -> str:
    """Link from a site page to a repository path: a site page or asset, else GitHub."""
    site_target = RENAMED.get(repo_target)
    if site_target is None and repo_target.startswith(f"{DOCS}/") and not is_dir:
        site_target = repo_target.removeprefix(f"{DOCS}/")
    if site_target is not None:
        return posixpath.relpath(site_target, posixpath.dirname(from_site_path) or ".")
    kind = "tree" if is_dir or (ROOT / repo_target).is_dir() else "blob"
    return f"{REPO_URL}/{kind}/main/{repo_target}" + ("/" if is_dir else "")


def _outside_fences(markdown: str, transform: Callable[[str], str]) -> str:
    """Apply `transform` to the text between fenced code blocks, leaving the blocks as written."""
    out: list[str] = []
    chunk: list[str] = []
    fence: str | None = None
    for line in markdown.splitlines(keepends=True):
        match = FENCE.match(line)
        if fence is None and match:
            out.append(transform("".join(chunk)))
            chunk = []
            fence = match.group(1)
            out.append(line)
        elif fence is not None:
            out.append(line)
            if match and match.group(1) == fence:
                fence = None
        else:
            chunk.append(line)
    out.append(transform("".join(chunk)))
    return "".join(out)


def _drop_page_contents(markdown: str) -> str:
    """Drop the first anchor-link list before the first section: the site shows its own."""
    lines = markdown.split("\n")
    for start, line in enumerate(lines):
        if line.startswith("## "):
            break
        if CONTENTS_LINE.match(line):
            end = start
            while end < len(lines) and CONTENTS_LINE.match(lines[end]):
                end += 1
            return "\n".join(lines[:start] + lines[end:])
    return markdown


def _admonition(match: re.Match[str]) -> str:
    body = re.sub(r"^> ?", "", match.group(2), flags=re.MULTILINE)
    indented = "".join(f"    {line}" if line.strip() else line for line in body.splitlines(True))
    return f"!!! {ADMONITIONS[match.group(1)]}\n\n{indented}\n"


def _keycaps(markdown: str) -> str:
    """Show code spans that name key combinations as keycaps.

    Every span counts on a shortcuts page, in a shortcuts section, or in a Key/Shortcut table
    column; elsewhere only spans with a modifier or a named key count.
    """
    out: list[str] = []
    shortcuts_page = False
    in_shortcuts = False
    in_fence: str | None = None
    in_table = False
    key_columns: set[int] = set()
    for line in markdown.splitlines(keepends=True):
        fence = FENCE.match(line)
        if in_fence is not None:
            if fence and fence.group(1) == in_fence:
                in_fence = None
        elif fence:
            in_fence = fence.group(1)
            in_table = False
            key_columns = set()
        else:
            heading = re.match(r"^(#{1,2}) (.*)", line)
            if heading:
                has_shortcut = "shortcut" in heading.group(2).lower()
                if heading.group(1) == "#":
                    shortcuts_page = has_shortcut
                in_shortcuts = shortcuts_page or has_shortcut
            stripped = line.strip()
            if stripped.startswith("|") and stripped.endswith("|"):
                if not in_table:
                    in_table = True
                    headers = [cell.strip().lower() for cell in stripped.strip("|").split("|")]
                    key_columns = {
                        idx for idx, header in enumerate(headers) if header in KEY_COLUMN_HEADERS
                    }
                elif not TABLE_SEPARATOR.match(stripped) and key_columns and not in_shortcuts:
                    line = _keycaps_table_row(line, key_columns)
                    out.append(line)
                    continue
            else:
                in_table = False
                key_columns = set()
            line = CODE_SPAN.sub(partial(_keycap_span, lone_keys=in_shortcuts), line)
        out.append(line)
    return "".join(out)


def _keycaps_table_row(line: str, key_columns: set[int]) -> str:
    ending = "\r\n" if line.endswith("\r\n") else ("\n" if line.endswith("\n") else "")
    body = line[: -len(ending)] if ending else line
    lead_len = len(body) - len(body.lstrip())
    prefix = body[:lead_len]
    cells = body.strip().strip("|").split("|")
    rewritten = [
        CODE_SPAN.sub(partial(_keycap_span, lone_keys=(idx in key_columns)), cell)
        for idx, cell in enumerate(cells)
    ]
    return f"{prefix}|{'|'.join(rewritten)}|{ending}"


def _keycap_span(match: re.Match[str], *, lone_keys: bool) -> str:
    return _keycap_html(match.group(1), lone_keys) or match.group(0)


def _keycap_html(text: str, lone_keys: bool) -> str | None:
    if text.strip() != text or " " in text or "\\" in text:
        return None
    # A trailing "+" is the plus key itself, as in Ctrl++.
    parts = [*text[:-2].split("+"), "+"] if text.endswith("++") else text.split("+")
    if len(parts) > 1 and not all(part in MODIFIERS for part in parts[:-1]):
        return None
    key = parts[-1]
    if key not in NAMED_KEYS and key not in POINTER and len(key) != 1:
        return None
    if len(parts) == 1 and key not in NAMED_KEYS and not lone_keys:
        return None
    caps = [f"<kbd>{escape(part)}</kbd>" for part in parts[:-1]]
    caps.append(key if key in POINTER else f"<kbd>{escape(key)}</kbd>")
    # One unit, so a combination never wraps between its keys.
    return f'<span class="keys">{"+".join(caps)}</span>'


def _tokens_css() -> str:
    """The app's dark tokens as the default, with the light overrides on Material's light scheme."""
    sass = dict(
        re.findall(
            r"^\$([\w-]+):\s*([^;]+);",
            (STYLES / "abstracts/_variables.scss").read_text("utf-8"),
            re.MULTILINE,
        )
    )
    dark = _block(STYLES / "tokens/_root.scss", "@mixin dark-theme {")
    light = _block(STYLES / "tokens/_light.scss", ':root[data-theme="light"] {')
    return (
        "/* Generated by scripts/mkdocs_hooks.py from the frontend tokens. */\n"
        f":root {{\n{_declarations(dark, sass)}}}\n"
        f'[data-md-color-scheme="default"] {{\n{_declarations(light, sass)}}}\n'
    )


def _block(path: Path, opener: str) -> str:
    text = path.read_text("utf-8")
    start = text.index(opener) + len(opener)
    return re.sub(r"//[^\n]*", "", text[start : text.index("\n}", start)])


def _declarations(block: str, sass: dict[str, str]) -> str:
    lines = []
    for name, value in re.findall(r"(--[\w-]+):\s*([^;]+);", block):
        value = re.sub(r"#\{\$([\w-]+)\}", lambda m: sass.get(m.group(1), m.group(0)), value)
        # Skip what plain CSS cannot hold: unresolved Sass and nested rules.
        if "#{" in value or "$" in value or "{" in value:
            continue
        value = re.sub(r"var\(--", "var(--df-", " ".join(value.split()))
        lines.append(f"  --df-{name[2:]}: {value};\n")
    return "".join(lines)
