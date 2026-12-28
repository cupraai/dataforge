from __future__ import annotations

import logging
from collections import defaultdict
from pathlib import Path

import numpy as np
from PIL import Image

from dataforge.assets.changes import Changes
from dataforge.assets.claims import MediaBusyError
from dataforge.assets.constants import MEDIA_EXTENSIONS
from dataforge.assets.probe.stills import extract_video_keyframes, load_image_rgb, media_kind_for
from dataforge.engine.messages import count_stats, plural_message
from dataforge.engine.operation import (
    Operation,
    PlanContext,
    PlanOutcome,
    RunContext,
    RunResult,
    RunStats,
    Scope,
    SettingsMemory,
    Verdict,
    build_plan,
)
from dataforge.engine.outcome import DEFAULT_OUTCOME_RULES, finished_cleanly, warning_message
from dataforge.engine.runner import FileOutcome, ProgressCallback, ShouldCancel, run_media_job
from dataforge.engine.scope import filter_media_list, list_folder_media, require_folder
from dataforge.engine.wire import OperationPlan
from dataforge.modules.review.duplicates import (
    DuplicateFinding,
    group_id_for,
    save_duplicate_finding,
)
from dataforge.modules.review.operation_settings import SETTINGS_STORES
from dataforge.modules.review.wire import FindDuplicatesJobSettings
from dataforge.platform.imaging.hashing import difference_hash, hamming_distance
from dataforge.platform.settings import EffectiveSettings

logger = logging.getLogger(__name__)


THRESHOLD_DISTANCES = {"exact": 0, "near": 5, "loose": 10}

DEFAULT_THRESHOLD = "near"


# dHash sees only luminance, so Exact also compares small RGB copies.
COLOUR_SIGNATURE_SIZE = 16
EXACT_COLOUR_TOLERANCE = 6.0

_POPCOUNT_LUT = np.array([value.bit_count() for value in range(256)], dtype=np.uint8)
#: Bounds temporary XOR buffer size while staying vectorised and responsive to cancellation.
_HAMMING_BLOCK_SIZE = 256


def colour_signature(image: Image.Image) -> bytes:
    size = (COLOUR_SIGNATURE_SIZE, COLOUR_SIGNATURE_SIZE)
    return image.convert("RGB").resize(size, Image.Resampling.BOX).tobytes()


def colour_distance(left: bytes, right: bytes) -> float:
    return sum(abs(a - b) for a, b in zip(left, right, strict=True)) / len(left)


