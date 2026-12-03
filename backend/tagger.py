"""YOLO-World tagging into one tag list per file; ``torch`` and ``ultralytics`` are optional."""

from __future__ import annotations

import functools
import hashlib
import importlib
import importlib.util
import logging
import os
from collections.abc import Iterable
from pathlib import Path
from typing import Any

from PIL import Image, ImageSequence

from automation.vision import extract_video_keyframes, load_image_rgb
from constants import TAG_SCORE_FLOOR
from data_dir import data_dir, data_path
from file_write import write_bytes_atomic
from gif_frames import keyframe_indices
from media_tags import StoredTag
from tag_vocabulary import DEFAULT_TAG_TERMS

logger = logging.getLogger(__name__)

#: The largest YOLO-World v2: on a GPU the step down saves milliseconds, not memory worth having.
GPU_MODEL_NAME = "yolov8x-worldv2.pt"

#: Without CUDA the large model takes seconds per frame; the small one keeps a video under that.
CPU_MODEL_NAME = "yolov8s-worldv2.pt"

#: Far beyond one term per line in practice; the worker rereads the file every step.
MAX_PERSONAL_VOCABULARY_CHARS = 100_000

#: Frames sampled across a video or GIF; a tag keeps its best score from any of them.
MOTION_FRAME_COUNT = 8

#: Kept per file, strongest first; the gallery filters these by the confidence setting.
MAX_TAGS_PER_FILE = 24

INFERENCE_SIZE = 640

MISSING_REQUIREMENTS = (
    "Tagging needs optional packages. Run setup again to install them, "
    "or see Tags in docs/user-guide.md."
)


def get_models_dir() -> Path:
    return data_path("models", "DATAFORGE_MODELS_DIR")


def personal_vocabulary_path() -> Path:
    """The user's own terms, added after the defaults; the data folder is not checked in."""
    return data_dir() / "tag_vocabulary.txt"


def tagging_requirements_installed() -> bool:
    return all(importlib.util.find_spec(name) is not None for name in ("torch", "ultralytics"))


@functools.cache
def select_model_name() -> str:
    """The large model on CUDA, the small one elsewhere; setup asks this too."""
    try:
        cuda = importlib.import_module("torch").cuda.is_available()
    except ImportError:
        cuda = False
    return GPU_MODEL_NAME if cuda else CPU_MODEL_NAME


def read_personal_terms(path: Path | None = None) -> list[str]:
    """One term per line, ``#`` starts a comment; a missing file has none."""
    try:
        text = (path or personal_vocabulary_path()).read_text(encoding="utf-8")
    except FileNotFoundError:
        return []
    return [line.split("#", 1)[0] for line in text.splitlines()]


def read_personal_vocabulary_text(path: Path | None = None) -> str:
    """The file as the user wrote it, comments included; empty when there is none."""
    try:
        return (path or personal_vocabulary_path()).read_text(encoding="utf-8")
    except FileNotFoundError:
        return ""


def write_personal_vocabulary_text(text: str, path: Path | None = None) -> None:
    """Blank deletes the file. The next tagging step reads it, so no restart is needed."""
    if len(text) > MAX_PERSONAL_VOCABULARY_CHARS:
        raise ValueError(
            f"The vocabulary must be at most {MAX_PERSONAL_VOCABULARY_CHARS:,} characters."
        )
    target = path or personal_vocabulary_path()
    lines = [line.rstrip() for line in text.splitlines()]
    while lines and not lines[-1]:
        lines.pop()
    if not lines:
        target.unlink(missing_ok=True)
        return
    target.parent.mkdir(parents=True, exist_ok=True)
    # Bytes, so the file has LF line endings on Windows too.
    write_bytes_atomic(target, ("\n".join(lines) + "\n").encode("utf-8"))


def load_vocabulary(
    defaults: Iterable[str] = DEFAULT_TAG_TERMS,
    personal: Path | None = None,
) -> list[str]:
    """The defaults, then the user's own terms; lowercased, spaces collapsed, without repeats."""
    return _unique_terms([*defaults, *read_personal_terms(personal)])


def _unique_terms(raw_terms: Iterable[str]) -> list[str]:
    terms: list[str] = []
    seen: set[str] = set()
    for raw in raw_terms:
        term = " ".join(raw.split()).lower()
        if term and term not in seen:
            seen.add(term)
            terms.append(term)
    return terms


def vocabulary_counts(path: Path | None = None) -> tuple[int, int]:
    """Built-in terms, and the terms the user's file adds to them."""
    built_in = len(_unique_terms(DEFAULT_TAG_TERMS))
    total = len(load_vocabulary(DEFAULT_TAG_TERMS, path))
    return built_in, total - built_in


