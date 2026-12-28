"""Companion registry: every sidecar, paired file, and leftover tied to media by name.

Move, copy, rename, delete, restore, import, listing, fingerprint, candidate accept, and folder
sweeps read this registry so companion rules live in one place rather than scattered suffixes.
"""

from __future__ import annotations

import logging
import os
import threading
from collections.abc import Callable, Container, Iterable
from contextlib import suppress
from dataclasses import dataclass, field
from pathlib import Path
from typing import Literal

from dataforge.assets.constants import (
    CAPTION_BACKUP_DIR_NAME,
    CAPTIONED_EXTENSIONS,
    STAGING_DIR_NAME,
    WATERMARK_DIR_NAME,
)
from dataforge.assets.scan import FolderScan, ScannedEntry, is_model_path
from dataforge.platform.context import current_service
from dataforge.platform.files.write import write_bytes_atomic

logger = logging.getLogger(__name__)

KeyedBy = Literal["stem", "name"]
OnReplaced = Literal["keep", "drop", "carry"]
LeftoverAction = Literal["discard", "put_back", "keep"]


def any_media(_path: Path) -> bool:
    """Applies to every gallery file, including models."""
    return True


def is_captioned_media(path: Path) -> bool:
    """Models take no caption or caption backup."""
    return not is_model_path(path)


@dataclass(frozen=True)
class PairContext:
    """Folder names available when resolving a paired companion such as a staged candidate."""

    media_name: str
    folder_names: Container[str]
    subfolder_names: Container[str]


@dataclass(frozen=True)
class SuffixRule:
    """Companion named ``<key><suffix>`` (key is stem or full filename)."""

    suffix: str
    exclude_suffixes: tuple[str, ...] = ()

    def build(self, key: str, *, extra_excludes: tuple[str, ...] = ()) -> str | None:
        candidate = f"{key}{self.suffix}"
        if not self.matches(candidate, extra_excludes=extra_excludes):
            return None
        return candidate

    def matches(self, name: str, *, extra_excludes: tuple[str, ...] = ()) -> bool:
        lowered = name.lower()
        if not lowered.endswith(self.suffix.lower()):
            return False
        excluded = self.exclude_suffixes + extra_excludes
        return not (excluded and lowered.endswith(excluded))

    def owner_name(self, name: str) -> str | None:
        if not self.matches(name):
            return None
        return name[: -len(self.suffix)]


@dataclass(frozen=True)
class ExactNameRule:
    """Companion carrying the exact same name as its key inside a subfolder."""

    def build(self, key: str, *, extra_excludes: tuple[str, ...] = ()) -> str | None:
        return key

    def matches(self, name: str, *, extra_excludes: tuple[str, ...] = ()) -> bool:
        return bool(name)

    def owner_name(self, name: str) -> str | None:
        return name or None


@dataclass(frozen=True)
class MarkerRule:
    """Leftover carrying ``marker`` inside the stem (``<stem><marker><ext>``)."""

    marker: str
    #: True when a dot must immediately follow the marker (e.g. ``*.strip-meta.*``).
    require_dot_after: bool = False

    def build(self, key: str, *, extra_excludes: tuple[str, ...] = ()) -> str | None:
        stem, dot, ext = key.rpartition(".")
        if not dot:
            return f"{key}{self.marker}"
        return f"{stem}{self.marker}.{ext}"

    def matches(self, name: str, *, extra_excludes: tuple[str, ...] = ()) -> bool:
        needle = f"{self.marker}." if self.require_dot_after else self.marker
        return needle in name

    def owner_name(self, name: str) -> str | None:
        if not self.matches(name):
            return None
        return name.replace(self.marker, "", 1)


@dataclass(frozen=True)
class PrefixRule:
    """Folder-level temporary or backup file named ``<prefix>*<suffix>``."""

    prefix: str
    suffix: str = ""

    def build(self, key: str, *, extra_excludes: tuple[str, ...] = ()) -> str | None:
        return None

    def matches(self, name: str, *, extra_excludes: tuple[str, ...] = ()) -> bool:
        return name.startswith(self.prefix) and name.endswith(self.suffix)

    def owner_name(self, name: str) -> str | None:
        return None


