"""Caption sidecars: one reader, and one writer that only replaces the revision it read."""

import hashlib
import json
import os
import re
from collections.abc import Callable, Generator, Iterable
from contextlib import contextmanager
from contextvars import ContextVar
from pathlib import Path
from typing import Literal, NamedTuple

from dataforge.assets.changes import FileChange, current_changes
from dataforge.assets.constants import (
    CAPTION_BACKUP_DIR_NAME,
    CAPTION_SIDECAR_EXTENSIONS,
    ISSUE_SIDECAR_SUFFIX,
    NON_CAPTION_JSON_SUFFIXES,
)
from dataforge.assets.stat_cache import cached_by_stat
from dataforge.modules.captions.constants import (
    CAPTION_CLAIM_WAIT_SECONDS,
    ISSUE_FIX_SENTINELS,
    MAX_ISSUE_FIXES,
    MAX_RULE_FINDINGS,
)
from dataforge.modules.captions.wire import (
    CaptionReadError,
    CaptionSidecarExtension,
    CaptionStatus,
)
from dataforge.platform.errors import ConflictError


class CaptionConflictError(ConflictError):
    """The caption is no longer the revision the writer read; nothing was written."""

    code = "caption_conflict"


class CaptionRead(NamedTuple):
    status: CaptionStatus
    #: Stripped, and only for ``"text"``.
    text: str | None
    #: ``None`` when there is no file or it could not be opened.
    revision: str | None
    read_error: CaptionReadError | None


NO_CAPTION_FILE = CaptionRead("none", None, None, None)
_INACCESSIBLE = CaptionRead("unreadable", None, None, "access")
MAX_CAPTION_FILE_BYTES = 10 * 1024 * 1024
MAX_ISSUE_FILE_BYTES = 2 * 1024 * 1024


