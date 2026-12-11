"""MkDocs hooks that turn the repository's Markdown into the documentation site.

The Markdown stays written for GitHub's renderer; these hooks map it onto the site at build time.
The root README becomes the home page, docs/README.md the topic index, and CHANGELOG.md a page.
Links to other files outside docs/ point at the repository on GitHub.
"""

from __future__ import annotations

import posixpath
import re
from pathlib import Path

from mkdocs.config.defaults import MkDocsConfig
from mkdocs.structure.files import File, Files
from mkdocs.structure.pages import Page

ROOT = Path(__file__).resolve().parent.parent
REPO_URL = "https://github.com/cupraai/dataforge"
DOCS = "docs"

# Repository path -> site path for the pages that are not published under their own name.
RENAMED = {
    "README.md": "index.md",
    "docs/README.md": "topics.md",
    "CHANGELOG.md": "changelog.md",
}
SOURCE_OF = {site: repo for repo, site in RENAMED.items()}

# Inline Markdown links and images; the target stops at whitespace (a title) or ")".
LINK = re.compile(r"(\]\()([^)\s]+)")
EXTERNAL = re.compile(r"^(?:[a-z][a-z0-9+.-]*:|#|/)", re.IGNORECASE)


def on_files(files: Files, config: MkDocsConfig) -> Files:
    docs_index = files.get_file_from_path("README.md")
    if docs_index is not None:
        files.remove(docs_index)
    for repo_path, site_path in RENAMED.items():
        files.append(File.generated(config, site_path, abs_src_path=str(ROOT / repo_path)))
    return files


def on_page_markdown(markdown: str, page: Page, config: MkDocsConfig, files: Files) -> str:
    site_path = page.file.src_uri
    repo_path = SOURCE_OF.get(site_path, f"{DOCS}/{site_path}")

    def rewrite(match: re.Match[str]) -> str:
        target = match.group(2)
        if EXTERNAL.match(target):
            return match.group(0)
        path, hash_, anchor = target.partition("#")
        resolved = posixpath.normpath(posixpath.join(posixpath.dirname(repo_path), path))
        return match.group(1) + _site_link(resolved, site_path, path.endswith("/")) + hash_ + anchor

    return LINK.sub(rewrite, markdown)


def _site_link(repo_target: str, from_site_path: str, is_dir: bool) -> str:
    """Link from a site page to a repository path: a site page or asset, else GitHub."""
    site_target = RENAMED.get(repo_target)
    if site_target is None and repo_target.startswith(f"{DOCS}/") and not is_dir:
        site_target = repo_target.removeprefix(f"{DOCS}/")
    if site_target is not None:
        return posixpath.relpath(site_target, posixpath.dirname(from_site_path) or ".")
    kind = "tree" if is_dir or (ROOT / repo_target).is_dir() else "blob"
    return f"{REPO_URL}/{kind}/main/{repo_target}" + ("/" if is_dir else "")