@dataclass(frozen=True)
class PairedNameRule:
    """Companion whose exact filename comes from :attr:`Companion.pair`."""

    #: Optional trailing suffix (such as ``.comfy.json``) for non-caption JSON discovery.
    suffix: str = ""

    def build(self, key: str, *, extra_excludes: tuple[str, ...] = ()) -> str | None:
        return None

    def matches(self, name: str, *, extra_excludes: tuple[str, ...] = ()) -> bool:
        return bool(self.suffix) and name.lower().endswith(self.suffix.lower())

    def owner_name(self, name: str) -> str | None:
        return None


type NameRule = SuffixRule | ExactNameRule | MarkerRule | PrefixRule | PairedNameRule


@dataclass(frozen=True)
class Companion:
    """One sidecar, paired file, or temporary leftover kind tied to a media folder."""

    id: str
    name: NameRule
    keyed_by: KeyedBy
    folder: str | None = None
    applies_to: Callable[[Path], bool] = any_media
    moves_with_file: bool = True
    in_fingerprint: bool = True
    on_replaced: OnReplaced = "keep"
    leftover: LeftoverAction | None = None
    pair: Callable[[PairContext], str | None] | None = None
    renamed: Callable[[bytes, str, str], bytes] | None = None


@dataclass
class SweepResult:
    """Outcome of sweeping registered leftovers in a folder."""

    restored: list[Path] = field(default_factory=list)
    discarded: list[Path] = field(default_factory=list)
    kept: list[Path] = field(default_factory=list)


class _DirectoryNames:
    def __init__(self, folder: Path, *, files_only: bool = False) -> None:
        self._folder = folder
        self._files_only = files_only

    def __contains__(self, name: object) -> bool:
        if not isinstance(name, str):
            return False
        path = self._folder / name
        return path.is_file() if self._files_only else path.exists()


#: Assets-layer folder leftovers shared across transfer, import, generation, and atomic writes.
ASSETS_COMPANIONS: tuple[Companion, ...] = (
    Companion(
        id="import_temp",
        name=PrefixRule(".import-", ".tmp"),
        keyed_by="name",
        moves_with_file=False,
        in_fingerprint=False,
        on_replaced="drop",
        leftover="discard",
    ),
    Companion(
        id="generate_temp",
        name=PrefixRule(".generate-", ".tmp"),
        keyed_by="name",
        moves_with_file=False,
        in_fingerprint=False,
        on_replaced="drop",
        leftover="discard",
    ),
    Companion(
        id="atomic_write_temp",
        name=PrefixRule(".write-", ".tmp"),
        keyed_by="name",
        moves_with_file=False,
        in_fingerprint=False,
        on_replaced="drop",
        leftover="discard",
    ),
    Companion(
        id="atomic_write_backup_temp",
        name=PrefixRule(".write-", ".tmp"),
        keyed_by="name",
        folder=CAPTION_BACKUP_DIR_NAME,
        moves_with_file=False,
        in_fingerprint=False,
        on_replaced="drop",
        leftover="discard",
    ),
    Companion(
        id="atomic_write_staging_temp",
        name=PrefixRule(".write-", ".tmp"),
        keyed_by="name",
        folder=STAGING_DIR_NAME,
        moves_with_file=False,
        in_fingerprint=False,
        on_replaced="drop",
        leftover="discard",
    ),
    Companion(
        id="transfer_backup",
        name=PrefixRule(".transfer-backup-"),
        keyed_by="name",
        moves_with_file=False,
        in_fingerprint=False,
        on_replaced="drop",
        leftover="keep",
    ),
    Companion(
        id="transfer_backup_captions",
        name=PrefixRule(".transfer-backup-"),
        keyed_by="name",
        folder=CAPTION_BACKUP_DIR_NAME,
        moves_with_file=False,
        in_fingerprint=False,
        on_replaced="drop",
        leftover="keep",
    ),
    Companion(
        id="transfer_backup_staging",
        name=PrefixRule(".transfer-backup-"),
        keyed_by="name",
        folder=STAGING_DIR_NAME,
        moves_with_file=False,
        in_fingerprint=False,
        on_replaced="drop",
        leftover="keep",
    ),
    Companion(
        id="rename_temp",
        name=PrefixRule(".__df_rename_media_"),
        keyed_by="name",
        moves_with_file=False,
        in_fingerprint=False,
        on_replaced="drop",
        leftover="keep",
    ),
)


