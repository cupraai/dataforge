"""MkDocs hooks that turn the repository's Markdown into the documentation site.

The Markdown stays written for GitHub's renderer; these hooks map it onto the site at build time.
The root README becomes the home page, docs/README.md the topic index, and CHANGELOG.md a page.
Links to other files outside docs/ point at the repository on GitHub. GitHub alerts become
admonitions, key combinations in code spans become keycaps, and the manual page contents and
breadcrumb that the site's navigation replaces are dropped. The theme reads the app's own colour
tokens, generated here from the frontend SCSS so the two cannot drift.
"""

from __future__ import annotations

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
BREADCRUMB = re.compile(r"^\[Documentation\]\(README\.md\)\n+", re.MULTILINE)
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
        return match.group(1) + _site_link(resolved, site_path, path.endswith("/")) + hash_ + anchor

    markdown = _outside_fences(markdown, lambda text: ALERT.sub(_admonition, text))
    markdown = _keycaps(markdown)
    return _outside_fences(markdown, lambda text: HTML_IMAGE.sub(rewrite, LINK.sub(rewrite, text)))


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

    Every span counts in a shortcuts section; elsewhere only spans with a modifier or a named key,
    so a lone `?` or `/` in prose stays code.
    """
    out: list[str] = []
    in_shortcuts = False
    in_fence: str | None = None
    for line in markdown.splitlines(keepends=True):
        fence = FENCE.match(line)
        if in_fence is not None:
            if fence and fence.group(1) == in_fence:
                in_fence = None
        elif fence:
            in_fence = fence.group(1)
        else:
            heading = re.match(r"^(#{1,2}) (.*)", line)
            if heading:
                in_shortcuts = "shortcut" in heading.group(2).lower()
            line = CODE_SPAN.sub(partial(_keycap_span, lone_keys=in_shortcuts), line)
        out.append(line)
    return "".join(out)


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