def _representative_frame(
    media_path: Path, *, settings: EffectiveSettings
) -> tuple[Image.Image | None, str | None]:
    """The middle frame, so opening fades do not match unrelated clips."""
    if media_kind_for(media_path) != "video":
        images, error = load_image_rgb(media_path)
        if not images:
            return None, error or "Could not read image"
        return images[0], None

    # The whole clip, not the caption span: its middle frame stands for the clip.
    frames = extract_video_keyframes(media_path, count=3, max_seconds=None, settings=settings)
    if frames is None or not frames.images:
        return None, "Could not decode any frame"
    return frames.images[len(frames.images) // 2], None


def _group_exact(hashes: dict[Path, int], colours: dict[Path, bytes]) -> list[list[Path]]:
    """Split by colour so each group looks the same."""
    buckets: dict[int, list[Path]] = defaultdict(list)
    for path, value in hashes.items():
        buckets[value].append(path)

    groups: list[list[Path]] = []
    for members in buckets.values():
        clusters: list[list[Path]] = []
        for path in members:
            for cluster in clusters:
                if colour_distance(colours[cluster[0]], colours[path]) <= EXACT_COLOUR_TOLERANCE:
                    cluster.append(path)
                    break
            else:
                clusters.append([path])
        groups.extend(sorted(cluster) for cluster in clusters if len(cluster) > 1)
    return sorted(groups)


def _group_duplicates(
    hashes: dict[Path, int], max_distance: int, should_cancel: ShouldCancel | None = None
) -> list[list[Path]] | None:
    """Groups within ``max_distance``; ``None`` if cancelled."""
    paths = list(hashes)
    count = len(paths)
    if count < 2:
        return []

    parent = list(range(count))

    def find(index: int) -> int:
        while parent[index] != index:
            parent[index] = parent[parent[index]]
            index = parent[index]
        return index

    def union(left: int, right: int) -> None:
        left_root, right_root = find(left), find(right)
        if left_root != right_root:
            parent[right_root] = left_root

    values = np.fromiter((hashes[path] for path in paths), dtype=np.uint64, count=count)
    for start in range(0, count, _HAMMING_BLOCK_SIZE):
        if should_cancel and should_cancel():
            return None
        end = min(start + _HAMMING_BLOCK_SIZE, count)
        tail = values[start:]
        xor = np.bitwise_xor(values[start:end, None], tail[None, :])
        distances = _POPCOUNT_LUT[xor.view(np.uint8).reshape(end - start, len(tail), 8)].sum(axis=2)
        rows, cols = np.nonzero(distances <= max_distance)
        for row, col in zip(rows.tolist(), cols.tolist(), strict=True):
            if col > row:
                union(start + row, start + col)

    groups: dict[int, list[Path]] = {}
    for index, path in enumerate(paths):
        groups.setdefault(find(index), []).append(path)

    return [sorted(group) for group in groups.values() if len(group) > 1]


def _group_max_distance(group: list[Path], hashes: dict[Path, int]) -> int:
    """The worst pairwise distance, not the run's threshold."""
    worst = 0
    for index, left in enumerate(group):
        for right in group[index + 1 :]:
            worst = max(worst, hamming_distance(hashes[left], hashes[right]))
    return worst


def list_find_duplicates_media(folder: Path) -> list[Path]:
    return list_folder_media(folder, MEDIA_EXTENSIONS, order="name")


def validate_find_duplicates_folder(folder: Path, *, threshold: str = DEFAULT_THRESHOLD) -> None:
    require_folder(folder)

    if threshold not in THRESHOLD_DISTANCES:
        raise ValueError(f"Unknown duplicate threshold: {threshold}")

    if not list_find_duplicates_media(folder):
        raise ValueError("No supported images or videos found in folder")


def run_find_duplicates_job(
    folder: Path,
    *,
    threshold: str = DEFAULT_THRESHOLD,
    on_progress: ProgressCallback | None = None,
    should_cancel: ShouldCancel | None = None,
    selected_paths: list[Path] | None = None,
    changes: Changes,
    settings: EffectiveSettings,
) -> dict[str, object]:
    validate_find_duplicates_folder(folder, threshold=threshold)

    media_files = filter_media_list(list_find_duplicates_media(folder), selected_paths)
    max_distance = THRESHOLD_DISTANCES[threshold]
    hashes: dict[Path, int] = {}
    colours: dict[Path, bytes] = {}

    def process(media_path: Path) -> FileOutcome:
        image, error = _representative_frame(media_path, settings=settings)
        if image is None:
            return FileOutcome.counted("read_error", error)

        hashes[media_path] = difference_hash(image)
        if max_distance == 0:
            colours[media_path] = colour_signature(image)
        return FileOutcome.counted("hashed")

    result = run_media_job(
        folder,
        media_files,
        stats={
            "total": len(media_files),
            "hashed": 0,
            "duplicate": 0,
            "group": 0,
            "read_error": 0,
            "write_error": 0,
            "cancelled": 0,
        },
        process=process,
        on_progress=on_progress,
        should_cancel=should_cancel,
        claims=changes.claims,
    )

    stats = result["stats"]
    if not isinstance(stats, dict):
        return result

    # Partial hashes would flag files unique against unseen partners.
    if stats.get("cancelled"):
        return result

    # A cancel during grouping writes no sidecar.
    groups = (
        _group_exact(hashes, colours)
        if max_distance == 0
        else _group_duplicates(hashes, max_distance, should_cancel)
    )
    if groups is None:
        return result

    findings: dict[Path, DuplicateFinding] = {}
    for group in groups:
        if should_cancel and should_cancel():
            return result
        finding = DuplicateFinding(
            group=group_id_for([path.name for path in group]),
            max_distance=0 if max_distance == 0 else _group_max_distance(group, hashes),
            threshold=threshold,
        )
        for path in group:
            findings[path] = finding

    # So a former duplicate loses its sidecar.
    for media_path in hashes:
        try:
            save_duplicate_finding(media_path, findings.get(media_path), changes=changes)
        except (OSError, MediaBusyError) as exc:
            logger.warning("Failed to write duplicate sidecar for %s: %s", media_path.name, exc)
            stats["write_error"] = stats.get("write_error", 0) + 1

    stats["duplicate"] = len(findings)
    stats["group"] = len(groups)
    return result


def find_duplicates_error_message(stats: dict[str, int]) -> str | None:
    write_errors = count_stats(stats, "write_error")
    if write_errors:
        return plural_message(
            write_errors,
            "Failed to flag 1 file as a duplicate.",
            "Failed to flag {n} files as duplicates.",
        )

    read_errors = count_stats(stats, "read_error")
    if read_errors == 0:
        return None
    return plural_message(
        read_errors,
        "1 file could not be read and was left out of the comparison.",
        "{n} files could not be read and were left out of the comparison.",
    )


OUTCOME_RULES = DEFAULT_OUTCOME_RULES

_DUPLICATES_OUTCOMES: tuple[PlanOutcome, ...] = (
    PlanOutcome(key="write", tone="run", label="Compare", active=True),
)


def plan_find_duplicates(
    ctx: PlanContext, scope: Scope, _settings: FindDuplicatesJobSettings
) -> OperationPlan:
    """Every non-audio file in scope is hashed and compared for visual duplicates."""
    items = ctx.folder_view.files(scope)
    return build_plan(items, _DUPLICATES_OUTCOMES, lambda _item: "write")


def _prepare_find_duplicates(
    _ctx: RunContext, scope: Scope, settings: FindDuplicatesJobSettings
) -> None:
    validate_find_duplicates_folder(scope.folder, threshold=settings.threshold)


def _run_find_duplicates(
    ctx: RunContext,
    scope: Scope,
    settings: FindDuplicatesJobSettings,
    _prepared: object,
) -> RunResult:
    raw = run_find_duplicates_job(
        scope.folder,
        threshold=settings.threshold,
        on_progress=ctx.on_progress,
        should_cancel=ctx.should_cancel,
        selected_paths=scope.files,
        changes=ctx.changes,
        settings=ctx.settings,
    )
    raw_total = raw.get("total")
    raw_processed = raw.get("processed")
    raw_stats = raw.get("stats")
    raw_results = raw.get("results")
    return RunResult(
        total=raw_total if isinstance(raw_total, int) else 0,
        processed=raw_processed if isinstance(raw_processed, int) else 0,
        stats=dict(raw_stats) if isinstance(raw_stats, dict) else {},
        results=list(raw_results) if isinstance(raw_results, list) else [],
    )


def verdict_find_duplicates(stats: RunStats, _generates: bool) -> Verdict:
    error = find_duplicates_error_message(stats)
    if error is not None:
        return Verdict(status="failed", error=error, lets_next_start=False)
    rule_map = {"find_duplicates": OUTCOME_RULES}
    clean = finished_cleanly("find_duplicates", "completed", stats, rules=rule_map)
    warning = warning_message("find_duplicates", "completed", stats, rules=rule_map)
    return Verdict(status="completed", warning=warning, lets_next_start=clean)


FIND_DUPLICATES_MEMORY: SettingsMemory[FindDuplicatesJobSettings] = SettingsMemory(
    response=FindDuplicatesJobSettings,
    load=lambda db, folder_key: SETTINGS_STORES["find_duplicates"].get(db, folder_key),
    save=lambda db, folder_key, settings: SETTINGS_STORES["find_duplicates"].save(
        db, folder_key, settings
    ),
    folder_keys=lambda db: SETTINGS_STORES["find_duplicates"].folder_keys(db),
    forget_folders=lambda db: SETTINGS_STORES["find_duplicates"].forget_folders(db),
)


FIND_DUPLICATES_OPERATION: Operation[FindDuplicatesJobSettings] = Operation(
    id="find_duplicates",
    label="Find duplicates",
    settings=FindDuplicatesJobSettings,
    plan=plan_find_duplicates,
    prepare=_prepare_find_duplicates,
    run=_run_find_duplicates,
    verdict=verdict_find_duplicates,
    memory=FIND_DUPLICATES_MEMORY,
    step_settings=FindDuplicatesJobSettings,
    undo=None,
    undo_kind="none",
    slot="cpu",
    outcome_rules=OUTCOME_RULES,
    thread_prefix="find-duplicates",
)