def _key_for(companion: Companion, media: Path) -> str:
    return media.stem if companion.keyed_by == "stem" else media.name


def _target_dir(folder: Path, companion: Companion) -> Path:
    return folder if companion.folder is None else folder / companion.folder


class CompanionRegistry:
    """Ordered registry of companion and leftover rules collected from every module."""

    def __init__(self, companions: Iterable[Companion] = ()) -> None:
        self._items: dict[str, Companion] = {}
        self._non_caption_json_cache: tuple[str, ...] | None = None
        self.register_many(companions)

    def register(self, companion: Companion) -> None:
        if companion.id in self._items:
            raise ValueError(f"Duplicate companion id: {companion.id}")
        self._items[companion.id] = companion
        self._non_caption_json_cache = None

    def register_many(self, companions: Iterable[Companion]) -> None:
        for companion in companions:
            self.register(companion)

    def all(self) -> tuple[Companion, ...]:
        return tuple(self._items.values())

    def get(self, companion_id: str) -> Companion:
        return self._items[companion_id]

    def maybe_get(self, companion_id: str) -> Companion | None:
        return self._items.get(companion_id)

    def non_caption_json_suffixes(self) -> tuple[str, ...]:
        """Whole-filename ``.json`` suffixes registered by name-keyed companions."""
        cached = self._non_caption_json_cache
        if cached is not None:
            return cached
        found: list[str] = []
        for companion in self._items.values():
            if companion.leftover is not None or companion.keyed_by != "name":
                continue
            rule = companion.name
            if isinstance(rule, (SuffixRule, PairedNameRule)) and rule.suffix.lower().endswith(
                ".json"
            ):
                lowered = rule.suffix.lower()
                if lowered not in found:
                    found.append(lowered)
        result = tuple(found)
        self._non_caption_json_cache = result
        return result

    def is_caption_sidecar_name(self, name: str) -> bool:
        """True when ``name`` matches a root stem-keyed caption companion."""
        extra_excludes = self.non_caption_json_suffixes()
        for companion in self._items.values():
            if (
                companion.leftover is not None
                or companion.folder is not None
                or companion.keyed_by != "stem"
            ):
                continue
            rule = companion.name
            if isinstance(rule, SuffixRule):
                excludes = extra_excludes if rule.suffix.lower() == ".json" else ()
                if rule.matches(name, extra_excludes=excludes):
                    return True
        return False

    def _build_name(self, companion: Companion, media: Path) -> str | None:
        if companion.pair is not None:
            directory = _target_dir(media.parent, companion)
            ctx = PairContext(
                media_name=media.name,
                folder_names=_DirectoryNames(media.parent),
                subfolder_names=_DirectoryNames(directory, files_only=True),
            )
            return companion.pair(ctx)
        rule = companion.name
        extra_excludes = (
            self.non_caption_json_suffixes()
            if companion.keyed_by == "stem"
            and isinstance(rule, SuffixRule)
            and rule.suffix.lower() == ".json"
            else ()
        )
        return rule.build(_key_for(companion, media), extra_excludes=extra_excludes)

    def companion_path(self, companion: Companion, media: Path) -> Path | None:
        """Expected path of ``companion`` for ``media`` (not checked for existence)."""
        if not companion.applies_to(media):
            return None
        name = self._build_name(companion, media)
        if name is None:
            return None
        return _target_dir(media.parent, companion) / name

    def resolve_from_scan(
        self, companion: Companion, media: ScannedEntry, scan: FolderScan
    ) -> ScannedEntry | None:
        """Look up ``companion`` for ``media`` inside an already-scanned :class:`FolderScan`."""
        if not companion.applies_to(media.path):
            return None
        if companion.folder is None:
            bucket = scan.files
        elif companion.folder == STAGING_DIR_NAME:
            bucket = scan.candidates
        elif companion.folder == WATERMARK_DIR_NAME:
            bucket = scan.watermarked
        else:
            return None

        if companion.pair is not None:
            ctx = PairContext(
                media_name=media.name,
                folder_names=scan.files,
                subfolder_names=bucket,
            )
            name = companion.pair(ctx)
        else:
            rule = companion.name
            extra_excludes = (
                self.non_caption_json_suffixes()
                if companion.keyed_by == "stem"
                and isinstance(rule, SuffixRule)
                and rule.suffix.lower() == ".json"
                else ()
            )
            name = rule.build(_key_for(companion, media.path), extra_excludes=extra_excludes)
        return None if name is None else bucket.get(name)

    def media_group_entries(self, media: Path) -> list[tuple[Companion, Path]]:
        """Existing ``moves_with_file`` companions of ``media``, in registration order."""
        entries: list[tuple[Companion, Path]] = []
        for companion in self._items.values():
            if not companion.moves_with_file or companion.leftover is not None:
                continue
            path = self.companion_path(companion, media)
            if path is not None and path.is_file():
                entries.append((companion, path))
        return entries

    def media_group_paths(self, media: Path) -> list[Path]:
        """The media file first, then every existing ``moves_with_file`` companion."""
        return [media, *(path for _, path in self.media_group_entries(media))]

    def stem_keyed_paths(self, media: Path) -> set[Path]:
        """All potential paths for stem-keyed ``moves_with_file`` companions."""
        paths: set[Path] = set()
        for companion in self._items.values():
            if (
                not companion.moves_with_file
                or companion.leftover is not None
                or companion.keyed_by != "stem"
            ):
                continue
            rule = companion.name
            if not isinstance(rule, SuffixRule):
                continue
            name = rule.build(media.stem)
            if name is not None:
                paths.add(_target_dir(media.parent, companion) / name)
        return paths

    def shared_stem_paths(self, media: Path) -> set[Path]:
        """:meth:`stem_keyed_paths` while a sibling shares them; empty for a lone file."""
        return self.stem_keyed_paths(media) if stem_siblings(media) else set()

    def publish_leftover_paths(self, media: Path) -> list[Path]:
        """Existing root-level ``put_back`` leftovers tied to ``media`` (deleted with it)."""
        paths: list[Path] = []
        for companion in self._items.values():
            if companion.leftover != "put_back" or companion.folder is not None:
                continue
            path = self.companion_path(companion, media)
            if path is not None and path.is_file():
                paths.append(path)
        return paths

    def replaced_import_paths(self, media: Path) -> list[Path]:
        """Companions dropped when an uploaded file overwrites ``media`` in place."""
        shared = self.shared_stem_paths(media)
        return [
            path
            for companion, path in self.media_group_entries(media)
            if companion.on_replaced != "keep" and path not in shared
        ]

    def carry_on_replace(self, media: Path, target: Path) -> list[tuple[Path, Path]]:
        """``(source, destination)`` pairs for ``on_replaced == "carry"`` companions."""
        if media == target:
            return []
        moves: list[tuple[Path, Path]] = []
        for companion, path in self.media_group_entries(media):
            if companion.on_replaced != "carry":
                continue
            destination = self.companion_path(companion, target)
            if destination is not None and destination != path:
                moves.append((path, destination))
        return moves

    def drop_on_replace(
        self, media: Path, *, exclude_ids: Container[str] = ()
    ) -> list[tuple[Companion, Path]]:
        """Existing ``on_replaced == "drop"`` companions of ``media``."""
        return [
            (companion, path)
            for companion, path in self.media_group_entries(media)
            if companion.on_replaced == "drop" and companion.id not in exclude_ids
        ]

    def repoint_updates(self, source_media: Path, target_media: Path) -> list[tuple[Path, bytes]]:
        """Return ``(path, updated_bytes)`` for companions whose content changes on rename."""
        updates: list[tuple[Path, bytes]] = []
        for companion in self._items.values():
            if companion.renamed is None or companion.leftover is not None:
                continue
            path = self.companion_path(companion, target_media)
            if path is None or not path.is_file():
                continue
            try:
                raw = path.read_bytes()
            except OSError:
                continue
            updated = companion.renamed(raw, source_media.name, target_media.name)
            if updated != raw:
                updates.append((path, updated))
        return updates

    def repoint_renamed(self, source_media: Path, target_media: Path) -> None:
        """Run every registered ``renamed`` callback on ``target_media``'s companions."""
        for path, updated in self.repoint_updates(source_media, target_media):
            write_bytes_atomic(path, updated)

    def fingerprint_companions(self) -> tuple[Companion, ...]:
        """All per-media companions tracked in folder fingerprints and item signatures."""
        return tuple(
            companion
            for companion in self._items.values()
            if companion.in_fingerprint and companion.leftover is None
        )

    def leftover_companions(
        self, *, folder: str | None = None, all_folders: bool = False
    ) -> tuple[Companion, ...]:
        """Registered leftover rules, filtered to ``folder`` unless ``all_folders`` is True."""
        return tuple(
            companion
            for companion in self._items.values()
            if companion.leftover is not None and (all_folders or companion.folder == folder)
        )

    def sweep_leftovers(
        self,
        folder: Path,
        *,
        is_busy: Callable[[Path], bool] | None = None,
        before_discard: Callable[[Path], bool] | None = None,
        subfolders: bool = True,
    ) -> SweepResult:
        """Sweep registered leftovers: ``put_back`` restores orphans, ``keep`` only reports."""
        busy = is_busy if is_busy is not None else (lambda _path: False)
        result = SweepResult()

        by_folder: dict[str | None, list[Companion]] = {}
        for companion in self._items.values():
            if companion.leftover is None:
                continue
            if not subfolders and companion.folder is not None:
                continue
            by_folder.setdefault(companion.folder, []).append(companion)

        for subfolder, rules in by_folder.items():
            directory = folder if subfolder is None else folder / subfolder
            if not directory.is_dir():
                continue
            try:
                entries = sorted(directory.iterdir(), key=lambda p: p.name)
            except OSError:
                continue

            # Apply `keep` first so kept files are never matched by a broader rule,
            # then `put_back`, then `discard`.
            ordered_rules = sorted(
                rules,
                key=lambda item: (
                    0 if item.leftover == "keep" else 1 if item.leftover == "put_back" else 2
                ),
            )
            for entry in entries:
                if not entry.is_file():
                    continue
                matched = next(
                    (rule for rule in ordered_rules if rule.name.matches(entry.name)), None
                )
                if matched is None:
                    continue
                if matched.leftover == "keep":
                    result.kept.append(entry)
                    continue

                owner_name = matched.name.owner_name(entry.name)
                owner = directory / owner_name if owner_name is not None else None
                if owner is not None and busy(owner):
                    continue

                if matched.leftover == "put_back" and owner is not None:
                    if not owner.exists():
                        with suppress(OSError):
                            os.replace(entry, owner)
                            result.restored.append(owner)
                        continue
                    with suppress(OSError):
                        entry.unlink(missing_ok=True)
                        result.discarded.append(entry)
                    continue

                if before_discard is not None and before_discard(entry):
                    continue
                with suppress(OSError):
                    entry.unlink(missing_ok=True)
                    result.discarded.append(entry)

        return result