def caption_revision(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()[:16]


def _caption_from_bytes(raw: bytes) -> CaptionRead:
    revision = caption_revision(raw)
    try:
        # Universal newlines, so a search spanning lines matches CRLF files.
        text = raw.decode("utf-8-sig").replace("\r\n", "\n").replace("\r", "\n").strip()
    except UnicodeDecodeError:
        return CaptionRead("unreadable", None, revision, "encoding")
    if not text:
        return CaptionRead("empty", None, revision, None)
    return CaptionRead("text", text, revision, None)


def read_caption_file(path: Path) -> CaptionRead:
    try:
        if path.stat().st_size > MAX_CAPTION_FILE_BYTES:
            return _INACCESSIBLE
        raw = path.read_bytes()
    except FileNotFoundError:
        return NO_CAPTION_FILE
    except OSError:
        return _INACCESSIBLE
    return _caption_from_bytes(raw)


def caption_path_for(
    media_path: Path, *, new_extension: CaptionSidecarExtension = CAPTION_SIDECAR_EXTENSIONS[0]
) -> Path:
    """The existing caption file, else where a new one is created."""
    folder = media_path.parent
    name = resolve_caption_file_name(
        media_path.stem, lambda candidate: (folder / candidate).is_file()
    )
    if name is not None:
        return folder / name
    candidate = f"{media_path.stem}{new_extension}"
    if not is_caption_sidecar_name(candidate):
        candidate = f"{media_path.stem}{CAPTION_SIDECAR_EXTENSIONS[0]}"
    return folder / candidate


def caption_claim_paths(media_path: Path, extra: Path | None = None) -> list[Path]:
    paths = [media_path.parent / f"{media_path.stem}{ext}" for ext in CAPTION_SIDECAR_EXTENSIONS]
    if extra is not None and extra not in paths:
        paths.append(extra)
    return paths


def caption_extension(caption_path: Path) -> CaptionSidecarExtension:
    return ".json" if caption_path.suffix.lower() == ".json" else ".txt"


def read_caption(media_path: Path) -> CaptionRead:
    return read_caption_file(caption_path_for(media_path))


def caption_from_sidecar(sidecar_path: str | Path, mtime_ns: int, size: int) -> CaptionRead:
    """A file that cannot be opened is not cached."""
    if size > MAX_CAPTION_FILE_BYTES:
        return _INACCESSIBLE

    def _load() -> CaptionRead:
        target = sidecar_path if isinstance(sidecar_path, Path) else Path(sidecar_path)
        return _caption_from_bytes(target.read_bytes())

    return cached_by_stat(
        "caption",
        sidecar_path,
        mtime_ns,
        size,
        _load,
        lambda: _INACCESSIBLE,
    )


_IS_WINDOWS = os.name == "nt"

_SIDECAR_PRIORITY: dict[str, int] = {
    ext: index for index, ext in enumerate(CAPTION_SIDECAR_EXTENSIONS)
}


def stem_key_for_name(name: str) -> str:
    """Case-normalized stem of a filename without ``Path.stem`` overhead."""
    dot = name.rfind(".")
    stem = name[:dot] if dot > 0 else name
    return stem.lower() if _IS_WINDOWS else stem


def _scan_caption_entries(
    folder: Path,
    stems: Iterable[str] | None = None,
    *,
    normalized: bool = False,
) -> dict[str, os.DirEntry[str]]:
    """Highest-precedence caption sidecar entry per ``normcase(stem)`` in one scandir."""
    if stems is None:
        wanted: set[str] | frozenset[str] | None = None
    elif normalized and isinstance(stems, (set, frozenset)):
        wanted = stems
    elif _IS_WINDOWS:
        wanted = {stem.lower() for stem in stems}
    else:
        wanted = set(stems)
    if wanted is not None and not wanted:
        return {}

    chosen: dict[str, tuple[int, os.DirEntry[str]]] = {}
    priority_get = _SIDECAR_PRIORITY.get
    is_windows = _IS_WINDOWS
    try:
        with os.scandir(folder) as entries:
            for entry in entries:
                name = entry.name
                dot = name.rfind(".")
                if dot <= 0:
                    continue
                priority = priority_get(name[dot:].lower())
                if priority is None:
                    continue
                if priority != 0 and name.lower().endswith(NON_CAPTION_JSON_SUFFIXES):
                    continue
                stem = name[:dot]
                stem_key = stem.lower() if is_windows else stem
                if wanted is not None and stem_key not in wanted:
                    continue
                existing = chosen.get(stem_key)
                if existing is not None and existing[0] <= priority:
                    continue
                try:
                    if not entry.is_file():
                        continue
                except OSError:
                    continue
                chosen[stem_key] = (priority, entry)
    except OSError:
        return {}

    return {stem_key: entry for stem_key, (_priority, entry) in chosen.items()}


def caption_sidecar_stems(
    folder: Path,
    stems: Iterable[str] | None = None,
    *,
    normalized: bool = False,
) -> set[str]:
    """``normcase(stem)`` keys that have any caption sidecar in ``folder``."""
    return set(_scan_caption_entries(folder, stems, normalized=normalized))


def read_folder_captions(
    folder: Path,
    stems: Iterable[str] | None = None,
    *,
    normalized: bool = False,
) -> dict[str, CaptionRead]:
    """Read caption sidecars in ``folder`` in one scandir, keyed by ``normcase(stem)``."""
    reads: dict[str, CaptionRead] = {}
    for stem_key, entry in _scan_caption_entries(folder, stems, normalized=normalized).items():
        try:
            stat = entry.stat()
        except OSError:
            reads[stem_key] = _INACCESSIBLE
            continue
        reads[stem_key] = caption_from_sidecar(entry.path, stat.st_mtime_ns, stat.st_size)
    return reads


def is_blank_caption_file(path: Path) -> bool:
    """An unreadable file is not blank."""
    return read_caption_file(path).status == "empty"


def is_caption_sidecar_name(name: str) -> bool:
    """``Path.suffix`` reads ``photo.png.issue.json`` as ``.json``, but it is no caption."""
    lowered = name.lower()
    return lowered.endswith(CAPTION_SIDECAR_EXTENSIONS) and not lowered.endswith(
        NON_CAPTION_JSON_SUFFIXES
    )


def resolve_caption_file_name(
    stem: str, exists: Callable[[str], bool], *, prefer: str | None = None
) -> str | None:
    """The first existing caption in precedence order, or ``prefer``'s extension first."""
    extensions = sorted(CAPTION_SIDECAR_EXTENSIONS, key=lambda extension: extension != prefer)
    for extension in extensions:
        name = f"{stem}{extension}"
        if is_caption_sidecar_name(name) and exists(name):
            return name

    return None


def backup_caption_path(media_path: Path) -> Path | None:
    backup_dir = media_path.parent / CAPTION_BACKUP_DIR_NAME
    name = resolve_caption_file_name(
        media_path.stem,
        lambda candidate: (backup_dir / candidate).is_file(),
        prefer=caption_path_for(media_path).suffix,
    )
    return None if name is None else backup_dir / name


def load_backup_caption(media_path: Path) -> str | None:
    """``None`` when the backup has none."""
    path = backup_caption_path(media_path)
    if path is None:
        return None

    backup = read_caption_file(path)
    if backup.status == "unreadable":
        return None
    return backup.text or ""


class CaptionTarget(NamedTuple):
    caption: Path
    #: Every given media file that reads this caption, in order.
    media: tuple[Path, ...]

    @property
    def primary(self) -> Path:
        """The file a job reports and reads pixels from."""
        return self.media[0]

    @property
    def shared_with(self) -> list[str]:
        return [path.name for path in self.media[1:]]


def caption_targets(media_files: Iterable[Path]) -> list[CaptionTarget]:
    """One per caption file, so a shared caption changes once."""
    grouped: dict[str, tuple[Path, list[Path]]] = {}
    for media in media_files:
        caption = caption_path_for(media)
        grouped.setdefault(os.path.normcase(caption), (caption, []))[1].append(media)
    return [CaptionTarget(caption, tuple(media)) for caption, media in grouped.values()]


NO_CAPTION_STATUS = "no_caption"
CAPTION_READ_ERROR = "read_error"
#: The caption or its file changed after it was read.
CAPTION_CHANGED_STATUS = "caption_changed"


class ReferenceCaption(NamedTuple):
    """The revision to write back against."""

    text: str | None
    #: ``"ok"``, :data:`NO_CAPTION_STATUS` or :data:`CAPTION_READ_ERROR`.
    status: str
    revision: str | None


def reference_from_read(read: CaptionRead) -> ReferenceCaption:
    if read.status == "unreadable":
        return ReferenceCaption(None, CAPTION_READ_ERROR, read.revision)
    if read.status == "text":
        return ReferenceCaption(read.text, "ok", read.revision)
    return ReferenceCaption(None, NO_CAPTION_STATUS, read.revision)


def load_reference_caption(media_path: Path) -> ReferenceCaption:
    return reference_from_read(read_caption(media_path))


def build_caption_response(media_path: Path) -> dict[str, object]:
    caption_path = caption_path_for(media_path)
    read = read_caption_file(caption_path)
    issue = load_issue_summary(media_path)
    exists = read.status != "none"

    return {
        "description": read.text,
        "has_description": read.text is not None,
        "has_caption_file": exists,
        "caption_status": read.status,
        "caption_revision": read.revision,
        "caption_read_error": read.read_error,
        "caption_extension": caption_extension(caption_path) if exists else None,
        "caption_file": str(caption_path) if exists else "",
        "issue_fixes": issue.fixes,
        "rule_findings": issue.rules,
        "has_issue_file": issue.has_file,
        "issue_fixes_revision": issue.fixes_revision,
        "rule_findings_revision": issue.rules_revision,
    }


def encode_caption_bytes(text: str, *, trailing_newline: bool = True) -> bytes:
    """Encoded as a text-mode write would, so its revision is known before the write."""
    normalized = text.replace("\r\n", "\n").replace("\r", "\n").strip()
    content = normalized + ("\n" if normalized and trailing_newline else "")
    return content.replace("\n", os.linesep).encode("utf-8")


class CaptionUndo(NamedTuple):
    """What a job's write replaced, and the revision that write leaves."""

    media_path: Path
    caption_path: Path
    #: ``None``: undoing deletes the file.
    previous: bytes | None
    revision: str | None


#: Takes each undoable write's record before the write lands, so a crash cannot outrun it.
type CaptionJournal = Callable[[CaptionUndo], None]

_journal: ContextVar[CaptionJournal | None] = ContextVar("caption_journal", default=None)
_active_undo_change: ContextVar[FileChange | None] = ContextVar("caption_undo_change", default=None)


@contextmanager
def journal_caption_writes(journal: CaptionJournal) -> Generator[None]:
    """Undoable writes made inside, on this thread, are recorded through ``journal`` first."""
    token = _journal.set(journal)
    try:
        yield
    finally:
        _journal.reset(token)


@contextmanager
def batch_caption_undo_change(change: FileChange) -> Generator[None]:
    """Share one :class:`FileChange` across a multi-file caption undo batch on this thread."""
    token = _active_undo_change.set(change)
    try:
        yield
    finally:
        _active_undo_change.reset(token)


def _validate_caption_replace(
    media_path: Path,
    caption_path: Path,
    *,
    base_revision: str | None,
) -> bytes | None:
    """Verify ``media_path`` exists and ``caption_path`` still matches ``base_revision``."""
    if not media_path.is_file():
        raise CaptionConflictError(f"{media_path.name} was moved or deleted")
    try:
        if caption_path.stat().st_size > MAX_CAPTION_FILE_BYTES:
            raise PermissionError(
                f"{caption_path.name} is too large to read, so it was not replaced"
            )
        previous: bytes | None = caption_path.read_bytes()
    except FileNotFoundError:
        previous = None
    except OSError as exc:
        raise PermissionError(
            f"{caption_path.name} could not be read, so it was not replaced"
        ) from exc
    if (None if previous is None else caption_revision(previous)) != base_revision:
        raise CaptionConflictError(f"The caption of {media_path.name} changed since it was loaded")
    return previous


def _replace_caption(
    media_path: Path,
    caption_path: Path,
    data: bytes,
    *,
    base_revision: str | None,
    journal: CaptionJournal | None,
    change: FileChange,
    before_write: Callable[[Path], None] | None = None,
) -> CaptionUndo:
    """The caller holds the caption's claim and active :class:`FileChange`."""
    previous = _validate_caption_replace(media_path, caption_path, base_revision=base_revision)

    if before_write is not None and previous is not None:
        before_write(caption_path)

    undo = CaptionUndo(media_path, caption_path, previous, caption_revision(data))
    if journal is not None:
        journal(undo)
    change.write(caption_path, data, commit_point=True)
    return undo


def save_caption(
    media_path: Path,
    text: str,
    *,
    base_revision: str | None,
    resolve_issue: bool = False,
    trailing_newline: bool = True,
    new_extension: CaptionSidecarExtension = CAPTION_SIDECAR_EXTENSIONS[0],
) -> dict[str, object]:
    """Raises :class:`CaptionConflictError` if the caption changed since ``base_revision``."""
    issue_path = issue_file_path(media_path) if resolve_issue else None
    claim_paths = caption_claim_paths(media_path, issue_path)
    with current_changes().begin(
        claim_paths, "caption", wait_s=CAPTION_CLAIM_WAIT_SECONDS, direction="replace"
    ) as change:
        caption_path = caption_path_for(media_path, new_extension=new_extension)
        data = encode_caption_bytes(text, trailing_newline=trailing_newline)
        _validate_caption_replace(media_path, caption_path, base_revision=base_revision)
        remove_issue = issue_path is not None and issue_path.is_file()
        if remove_issue and issue_path is not None:
            change.plan_write(caption_path, data, commit_point=True)
            change.plan_remove(issue_path)
        change.write(caption_path, data, commit_point=True)
        if remove_issue and issue_path is not None:
            change.remove(issue_path)
        return build_caption_response(media_path)


def save_caption_undoably(
    media_path: Path,
    text: str,
    *,
    base_revision: str | None,
    trailing_newline: bool = True,
    new_extension: CaptionSidecarExtension = CAPTION_SIDECAR_EXTENSIONS[0],
    before_write: Callable[[Path], None] | None = None,
) -> CaptionUndo:
    """:func:`save_caption` for jobs; inside :func:`journal_caption_writes` it is journaled."""
    with current_changes().begin(
        caption_claim_paths(media_path),
        "caption",
        wait_s=CAPTION_CLAIM_WAIT_SECONDS,
        direction="replace",
    ) as change:
        caption_path = caption_path_for(media_path, new_extension=new_extension)
        return _replace_caption(
            media_path,
            caption_path,
            encode_caption_bytes(text, trailing_newline=trailing_newline),
            base_revision=base_revision,
            journal=_journal.get(),
            change=change,
            before_write=before_write,
        )


def put_back_caption_bytes(
    media_path: Path,
    caption_path: Path,
    data: bytes,
    *,
    remove_shadowing: bool = False,
) -> CaptionUndo:
    """Write ``data`` over whatever ``caption_path`` holds, undoably, as a restore does."""
    with current_changes().begin(
        caption_claim_paths(media_path, caption_path),
        "caption",
        wait_s=CAPTION_CLAIM_WAIT_SECONDS,
        direction="replace",
    ) as change:
        current = read_caption_file(caption_path)
        journal = _journal.get()
        previous = _validate_caption_replace(
            media_path, caption_path, base_revision=current.revision
        )
        shadowing: Path | None = None
        shadowing_bytes: bytes | None = None
        if remove_shadowing and caption_path.suffix.lower() != CAPTION_SIDECAR_EXTENSIONS[0]:
            candidate = media_path.parent / f"{media_path.stem}{CAPTION_SIDECAR_EXTENSIONS[0]}"
            if candidate != caption_path and candidate.is_file():
                shadowing = candidate
                try:
                    shadowing_bytes = candidate.read_bytes()
                except OSError:
                    shadowing_bytes = None

        undo = CaptionUndo(media_path, caption_path, previous, caption_revision(data))
        if journal is not None:
            journal(undo)
            if shadowing is not None and shadowing_bytes is not None:
                journal(CaptionUndo(media_path, shadowing, shadowing_bytes, None))

        if shadowing is not None:
            change.plan_write(caption_path, data, commit_point=True)
            change.plan_remove(shadowing)
        change.write(caption_path, data, commit_point=True)
        if shadowing is not None:
            change.remove(shadowing)
        return undo


def _apply_caption_restore(undo: CaptionUndo, change: FileChange) -> bool:
    caption_path = undo.caption_path
    current = read_caption_file(caption_path)
    if current.read_error == "access":
        raise PermissionError(f"{caption_path.name} could not be read, so it was not restored")
    if current.revision == (None if undo.previous is None else caption_revision(undo.previous)):
        return True
    if current.revision != undo.revision:
        return False
    if undo.previous is None:
        change.remove(caption_path, commit_point=True)
    else:
        change.write(caption_path, undo.previous, commit_point=True)
    return True


def restore_caption(undo: CaptionUndo) -> bool:
    """Put back what a job replaced; ``False`` when the caption changed since.

    A write the job never got to leaves the caption as it was, which counts as restored.
    """
    active_change = _active_undo_change.get()
    if active_change is not None:
        return _apply_caption_restore(undo, active_change)
    caption_path = undo.caption_path
    with current_changes().begin(
        caption_claim_paths(undo.media_path, caption_path),
        "caption",
        wait_s=CAPTION_CLAIM_WAIT_SECONDS,
        direction="replace",
    ) as change:
        return _apply_caption_restore(undo, change)


def issue_file_path(media_path: Path) -> Path:
    """Named after the whole file so ``clip.mp4`` and ``clip.png`` never share one."""
    return media_path.with_name(media_path.name + ISSUE_SIDECAR_SUFFIX)


def delete_issue_file(media_path: Path) -> None:
    issue_path = issue_file_path(media_path)
    with current_changes().begin(
        [issue_path], "caption", wait_s=CAPTION_CLAIM_WAIT_SECONDS, direction="replace"
    ) as change:
        if not issue_path.is_file():
            return
        change.remove(issue_path, commit_point=True)


_TYPOGRAPHIC_QUOTES = str.maketrans({"“": '"', "”": '"', "„": '"', "‟": '"'})


def normalize_issue_text(text: str) -> str:
    text = text.translate(_TYPOGRAPHIC_QUOTES)
    text = re.sub(r'\\+"', '"', text)
    return re.sub(
        r'"([^"]*)"',
        lambda match: '"' + re.sub(r"(?:,\s*)+$", "", match[1]) + '"',
        text,
    ).strip()


def normalize_issue_fixes(value: object) -> list[str]:
    if not isinstance(value, list):
        return []

    fixes = []
    for entry in value:
        if not isinstance(entry, str):
            continue
        text = normalize_issue_text(entry)
        if not text or text.lower() in ISSUE_FIX_SENTINELS:
            continue
        fixes.append(text)
        if len(fixes) == MAX_ISSUE_FIXES:
            break

    return fixes


type IssueSource = Literal["fixes", "rules"]


class IssueSummary(NamedTuple):
    fixes: list[str]
    rules: list[str]
    has_file: bool
    #: The caption revision each source checked; ``None`` when unknown.
    fixes_revision: str | None = None
    rules_revision: str | None = None


def _normalize_rule_findings(value: object) -> list[str]:
    if not isinstance(value, list):
        return []

    findings = [entry.strip() for entry in value if isinstance(entry, str) and entry.strip()]
    return findings[:MAX_RULE_FINDINGS]


_NORMALIZERS: dict[IssueSource, Callable[[object], list[str]]] = {
    "fixes": normalize_issue_fixes,
    "rules": _normalize_rule_findings,
}


class _StoredIssues(NamedTuple):
    findings: dict[IssueSource, list[str]]
    #: Only for sources with findings.
    checked: dict[IssueSource, str]


def _issues_from_json(raw: bytes | None) -> _StoredIssues:
    """An unusable sidecar reads as empty."""
    try:
        data = json.loads(raw) if raw is not None else None
    except ValueError, RecursionError:
        data = None

    if not isinstance(data, dict):
        data = {}

    findings = {source: normalize(data.get(source)) for source, normalize in _NORMALIZERS.items()}
    revisions = data.get("checked")
    if not isinstance(revisions, dict):
        revisions = {}
    checked: dict[IssueSource, str] = {
        source: revision
        for source in _NORMALIZERS
        if findings[source] and isinstance(revision := revisions.get(source), str)
    }
    return _StoredIssues(findings, checked)


def _issues_from_file(issue_path: Path) -> _StoredIssues:
    try:
        raw = None if issue_path.stat().st_size > MAX_ISSUE_FILE_BYTES else issue_path.read_bytes()
    except OSError:
        raw = None
    return _issues_from_json(raw)


def _summary(stored: _StoredIssues) -> IssueSummary:
    # The stat cache returns one shared value.
    return IssueSummary(
        list(stored.findings["fixes"]),
        list(stored.findings["rules"]),
        True,
        stored.checked.get("fixes"),
        stored.checked.get("rules"),
    )


def issue_summary_from_sidecar(issue_path: Path, mtime_ns: int, size: int) -> IssueSummary:
    if size > MAX_ISSUE_FILE_BYTES:
        return _summary(_issues_from_json(None))
    stored = cached_by_stat(
        "issue",
        issue_path,
        mtime_ns,
        size,
        lambda: _issues_from_json(issue_path.read_bytes()),
        lambda: _issues_from_json(None),
    )
    return _summary(stored)


def load_issue_summary(media_path: Path) -> IssueSummary:
    issue_path = issue_file_path(media_path)
    if not issue_path.is_file():
        return IssueSummary([], [], False)

    return _summary(_issues_from_file(issue_path))


def save_issue_findings(
    media_path: Path, source: IssueSource, findings: list[str], *, revision: str | None
) -> None:
    """Replace one source's findings, keeping the other's; ``revision`` marks them stale later."""
    issue_path = issue_file_path(media_path)
    with current_changes().begin(
        [issue_path], "caption", wait_s=CAPTION_CLAIM_WAIT_SECONDS, direction="replace"
    ) as change:
        stored = _issues_from_file(issue_path)
        stored.findings[source] = _NORMALIZERS[source](findings)
        stored.checked.pop(source, None)
        if stored.findings[source] and revision is not None:
            stored.checked[source] = revision
        payload: dict[str, object] = {key: found for key, found in stored.findings.items() if found}

        if not payload:
            if issue_path.is_file():
                change.remove(issue_path, commit_point=True)
            return

        if stored.checked:
            payload["checked"] = stored.checked
        change.write(issue_path, json.dumps(payload, indent=2) + "\n", commit_point=True)