def vocabulary_id(terms: Iterable[str], model_name: str) -> str:
    """Model and vocabulary behind a file's tags; a change applies to files tagged later."""
    return hashlib.sha256("\n".join([model_name, *terms]).encode("utf-8")).hexdigest()[:16]


def fold_detections(detections: Iterable[tuple[str, float]]) -> list[StoredTag]:
    """One tag per term at its best score, strongest first."""
    best: dict[str, float] = {}
    for label, score in detections:
        if score >= TAG_SCORE_FLOOR and score > best.get(label, 0.0):
            best[label] = score
    ranked = sorted(best.items(), key=lambda entry: (-entry[1], entry[0]))
    return ranked[:MAX_TAGS_PER_FILE]


def _gif_frames(path: Path) -> list[Image.Image]:
    with Image.open(path) as image:
        total = getattr(image, "n_frames", 1)
        wanted = set(keyframe_indices(total, MOTION_FRAME_COUNT))
        return [
            frame.convert("RGB")
            for index, frame in enumerate(ImageSequence.Iterator(image))
            if index in wanted
        ]


def load_media_frames(path: Path, media_type: str) -> list[Image.Image]:
    """What the detector looks at; empty when the file cannot be decoded."""
    try:
        if media_type == "video":
            keyframes = extract_video_keyframes(path, MOTION_FRAME_COUNT)
            return [] if keyframes is None else keyframes.images
        if media_type == "gif":
            return _gif_frames(path)
        images, _error = load_image_rgb(path)
        return images or []
    except Exception:
        logger.warning("Could not read frames for tagging from %s", path.name, exc_info=True)
        return []


def _configure_ultralytics(models_dir: Path) -> None:
    """Set before the models import: ultralytics reads these once, at import time."""
    os.environ.setdefault("YOLO_CONFIG_DIR", str(models_dir))
    os.environ.setdefault("YOLO_VERBOSE", "False")
    # A missing package is reported to the user, never pip-installed behind their back.
    os.environ.setdefault("YOLO_AUTOINSTALL", "False")

    # The weights folder defaults to <git root>/weights, which is where CLIP would download.
    # Usage reporting is a saved setting, not an env var; a schema upgrade can reset it.
    utils: Any = importlib.import_module("ultralytics.utils")
    wanted = {"weights_dir": str(models_dir), "sync": False}
    if any(utils.SETTINGS.get(key) != value for key, value in wanted.items()):
        utils.SETTINGS.update(wanted)
    # Bound at import; text_model reads it when set_classes first imports that module.
    utils.WEIGHTS_DIR = models_dir


class TagModel:
    """Loaded once and reused; not thread-safe, so a single worker thread owns it."""

    def __init__(self, terms: list[str], model_name: str, models_dir: Path | None = None) -> None:
        directory = models_dir or get_models_dir()
        directory.mkdir(parents=True, exist_ok=True)
        _configure_ultralytics(directory)

        # Untyped on purpose: the package is optional, so CI type-checks without it.
        yolo_world: Any = importlib.import_module("ultralytics").YOLOWorld

        self.vocabulary = vocabulary_id(terms, model_name)
        # set_classes runs CLIP over every term; a model saved with the result skips that next time.
        stem = Path(model_name).stem
        baked = directory / f"{stem}-{self.vocabulary}.pt"
        if baked.is_file():
            self._model = yolo_world(str(baked))
        else:
            # Downloaded from the ultralytics releases on first use.
            self._model = yolo_world(str(directory / model_name))
            self._model.set_classes(terms)
            self._model.save(str(baked))
            # Each is as big as the model itself; only the current vocabulary's is worth keeping.
            for stale in directory.glob(f"{stem}-*.pt"):
                if stale != baked:
                    stale.unlink(missing_ok=True)

    def tag_frames(self, frames: list[Image.Image]) -> list[StoredTag]:
        if not frames:
            return []

        results = self._model.predict(
            frames, conf=TAG_SCORE_FLOOR, imgsz=INFERENCE_SIZE, verbose=False
        )
        detections: list[tuple[str, float]] = []
        for result in results:
            names = result.names
            classes = result.boxes.cls.tolist()
            scores = result.boxes.conf.tolist()
            detections.extend(
                (names[int(cls)], float(score)) for cls, score in zip(classes, scores, strict=True)
            )
        return fold_detections(detections)

    def close(self) -> None:
        del self._model
        cuda = importlib.import_module("torch").cuda
        if cuda.is_available():
            cuda.empty_cache()