# ------------------------------------------------------------------
# Lazy default registry slot (keeps ``assets`` free of ``app`` imports)
# ------------------------------------------------------------------

_slot_lock = threading.Lock()
_default_registry: CompanionRegistry | None = None
_default_factory: Callable[[], CompanionRegistry] | None = None


def register_default_companions_factory(factory: Callable[[], CompanionRegistry]) -> None:
    """Called by ``app``/``testing_fixtures`` so ``assets`` never imports higher layers."""
    global _default_factory
    with _slot_lock:
        _default_factory = factory


def set_default_companions(registry: CompanionRegistry | None) -> None:
    global _default_registry
    with _slot_lock:
        _default_registry = registry


def _fallback_companions() -> CompanionRegistry:
    global _default_registry
    with _slot_lock:
        if _default_registry is not None:
            return _default_registry
        factory = _default_factory
    if factory is None:
        return CompanionRegistry(ASSETS_COMPANIONS)
    built = factory()
    with _slot_lock:
        if _default_registry is None:
            _default_registry = built
        return _default_registry


def current_companions() -> CompanionRegistry:
    """Return the active :class:`CompanionRegistry` (from context, else lazy default)."""
    return current_service("companions", _fallback_companions)


# ------------------------------------------------------------------
# Public helpers (delegate to ``current_companions()``)
# ------------------------------------------------------------------


def media_group_paths(media: Path) -> list[Path]:
    """The media file first, then each related file; a model file takes no caption."""
    return current_companions().media_group_paths(media)


def stem_siblings(media: Path) -> list[Path]:
    """Other captioned files with this stem; they share its caption."""
    stem = os.path.normcase(media.stem)
    try:
        entries = list(media.parent.iterdir())
    except OSError:
        return []
    return [
        entry
        for entry in entries
        if entry.name != media.name
        and entry.suffix.lower() in CAPTIONED_EXTENSIONS
        and os.path.normcase(entry.stem) == stem
        and entry.is_file()
    ]


def stem_keyed_paths(media: Path) -> set[Path]:
    """Only the caption and its backup; the rest is keyed by the whole filename."""
    return current_companions().stem_keyed_paths(media)


def shared_stem_paths(media: Path) -> set[Path]:
    """:func:`stem_keyed_paths` while a sibling shares them; empty for a lone file."""
    return current_companions().shared_stem_paths(media)


def is_caption_sidecar_name(name: str) -> bool:
    """True when ``name`` is a caption sidecar rather than a whole-filename ``.json``."""
    return current_companions().is_caption_sidecar_name(name)


def non_caption_json_suffixes() -> tuple[str, ...]:
    """Registered whole-filename ``.json`` suffixes that are never captions."""
    return current_companions().non_caption_json_suffixes()


def publish_leftover_paths(media: Path) -> list[Path]:
    """Existing root-level ``put_back`` stale copies tied to ``media``."""
    return current_companions().publish_leftover_paths(media)


def replaced_import_paths(media: Path) -> list[Path]:
    """Companions dropped when an uploaded file overwrites ``media``."""
    return current_companions().replaced_import_paths(media)


def repoint_renamed_updates(source_media: Path, target_media: Path) -> list[tuple[Path, bytes]]:
    """Return ``(path, updated_bytes)`` for companions whose owner filename changed."""
    return current_companions().repoint_updates(source_media, target_media)


def repoint_renamed_group(source_media: Path, target_media: Path) -> None:
    """Update companion files whose contents record the owner's filename."""
    current_companions().repoint_renamed(source_media, target_media)


def sidecar_suffix(media: Path, related: Path) -> str:
    """``Path.suffix`` reads ``photo.issue.json`` as ``.json``."""
    return related.name[len(media.stem) :]


def group_target(media: Path, target_media: Path, related: Path) -> Path:
    """Where ``related`` lands when ``media`` is renamed, keeping its subfolder."""
    if related == media:
        return target_media
    if related.name == media.name:
        name = target_media.name
    elif related.name.startswith(media.name + "."):
        name = target_media.name + related.name[len(media.name) :]
    else:
        name = target_media.stem + sidecar_suffix(media, related)
    return target_media.parent / related.parent.relative_to(media.parent) / name
