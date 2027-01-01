"""Golden API contract tests against an isolated copy of ``sample_media/``.

Run normally to verify committed golden answers under ``backend/testdata/golden_api/``.
Set ``UPDATE_GOLDEN=1`` to regenerate the golden JSON files intentionally.
"""

from __future__ import annotations

from testing_fixtures import isolate_test_database

isolate_test_database()

import getpass
import hashlib
import io
import json
import os
import re
import shutil
import tempfile
import time
import unittest
from collections.abc import Callable, Generator
from contextlib import ExitStack, contextmanager
from pathlib import Path
from typing import Any
from unittest.mock import patch
from urllib.parse import urlencode

import httpx
import httpx2
from PIL import Image

from dataforge.app import operation_settings as automation_settings
from dataforge.app.api._test_client import app, client
from dataforge.engine.notifications_store import (
    delete_all_notifications,
    init_notifications_table,
)
from dataforge.library import display_settings as gallery_display_settings
from dataforge.modules.captions.files import caption_revision
from dataforge.modules.editing.fill.workflow import FILL_TEMPLATES, load_fill_template
from dataforge.modules.editing.operations.watermark import watermark_image_path
from dataforge.modules.generation import loras as comfy_loras
from dataforge.modules.training._test_trainers import fake_trainer, trainers_replaced
from dataforge.modules.training.wire import (
    ExternalJobResponse,
    ExternalJobStopResponse,
    TrainingLossPoint,
    TrainingLossResponse,
    TrainingSample,
    TrainingSamplesResponse,
)
from dataforge.platform import settings as app_settings
from dataforge.platform.comfy.settings import DEFAULT_WORKFLOWS_DIR
from dataforge.platform.ffmpeg.binary import ffmpeg_path
from dataforge.platform.model_server.served_model import ServedModel
from testing_fixtures import (
    FakeChatClient,
    clear_direct_runs,
    create_test_context,
    forget_saved_settings,
    make_png_bytes,
    mock_comfy_client,
    refused_requests,
    reset_job_manager,
    wait_for_job,
    write_gif,
    write_media,
    write_safetensors,
)


def get_default_context():
    return app.state.context


REPO_ROOT = Path(__file__).resolve().parent.parent
SAMPLE_MEDIA_DIR = REPO_ROOT / "sample_media"
GOLDEN_DIR = Path(__file__).resolve().parent / "testdata" / "golden_api"
UPDATE_GOLDEN = os.environ.get("UPDATE_GOLDEN", "").strip() in {"1", "true", "yes"}

#: Fixed mtimes matching ``video_project.video-project.json`` and ``mountains.mp4.edit.json``.
SAMPLE_MTIME_US: dict[str, int] = {
    "mountains.mp4": 1797327033465973,
    "test.wav": 1791802063047373,
    "beach_rays.mp4": 1790762696835973,
}
DEFAULT_FILE_MTIME_NS = 1_767_225_600_000_000_000  # 2026-01-01T00:00:00Z

#: A story as Studio saves it: a part, a prompt, and a reference in its second slot.
STUDIO_STORY: dict[str, Any] = {
    "id": "golden-story",
    "name": "golden_story",
    "created_at": "2026-01-01T00:00:00Z",
    "updated_at": "2026-01-01T00:00:00Z",
    "workflows": [{"id": "w1", "preset": "story_refs", "per_prompt": ["Seed"]}],
    "references": [{"id": "r1", "name": "Beach", "kind": "video", "file": "beach_rays.mp4"}],
    "items": [
        {"type": "part", "id": "a1", "name": "Arrival"},
        {
            "type": "prompt",
            "id": "p1",
            "workflow_id": "w1",
            "text": "Camera as in @Beach.",
            "references": {"Video 2": "r1"},
            "inputs": {"Seed": 7, "Length": 4.5},
        },
    ],
}

#: Committed fixture IDs in ``video_project.video-project.json`` that stay verbatim.
STATIC_VIDEO_PROJECT_IDS = frozenset(
    {
        "dce7c8a6a5a6",
        "ec2fddfb3d86",
        "694875603eb7",
        "b725e869239d",
        "2ed92ec6b61b",
        "a578f3d3cd9c",
        "064038d9e44c",
        "7c682beb6aa0",
        "574907f9fd3a",
        "52de8a5a85b3",
        "e1bae36a8f57",
        "c12636ec2ba5",
    }
)

_ISO_TIMESTAMP_RE = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}")
_HEX_12_RE = re.compile(r"^[0-9a-f]{12}$")
_HEX_16_RE = re.compile(r"^[0-9a-f]{16}$")
_HEX_32_RE = re.compile(r"^[0-9a-f]{32}$")
_UUID_RE = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$",
    re.IGNORECASE,
)

#: Allowed per-channel drift for video frame decode across OS FFmpeg/OpenCV builds.
VIDEO_AUTO_ADJUST_TOLERANCE = 0.10
_VIDEO_AUTO_ADJUST_ROUTE = "POST /api/media/video-edit/auto"

_TIMESTAMP_KEYS = frozenset(
    {
        "modified_at",
        "created_at",
        "updated_at",
        "started_at",
        "finished_at",
        "starred_at",
        "read_at",
    }
)
_SIDECAR_FILENAMES = frozenset({".sysprompt", ".captionrules", ".note"})
_SIDECAR_EXTENSIONS = frozenset({".txt", ".json"})

_AUTO_CAPTION_REPLY = (
    "An elevated outdoor landscape view of a calm reflective lake framed by layered evergreen "
    "trees in the foreground, rolling dark ridges across the middle ground, and a clear golden "
    "horizon glowing warmly across the background sky under soft late afternoon sunlight with "
    "gentle ripples breaking the reflection along the water surface."
)
_EDIT_CAPTION_REPLY = (
    "Elevated twilight view of a glowing modern skyline reflected across dark harbour water."
)
_VERIFY_CAPTION_REPLY = json.dumps(
    {
        "correct": False,
        "issues": "The caption omits the reflections shimmering on the water.",
    }
)

_COMFY_LOADER_INPUTS = {
    "UNETLoader": "unet_name",
    "CLIPLoader": "clip_name",
    "VAELoader": "vae_name",
    "LoraLoaderModelOnly": "lora_name",
}
_COMFY_DEFAULT_MODELS = {
    "UNETLoader": ["qwen_image_2.1_int8_convrot.safetensors"],
    "CLIPLoader": ["qwen3vl_8b_int8_convrot.safetensors"],
    "VAELoader": ["qwen_image_2.1_vae_bf16.safetensors"],
    "LoraLoaderModelOnly": [
        "qwen_image_2.1_turbo_lora_avg_rank_178_bf16.safetensors",
        "sample_run_000001000.safetensors",
        "sample_run.safetensors",
    ],
}


def _fill_template_classes() -> set[str]:
    classes: set[str] = set()
    for preset in FILL_TEMPLATES:
        prompt = load_fill_template(preset).workflow.prompt
        classes |= {node["class_type"] for node in prompt.values()}
    return classes


def _make_comfy_handler() -> Callable[[httpx.Request], httpx.Response]:
    """Answers every ComfyUI endpoint used in read and write routes without networking."""
    classes = _fill_template_classes() | {"LoraLoaderModelOnly"}
    output_png = make_png_bytes(64, 48)
    counter = [0]
    output_nodes: dict[str, str] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path == "/system_stats":
            return httpx.Response(200, json={"system": {"os": "mock"}})
        if path.startswith("/object_info/"):
            class_type = path.removeprefix("/object_info/")
            if class_type not in classes:
                return httpx.Response(200, json={})
            info: dict[str, Any] = {"input": {"required": {}}}
            key = _COMFY_LOADER_INPUTS.get(class_type)
            if key is not None:
                info["input"]["required"][key] = [_COMFY_DEFAULT_MODELS.get(class_type, []), {}]
            return httpx.Response(200, json={class_type: info})
        if path == "/upload/image":
            return httpx.Response(
                200, json={"name": "uploaded.png", "subfolder": "dataforge", "type": "input"}
            )
        if path == "/prompt":
            counter[0] += 1
            prompt_id = f"golden-prompt-{counter[0]:04d}"
            payload = json.loads(request.content.decode("utf-8"))
            prompt_graph = payload.get("prompt", {})
            out_node = "3"
            for node_id, node in prompt_graph.items():
                if isinstance(node, dict) and node.get("class_type") == "SaveImage":
                    out_node = str(node_id)
                    break
            output_nodes[prompt_id] = out_node
            return httpx.Response(200, json={"prompt_id": prompt_id})
        if path.startswith("/history/"):
            prompt_id = path.removeprefix("/history/")
            out_node = output_nodes.get(prompt_id, "3")
            return httpx.Response(
                200,
                json={
                    prompt_id: {
                        "status": {"status_str": "success", "completed": True},
                        "outputs": {
                            out_node: {
                                "images": [
                                    {
                                        "filename": "golden_out.png",
                                        "subfolder": "",
                                        "type": "output",
                                    }
                                ]
                            }
                        },
                    }
                },
            )
        if path == "/view":
            return httpx.Response(200, content=output_png, headers={"content-type": "image/png"})
        if path == "/queue":
            return httpx.Response(200, json={"queue_running": [], "queue_pending": []})
        return httpx.Response(404, json={"error": f"Unexpected mock ComfyUI path: {path}"})

    return handler


_REAL_HTTPX_CLIENT = httpx.Client


def _make_probe_client(
    *_args: Any, base_url: str = "http://probe.test", **kwargs: Any
) -> httpx.Client:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/models"):
            return httpx.Response(200, json={"data": [{"id": "golden-vision-model"}]})
        return httpx.Response(200, json={"status": "ok"})

    kwargs.pop("transport", None)
    return _REAL_HTTPX_CLIENT(
        base_url=base_url,
        transport=httpx.MockTransport(handler),
        headers=kwargs.get("headers"),
        timeout=kwargs.get("timeout"),
        follow_redirects=kwargs.get("follow_redirects", False),
    )


def _copy_sample_media(destination: Path, source: Path = SAMPLE_MEDIA_DIR) -> Path:
    """Copy ``sample_media/`` with LF text sidecars and deterministic mtimes."""
    shutil.copytree(source, destination)
    for item in sorted(destination.rglob("*")):
        if not item.is_file():
            continue
        if _is_sidecar(item):
            raw = item.read_bytes()
            normalized = raw.replace(b"\r\n", b"\n")
            if normalized != raw:
                item.write_bytes(normalized)
        rel = item.relative_to(destination).as_posix()
        mtime_us = SAMPLE_MTIME_US.get(rel)
        mtime_ns = mtime_us * 1000 if mtime_us is not None else DEFAULT_FILE_MTIME_NS
        os.utime(item, ns=(mtime_ns, mtime_ns))
    return destination


def _build_extras_folder(destination: Path) -> Path:
    """Creates tiny deterministic fixtures for routes needing GIF, model, or PNG workflow."""
    destination.mkdir(parents=True, exist_ok=True)
    write_gif(destination, "loop.gif", frames=4, width=64, height=48, duration_ms=100)
    write_safetensors(
        destination,
        "adapter.safetensors",
        tensors={"lora_unet.weight": ("F16", [4, 4]), "lora_unet.bias": ("F32", [4])},
        metadata={"ss_network_dim": "16", "ss_base_model_version": "sdxl"},
    )
    prompt = json.dumps(
        {
            "1": {
                "class_type": "CLIPTextEncode",
                "inputs": {"text": "golden sunrise over mountain lake"},
            },
            "2": {
                "class_type": "KSampler",
                "inputs": {"seed": 42, "steps": 20, "cfg": 7.0, "positive": ["1", 0]},
            },
            "9": {
                "class_type": "SaveImage",
                "inputs": {"images": ["2", 0], "filename_prefix": "golden"},
            },
        }
    )
    workflow = json.dumps(
        {
            "version": 0.4,
            "nodes": [
                {"id": 1, "type": "CLIPTextEncode"},
                {"id": 2, "type": "KSampler"},
                {"id": 9, "type": "SaveImage"},
            ],
            "links": [],
            "extra": {"ds": {}},
        }
    )
    write_media(
        destination,
        "workflow.png",
        width=64,
        height=48,
        text_chunks={"prompt": prompt, "workflow": workflow},
    )
    for item in sorted(destination.rglob("*")):
        if item.is_file():
            os.utime(item, ns=(DEFAULT_FILE_MTIME_NS, DEFAULT_FILE_MTIME_NS))
    return destination


def _copy_tracked_comfy_workflows(destination: Path) -> Path:
    """Isolate presets to the tracked examples so local user workflows never leak."""
    destination.mkdir(parents=True, exist_ok=True)
    for preset in sorted(DEFAULT_WORKFLOWS_DIR.glob("example_*.json")):
        target = destination / preset.name
        target.write_bytes(preset.read_bytes().replace(b"\r\n", b"\n"))
        os.utime(target, ns=(DEFAULT_FILE_MTIME_NS, DEFAULT_FILE_MTIME_NS))
    return destination


def _query(endpoint: str, /, **params: Any) -> str:
    pairs: list[tuple[str, str]] = []
    for key, value in params.items():
        if value is None:
            continue
        if isinstance(value, (list, tuple)):
            for item in value:
                pairs.append((key, str(item)))
        elif isinstance(value, bool):
            pairs.append((key, "true" if value else "false"))
        else:
            pairs.append((key, str(value)))
    return f"{endpoint}?{urlencode(pairs)}" if pairs else endpoint


def _normalize_gallery_created_at(value: Any, *, platform_name: str | None = None) -> str:
    """Validate ``GalleryItem.created_at`` per OS (birthtime is unavailable on Linux ext4/tmpfs)."""
    plat = os.name if platform_name is None else platform_name
    if plat == "nt":
        if not (isinstance(value, str) and _ISO_TIMESTAMP_RE.match(value)):
            raise AssertionError(f"Expected ISO created_at timestamp on Windows, got {value!r}")
    elif value is not None and not (isinstance(value, str) and _ISO_TIMESTAMP_RE.match(value)):
        raise AssertionError(f"Expected None or ISO created_at on POSIX, got {value!r}")
    return "<created_at>"


def _assert_video_auto_adjust_within_tolerance(
    actual_entry: dict[str, Any],
    expected_entry: dict[str, Any],
    *,
    tolerance: float = VIDEO_AUTO_ADJUST_TOLERANCE,
) -> None:
    """Compare video auto-adjust suggestions within a stated cross-platform decode tolerance."""
    if actual_entry.get("status") != expected_entry.get("status"):
        raise AssertionError(
            f"{_VIDEO_AUTO_ADJUST_ROUTE} status mismatch: "
            f"{actual_entry.get('status')} != {expected_entry.get('status')}"
        )
    actual_body = actual_entry.get("body")
    expected_body = expected_entry.get("body")
    if not isinstance(actual_body, dict) or not isinstance(expected_body, dict):
        raise AssertionError(f"{_VIDEO_AUTO_ADJUST_ROUTE} body must be a JSON object")
    if set(actual_body) != {"suggestion"} or set(expected_body) != {"suggestion"}:
        raise AssertionError(
            f"{_VIDEO_AUTO_ADJUST_ROUTE} unexpected body keys: {sorted(actual_body)}"
        )
    actual_sugg = actual_body["suggestion"]
    expected_sugg = expected_body["suggestion"]
    if not isinstance(actual_sugg, dict) or not isinstance(expected_sugg, dict):
        raise AssertionError(f"{_VIDEO_AUTO_ADJUST_ROUTE} suggestion must be a JSON object")
    if set(actual_sugg) != set(expected_sugg):
        raise AssertionError(
            f"{_VIDEO_AUTO_ADJUST_ROUTE} suggestion keys differ: "
            f"{sorted(actual_sugg)} != {sorted(expected_sugg)}"
        )
    for field in sorted(expected_sugg):
        got = actual_sugg[field]
        want = expected_sugg[field]
        if isinstance(got, bool) or not isinstance(got, (int, float)):
            raise AssertionError(f"{_VIDEO_AUTO_ADJUST_ROUTE} {field!r} not numeric: {got!r}")
        if not (-1.0 <= float(got) <= 1.0):
            raise AssertionError(
                f"{_VIDEO_AUTO_ADJUST_ROUTE} {field!r} out of [-1.0, 1.0]: {got!r}"
            )
        if abs(float(got) - float(want)) > tolerance + 1e-9:
            raise AssertionError(
                f"{_VIDEO_AUTO_ADJUST_ROUTE} {field!r} drift exceeds {tolerance}: "
                f"got={got!r}, expected={want!r}"
            )


class Normalizer:
    """Normalizes paths, timestamps, volatile IDs, and hardware fields deterministically."""

    def __init__(self, path_aliases: dict[str, Path]) -> None:
        entries: list[tuple[str, str]] = []
        for alias, raw_path in path_aliases.items():
            resolved = raw_path.resolve()
            variants = {str(raw_path), str(resolved), raw_path.as_posix(), resolved.as_posix()}
            for variant in variants:
                trimmed = variant.rstrip("\\/")
                if trimmed:
                    entries.append((trimmed, alias))
        # Longest paths first so nested folders replace before their parents.
        entries.sort(key=lambda pair: len(pair[0]), reverse=True)
        self._path_entries = entries
        self._id_maps: dict[str, dict[str, str]] = {}

    def map_id(self, namespace: str, raw: Any) -> str:
        bucket = self._id_maps.setdefault(namespace, {})
        key = str(raw)
        if key not in bucket:
            bucket[key] = f"<{namespace}-{len(bucket) + 1}>"
        return bucket[key]

    def normalize_string(self, text: str) -> str:
        result = text
        replaced = False
        for prefix, alias in self._path_entries:
            if os.name == "nt":
                pattern = re.compile(re.escape(prefix), re.IGNORECASE)
                if pattern.search(result):
                    result = pattern.sub(lambda _m, a=alias: a, result)
                    replaced = True
            elif prefix in result:
                result = result.replace(prefix, alias)
                replaced = True
        if replaced:
            # Normalize Windows path separators following any replaced path alias.
            result = re.sub(
                r"(<[a-z-]+>)([^\s\"',;)]*)",
                lambda match: match.group(1) + match.group(2).replace("\\", "/"),
                result,
            )
        return result

    def normalize(
        self,
        value: Any,
        *,
        key: str | None = None,
        id_namespace: str | None = None,
        normalize_rendered_size: bool = False,
        normalize_modified_us: bool = False,
        normalize_vp_ids: bool = False,
        normalize_caption_revision: bool = False,
    ) -> Any:
        if value is None:
            return None
        if isinstance(value, bool):
            return value
        if isinstance(value, int):
            if key == "modified_us" and normalize_modified_us:
                return "<modified-us>"
            if key == "size" and normalize_rendered_size:
                return "<rendered-size>"
            if key == "revision" and id_namespace in {"job", "jobs"}:
                return "<job-revision>"
            if key == "revision" and id_namespace == "watermark":
                return "<watermark-revision>"
            if key == "revision" and id_namespace == "folder":
                return "<folder-revision>"
            if key == "id" and id_namespace == "notification":
                return self.map_id("notification-id", value)
            return value
        if isinstance(value, float):
            return value
        if isinstance(value, str):
            if normalize_caption_revision and (
                key == "caption_revision" or (key == "revision" and _HEX_16_RE.match(value))
            ):
                if not _HEX_16_RE.match(value):
                    raise AssertionError(f"Expected 16-char hex caption_revision, got {value!r}")
                return self.map_id("caption-revision", value)
            if key in _TIMESTAMP_KEYS and _ISO_TIMESTAMP_RE.match(value):
                return "<timestamp>"
            if key in {"job_id", "locking_job_id"}:
                return self.map_id("job-id", value)
            if key == "id" and id_namespace in {
                "job",
                "export",
                "grade",
                "version",
                "workflow-run",
            }:
                return self.map_id(f"{id_namespace}-id", value)
            if (
                normalize_vp_ids
                and key in {"id", "track_id", "source_id", "initial_source_id"}
                and _HEX_12_RE.match(value)
                and value not in STATIC_VIDEO_PROJECT_IDS
            ):
                return self.map_id("vp-id", value)
            if key == "prompt_id" and value.startswith("golden-prompt-"):
                return value
            if _UUID_RE.match(value):
                return self.map_id("uuid", value)
            if key == "id" and _HEX_32_RE.match(value):
                return self.map_id("hex-id", value)
            return self.normalize_string(value)
        if isinstance(value, list):
            return [
                self.normalize(
                    item,
                    key=key,
                    id_namespace=id_namespace,
                    normalize_rendered_size=normalize_rendered_size,
                    normalize_modified_us=normalize_modified_us,
                    normalize_vp_ids=normalize_vp_ids,
                    normalize_caption_revision=normalize_caption_revision,
                )
                for item in value
            ]
        if isinstance(value, dict):
            return self._normalize_dict(
                value,
                id_namespace=id_namespace,
                normalize_rendered_size=normalize_rendered_size,
                normalize_modified_us=normalize_modified_us,
                normalize_vp_ids=normalize_vp_ids,
                normalize_caption_revision=normalize_caption_revision,
            )
        return value

    def _normalize_dict(
        self,
        mapping: dict[str, Any],
        *,
        id_namespace: str | None,
        normalize_rendered_size: bool,
        normalize_modified_us: bool,
        normalize_vp_ids: bool,
        normalize_caption_revision: bool,
    ) -> dict[str, Any]:
        is_gallery_item = "media_type" in mapping and "modified_at" in mapping
        out: dict[str, Any] = {}
        for k, v in mapping.items():
            norm_k = self.normalize_string(k)
            if is_gallery_item and k == "created_at":
                out[norm_k] = _normalize_gallery_created_at(v)
                continue
            if k == "breadcrumbs" and isinstance(v, list):
                leaf = v[-1] if v else {}
                out[norm_k] = [
                    {"name": "<ancestor>", "path": "<ancestor-path>"},
                    {
                        "name": leaf.get("name", ""),
                        "path": self.normalize_string(str(leaf.get("path", ""))),
                    },
                ]
                continue
            child_ns = id_namespace
            if k == "jobs":
                child_ns = "job"
            elif k == "workflow_run":
                child_ns = "workflow-run"
            elif k == "notifications":
                child_ns = "notification"
            elif k == "exports":
                child_ns = "export"
            elif k == "grades":
                child_ns = "grade"
            elif k == "versions":
                child_ns = "version"
            child_rendered_size = normalize_rendered_size or (
                k == "published" and isinstance(v, dict)
            )
            child_modified_us = normalize_modified_us or (k == "published" and isinstance(v, dict))
            out[norm_k] = self.normalize(
                v,
                key=k,
                id_namespace=child_ns,
                normalize_rendered_size=child_rendered_size,
                normalize_modified_us=child_modified_us,
                normalize_vp_ids=normalize_vp_ids,
                normalize_caption_revision=normalize_caption_revision,
            )
        return out


def _is_sidecar(path: Path) -> bool:
    return path.name in _SIDECAR_FILENAMES or path.suffix.lower() in _SIDECAR_EXTENSIONS


def _canonical_sidecar_bytes(path: Path, normalizer: Normalizer) -> bytes:
    """Reads and normalizes volatile timestamps/paths in a sidecar before hashing."""
    raw = path.read_bytes().replace(b"\r\n", b"\n")
    name = path.name.lower()
    if name.endswith(".issue.json"):
        data = json.loads(raw.decode("utf-8-sig"))
        if isinstance(data, dict):
            checked = data.get("checked")
            if isinstance(checked, dict):
                for source, rev in list(checked.items()):
                    if isinstance(rev, str):
                        if not _HEX_16_RE.match(rev):
                            raise AssertionError(
                                f"Expected 16-char hex issue revision for {source!r}, got {rev!r}"
                            )
                        checked[source] = "<caption_revision>"
            for rev_key in ("caption_revision", "revision"):
                rev = data.get(rev_key)
                if isinstance(rev, str):
                    if not _HEX_16_RE.match(rev):
                        raise AssertionError(f"Expected 16-char hex {rev_key}, got {rev!r}")
                    data[rev_key] = "<caption_revision>"
        normalized = normalizer.normalize(data)
        return (json.dumps(normalized, indent=2, sort_keys=True) + "\n").encode("utf-8")
    if name.endswith(".edit.json"):
        data = json.loads(raw.decode("utf-8-sig"))
        if isinstance(data, dict) and isinstance(data.get("published"), dict):
            published = data["published"]
            assert isinstance(published.get("size"), int) and published["size"] > 0
            assert isinstance(published.get("modified_us"), int) and published["modified_us"] > 0
            published["size"] = "<rendered-size>"
            published["modified_us"] = "<modified-us>"
        normalized = normalizer.normalize(data)
        return (json.dumps(normalized, indent=2, sort_keys=True) + "\n").encode("utf-8")
    if name.endswith(".quality.json"):
        data = json.loads(raw.decode("utf-8-sig"))
        if isinstance(data, dict) and isinstance(data.get("checked"), dict):
            checked = data["checked"]
            if "mtime_ns" in checked:
                assert isinstance(checked["mtime_ns"], int)
                checked["mtime_ns"] = "<mtime-ns>"
        normalized = normalizer.normalize(data)
        return (json.dumps(normalized, indent=2, sort_keys=True) + "\n").encode("utf-8")
    if name.endswith(".comfy.json"):
        data = json.loads(raw.decode("utf-8-sig"))
        normalized = normalizer.normalize(data)
        return (json.dumps(normalized, indent=2, sort_keys=True) + "\n").encode("utf-8")
    if name.endswith(".video-project.json"):
        data = json.loads(raw.decode("utf-8-sig"))
        normalized = normalizer.normalize(data, normalize_modified_us=True, normalize_vp_ids=True)
        return (json.dumps(normalized, indent=2, sort_keys=True) + "\n").encode("utf-8")
    text = normalizer.normalize_string(raw.decode("utf-8-sig"))
    return text.encode("utf-8")


def snapshot_folder(folder: Path, normalizer: Normalizer) -> dict[str, Any]:
    """Captures sorted relative POSIX file names and normalized SHA-256 hashes of sidecars."""
    files: list[str] = []
    sidecars: dict[str, str] = {}
    for entry in sorted(folder.rglob("*"), key=lambda p: p.relative_to(folder).as_posix()):
        if not entry.is_file():
            continue
        rel = entry.relative_to(folder).as_posix()
        files.append(rel)
        if _is_sidecar(entry):
            digest = hashlib.sha256(_canonical_sidecar_bytes(entry, normalizer)).hexdigest()
            sidecars[rel] = digest
    return {"files": files, "sidecars": sidecars}


def _describe_binary_image(response: httpx2.Response) -> dict[str, Any]:
    image = Image.open(io.BytesIO(response.content))
    return {
        "status": response.status_code,
        "content_type": response.headers.get("content-type", ""),
        "image_format": image.format,
        "width": image.width,
        "height": image.height,
    }


def _describe_exact_binary(response: httpx2.Response) -> dict[str, Any]:
    return {
        "status": response.status_code,
        "content_type": response.headers.get("content-type", ""),
        "byte_length": len(response.content),
        "sha256": hashlib.sha256(response.content).hexdigest(),
    }


def _normalize_system_specs(body: dict[str, Any]) -> dict[str, Any]:
    """Locks exact key set while replacing machine-dependent sensor values."""
    expected_types: dict[str, tuple[type, ...]] = {
        "cpu_name": (str,),
        "cpu_cores": (int,),
        "cpu_load_percent": (float, int, type(None)),
        "cpu_temperature_celsius": (float, int, type(None)),
        "cpu_power_watts": (float, int, type(None)),
        "memory_total_bytes": (int,),
        "memory_used_bytes": (int,),
        "gpu_name": (str, type(None)),
        "gpu_memory_bytes": (int, type(None)),
        "gpu_memory_used_bytes": (int, type(None)),
        "gpu_load_percent": (float, int, type(None)),
        "gpu_temperature_celsius": (float, int, type(None)),
        "gpu_power_watts": (float, int, type(None)),
        "gpu_power_limit_watts": (float, int, type(None)),
        "gpu_fan_percent": (float, int, type(None)),
        "gpu_available": (bool,),
    }
    normalized: dict[str, Any] = {}
    for key in sorted(body):
        value = body[key]
        if key in expected_types:
            assert isinstance(value, expected_types[key]), f"{key}: {type(value)}"
        normalized[key] = f"<{key}>"
    return normalized


def _normalize_system_performance(body: dict[str, Any]) -> dict[str, Any]:
    assert isinstance(body.get("cpu_threads"), int) and body["cpu_threads"] > 0
    assert isinstance(body.get("cpu_core_load_percents"), list)
    disks = body.get("disks")
    assert isinstance(disks, list)
    disk_keys = sorted(disks[0].keys()) if disks else []
    for disk in disks:
        assert sorted(disk.keys()) == [
            "filesystem",
            "mountpoint",
            "name",
            "total_bytes",
            "used_bytes",
        ]
    normalized: dict[str, Any] = {key: f"<{key}>" for key in sorted(body)}
    normalized["disks_item_keys"] = (
        disk_keys
        if disk_keys
        else ["filesystem", "mountpoint", "name", "total_bytes", "used_bytes"]
    )
    return normalized


def _normalize_about(body: dict[str, Any], normalizer: Normalizer) -> dict[str, Any]:
    assert isinstance(body.get("version"), str) and body["version"]
    assert isinstance(body.get("python_version"), str) and body["python_version"]
    assert isinstance(body.get("platform"), str) and body["platform"]
    return {
        "version": "<version>",
        "python_version": "<python-version>",
        "platform": "<platform>",
        "ffmpeg_path": "<ffmpeg-path>" if body.get("ffmpeg_path") else None,
        "ffmpeg_source": "<ffmpeg-source>" if body.get("ffmpeg_source") else None,
        "env_file": normalizer.normalize_string(body["env_file"]) if body.get("env_file") else None,
        "database_path": normalizer.normalize_string(str(body.get("database_path", ""))),
        "thumbnail_cache_dir": normalizer.normalize_string(
            str(body.get("thumbnail_cache_dir", ""))
        ),
        "workflows_dir": normalizer.normalize_string(str(body.get("workflows_dir", ""))),
        "watermark_image_path": normalizer.normalize_string(
            str(body.get("watermark_image_path", ""))
        ),
    }


def _wait_for_export(folder: Path, export_id: str, timeout: float = 30.0) -> dict[str, Any]:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        response = client.get(_query("/api/video-projects/exports", folder=folder))
        assert response.status_code == 200, response.text
        for entry in response.json()["exports"]:
            if entry["id"] == export_id and entry["status"] != "running":
                return entry
        time.sleep(0.05)
    raise TimeoutError(f"Export {export_id} did not finish within {timeout}s")


def _normalize_export_state(body: dict[str, Any], normalizer: Normalizer) -> dict[str, Any]:
    normalized = normalizer.normalize(body, id_namespace="export")
    # Encoder loudness and true-peak readings can differ slightly across FFmpeg builds.
    if isinstance(normalized.get("loudness_lufs"), (int, float)):
        normalized["loudness_lufs"] = "<loudness-lufs>"
    if isinstance(normalized.get("true_peak_db"), (int, float)):
        normalized["true_peak_db"] = "<true-peak-db>"
    if (
        isinstance(normalized.get("seconds"), (int, float))
        and normalized.get("status") == "running"
    ):
        normalized["seconds"] = "<progress-seconds>"
    return normalized


@contextmanager
def _isolated_golden_environment() -> Generator[dict[str, Path]]:
    """Fresh temp DB, caches, tracked workflows, and mocked external clients."""
    with tempfile.TemporaryDirectory(prefix="dataforge-golden-") as raw_root:
        temp_root = Path(raw_root).resolve()
        data_dir = temp_root / "data"
        thumb_cache = temp_root / "thumbs"
        workflows_dir = _copy_tracked_comfy_workflows(temp_root / "comfy_workflows")
        dataset = _copy_sample_media(temp_root / "dataset")
        extras = _build_extras_folder(temp_root / "extras")
        target = temp_root / "target"
        target.mkdir(parents=True, exist_ok=True)
        data_dir.mkdir(parents=True, exist_ok=True)
        thumb_cache.mkdir(parents=True, exist_ok=True)
        db_path = data_dir / "golden.db"

        cleared_env = {rule.env_var: "" for rule in app_settings._RULES.values()}
        env_updates = {
            **cleared_env,
            "DATAFORGE_DISABLE_DOTENV": "1",
            "DATAFORGE_DATA_DIR": str(data_dir),
            "DATAFORGE_DB_PATH": str(db_path),
            "DATAFORGE_THUMBNAIL_CACHE": str(thumb_cache),
            "COMFY_WORKFLOWS_DIR": str(workflows_dir),
        }

        comfy_handler = _make_comfy_handler()

        def comfy_factory(_timeout: float, **_kw: Any) -> httpx.Client:
            return mock_comfy_client(comfy_handler)

        fizgig_job = ExternalJobResponse(
            provider="fizgig",
            id="run:golden",
            name="sample_lora",
            status="running",
            step=25,
            total_steps=100,
            loss=0.085,
            dataset_folder=str(dataset),
            dataset_folder_name="dataset",
        )
        fizgig_trainer = fake_trainer("fizgig", jobs=[fizgig_job])
        fizgig_trainer.list_samples.return_value = TrainingSamplesResponse(
            samples=[
                TrainingSample(
                    path=str(dataset / "city_night.jpg"),
                    name="city_night.jpg",
                    prompt="golden skyline at dusk",
                )
            ],
            unit="step",
            position=25,
            available=True,
        )
        fizgig_trainer.loss_history.return_value = TrainingLossResponse(
            points=[
                TrainingLossPoint(step=10, loss=0.14),
                TrainingLossPoint(step=25, loss=0.085),
            ],
            available=True,
        )
        fizgig_trainer.stop_job.return_value = ExternalJobStopResponse(
            success=True, message="Job stopped."
        )
        ai_toolkit_trainer = fake_trainer("ai_toolkit", available=False)

        served = ServedModel("golden-vision-model", ("off", "low", "high"))

        with ExitStack() as stack:
            stack.enter_context(patch.dict(os.environ, env_updates))
            test_ctx = create_test_context(db_path=db_path)
            previous_ctx = app.state.context
            app.state.context = test_ctx
            init_notifications_table(test_ctx.db)
            delete_all_notifications(test_ctx.db)
            reset_job_manager(test_ctx.engine)
            forget_saved_settings(test_ctx.settings)
            test_ctx.settings.load()
            automation_settings.forget_folder_settings(test_ctx.db)
            gallery_display_settings.forget_folder_views(test_ctx.db)
            test_ctx.events.clear_subscribers()
            test_ctx.watch.clear()
            test_ctx.snapshots.clear()
            test_ctx.training.reset_snapshot()
            test_ctx.service_status.invalidate()
            clear_direct_runs(test_ctx.engine)

            stack.enter_context(
                patch("dataforge.platform.comfy.client.open_comfy_client", comfy_factory)
            )
            stack.enter_context(patch.object(comfy_loras, "open_comfy_client", comfy_factory))
            stack.enter_context(
                patch("dataforge.app.api.image_fills.open_comfy_client", comfy_factory)
            )
            stack.enter_context(
                patch("dataforge.modules.editing.fill.operations.open_comfy_client", comfy_factory)
            )
            stack.enter_context(
                patch(
                    "dataforge.modules.generation.operations.process.open_comfy_client",
                    comfy_factory,
                )
            )
            stack.enter_context(
                patch(
                    "dataforge.modules.generation.operations.generate.open_comfy_client",
                    comfy_factory,
                )
            )
            stack.enter_context(
                patch("dataforge.app.service_status.read_served_model", return_value=served)
            )
            stack.enter_context(
                patch(
                    "dataforge.platform.model_server.served_model.read_served_model",
                    return_value=served,
                )
            )
            stack.enter_context(patch("dataforge.app.api.folders.open_folder_in_file_manager"))
            stack.enter_context(patch("dataforge.app.api.media_files.open_file_in_default_viewer"))
            stack.enter_context(
                trainers_replaced(
                    ai_toolkit_trainer,
                    fizgig_trainer,
                    service=get_default_context().training,
                )
            )

            try:
                yield {
                    "temp_root": temp_root,
                    "data_dir": data_dir,
                    "thumb_cache": thumb_cache,
                    "workflows_dir": workflows_dir,
                    "dataset": dataset,
                    "extras": extras,
                    "target": target,
                }
            finally:
                watermark_image_path().unlink(missing_ok=True)
                reset_job_manager(test_ctx.engine)
                test_ctx.events.clear_subscribers()
                test_ctx.watch.clear()
                test_ctx.snapshots.clear()
                test_ctx.training.reset_snapshot()
                clear_direct_runs(test_ctx.engine)
                test_ctx.db.close_all_connections()
                app.state.context = previous_ctx


def _make_normalizer(paths: dict[str, Path]) -> Normalizer:
    return Normalizer(
        {
            "<dataset>": paths["dataset"],
            "<extras>": paths["extras"],
            "<target>": paths["target"],
            "<workflows-dir>": paths["workflows_dir"],
            "<thumbnail-cache>": paths["thumb_cache"],
            "<data-dir>": paths["data_dir"],
            "<temp-root>": paths["temp_root"],
            "<repo-root>": REPO_ROOT,
            "<home>": Path.home(),
        }
    )


def _assert_no_machine_leaks(serialized: str, paths: dict[str, Path]) -> None:
    """Ensures golden output contains no temp paths, repo paths, home paths, or username."""
    lower = serialized.lower()
    if "dataforge-golden-" in lower:
        raise AssertionError("Temporary golden folder prefix leaked into golden output")
    forbidden = {
        str(paths["temp_root"]),
        paths["temp_root"].as_posix(),
        str(Path(tempfile.gettempdir())),
        Path(tempfile.gettempdir()).as_posix(),
        str(REPO_ROOT),
        REPO_ROOT.as_posix(),
        str(Path.home()),
        Path.home().as_posix(),
    }
    for token in forbidden:
        if not token or len(token) <= 3:
            continue
        candidates = (token.lower(), json.dumps(token)[1:-1].lower())
        if any(candidate in lower for candidate in candidates):
            raise AssertionError(f"Machine-specific path leaked into golden output: {token!r}")
    user = getpass.getuser()
    if user and len(user) >= 4:
        pattern = re.compile(
            rf"(?:[\\/]+|users[\\/]+|home[\\/]+){re.escape(user)}(?:[\\/]+|$)",
            re.I,
        )
        if pattern.search(serialized):
            raise AssertionError(f"Machine username path leaked into golden output: {user!r}")


def _fake_vision_context(reply: str) -> Any:
    @contextmanager
    def _open_client(*_args: Any, **_kwargs: Any) -> Generator[FakeChatClient]:
        fake = FakeChatClient(reply)
        try:
            yield fake
        finally:
            fake.close()

    return patch("dataforge.platform.model_server.served_model.model_client", _open_client)


@unittest.skipUnless(ffmpeg_path(), "ffmpeg is required for golden API tests")
class GoldenApiTests(unittest.TestCase):
    maxDiff = None

    def _compare_golden(
        self, filename: str, actual: dict[str, Any], paths: dict[str, Path]
    ) -> None:
        serialized = json.dumps(actual, indent=2, sort_keys=True) + "\n"
        _assert_no_machine_leaks(serialized, paths)
        golden_path = GOLDEN_DIR / filename
        if UPDATE_GOLDEN:
            golden_path.parent.mkdir(parents=True, exist_ok=True)
            golden_path.write_text(serialized, encoding="utf-8", newline="\n")
            return
        if not golden_path.is_file():
            self.fail(
                f"Missing golden file {golden_path}. Run with UPDATE_GOLDEN=1 to generate it."
            )
        expected = json.loads(golden_path.read_text(encoding="utf-8"))
        if filename == "read_routes.json" and _VIDEO_AUTO_ADJUST_ROUTE in expected:
            self.assertIn(_VIDEO_AUTO_ADJUST_ROUTE, actual)
            _assert_video_auto_adjust_within_tolerance(
                actual[_VIDEO_AUTO_ADJUST_ROUTE], expected[_VIDEO_AUTO_ADJUST_ROUTE]
            )
            actual = {**actual, _VIDEO_AUTO_ADJUST_ROUTE: "<verified-within-tolerance>"}
            expected = {**expected, _VIDEO_AUTO_ADJUST_ROUTE: "<verified-within-tolerance>"}
        self.assertEqual(actual, expected)

    def _json_entry(
        self,
        response: httpx2.Response,
        normalizer: Normalizer,
        *,
        id_namespace: str | None = None,
        normalize_rendered_size: bool = False,
        normalize_modified_us: bool = False,
        normalize_vp_ids: bool = False,
        normalize_caption_revision: bool = False,
    ) -> dict[str, Any]:
        body: Any = None if response.status_code == 204 else response.json()
        return {
            "status": response.status_code,
            "body": normalizer.normalize(
                body,
                id_namespace=id_namespace,
                normalize_rendered_size=normalize_rendered_size,
                normalize_modified_us=normalize_modified_us,
                normalize_vp_ids=normalize_vp_ids,
                normalize_caption_revision=normalize_caption_revision,
            ),
        }

    def test_read_routes_match_golden(self) -> None:
        refused_requests.clear()
        covered_gets: set[str] = set()
        results: dict[str, Any] = {}

        with _isolated_golden_environment() as paths:
            norm = _make_normalizer(paths)
            dataset = paths["dataset"]
            extras = paths["extras"]
            target = paths["target"]

            def get(template: str, url: str) -> httpx2.Response:
                covered_gets.add(template)
                return client.get(url)

            # Health & system
            results["GET /api/health"] = self._json_entry(get("/api/health", "/api/health"), norm)
            results["GET /api/operations/catalog"] = self._json_entry(
                get("/api/operations/catalog", "/api/operations/catalog"), norm
            )

            specs_resp = get("/api/system/specs", "/api/system/specs")
            results["GET /api/system/specs"] = {
                "status": specs_resp.status_code,
                "body": _normalize_system_specs(specs_resp.json()),
            }

            perf_resp = get("/api/system/performance", "/api/system/performance")
            results["GET /api/system/performance"] = {
                "status": perf_resp.status_code,
                "body": _normalize_system_performance(perf_resp.json()),
            }

            results["GET /api/system/vision-llm"] = self._json_entry(
                get("/api/system/vision-llm", "/api/system/vision-llm"), norm
            )

            about_resp = get("/api/system/about", "/api/system/about")
            results["GET /api/system/about"] = {
                "status": about_resp.status_code,
                "body": _normalize_about(about_resp.json(), norm),
            }

            # Folders & listings (before thumbnail generation so dominant_color stays clean)
            roots_resp = get("/api/folders/roots", "/api/folders/roots")
            roots_body = roots_resp.json()
            self.assertIsInstance(roots_body["home"], str)
            self.assertTrue(roots_body["roots"])
            results["GET /api/folders/roots"] = {
                "status": roots_resp.status_code,
                "body": {"home": "<home>", "roots": ["<root>"]},
            }

            results["GET /api/folders/trash"] = self._json_entry(
                get("/api/folders/trash", _query("/api/folders/trash", path=dataset)), norm
            )
            results["GET /api/folders/children"] = self._json_entry(
                get("/api/folders/children", _query("/api/folders/children", path=dataset)), norm
            )
            results["GET /api/folders/favorites"] = self._json_entry(
                get("/api/folders/favorites", "/api/folders/favorites"), norm
            )

            contents_resp = get(
                "/api/folders/contents",
                _query("/api/folders/contents", path=dataset, tab="golden-tab"),
            )
            revision = contents_resp.json()["revision"]
            results["GET /api/folders/contents"] = self._json_entry(
                contents_resp, norm, id_namespace="folder"
            )

            results["GET /api/folders/changes (unchanged)"] = self._json_entry(
                get(
                    "/api/folders/changes",
                    _query(
                        "/api/folders/changes",
                        path=dataset,
                        since=revision,
                        tab="golden-tab",
                    ),
                ),
                norm,
                id_namespace="folder",
            )
            results["GET /api/folders/changes (unknown)"] = self._json_entry(
                get(
                    "/api/folders/changes",
                    _query(
                        "/api/folders/changes",
                        path=dataset,
                        since=999999999,
                        tab="golden-tab",
                    ),
                ),
                norm,
                id_namespace="folder",
            )
            results["GET /api/folders/subfolder-stats"] = self._json_entry(
                get(
                    "/api/folders/subfolder-stats",
                    _query("/api/folders/subfolder-stats", path=dataset, cover="oldest"),
                ),
                norm,
            )
            results["GET /api/folders/counts"] = self._json_entry(
                get(
                    "/api/folders/counts",
                    _query("/api/folders/counts", path=[dataset, dataset / "staging"]),
                ),
                norm,
            )
            results["GET /api/folder-instructions"] = self._json_entry(
                get("/api/folder-instructions", _query("/api/folder-instructions", path=dataset)),
                norm,
            )
            results["GET /api/duplicates"] = self._json_entry(
                get("/api/duplicates", _query("/api/duplicates", folder=dataset)), norm
            )
            results["GET /api/stars/contents"] = self._json_entry(
                get("/api/stars/contents", "/api/stars/contents"), norm
            )

            # Captions & embedded ComfyUI workflows
            results["GET /api/caption (txt)"] = self._json_entry(
                get("/api/caption", _query("/api/caption", path=dataset / "city_night.jpg")), norm
            )
            results["GET /api/caption (json)"] = self._json_entry(
                get("/api/caption", _query("/api/caption", path=dataset / "sunset.jpg")), norm
            )
            results["GET /api/caption (none)"] = self._json_entry(
                get("/api/caption", _query("/api/caption", path=dataset / "no_caption.jpg")), norm
            )
            results["GET /api/caption/backup (exists)"] = self._json_entry(
                get(
                    "/api/caption/backup",
                    _query("/api/caption/backup", path=dataset / "city_night.jpg"),
                ),
                norm,
            )
            results["GET /api/caption/backup (missing)"] = self._json_entry(
                get(
                    "/api/caption/backup",
                    _query("/api/caption/backup", path=dataset / "no_caption.jpg"),
                ),
                norm,
            )
            results["GET /api/comfy-workflow (absent)"] = self._json_entry(
                get(
                    "/api/comfy-workflow",
                    _query("/api/comfy-workflow", path=dataset / "beach_rays.mp4"),
                ),
                norm,
            )
            results["GET /api/comfy-workflow (present)"] = self._json_entry(
                get(
                    "/api/comfy-workflow",
                    _query("/api/comfy-workflow", path=extras / "workflow.png"),
                ),
                norm,
            )
            results["GET /api/comfy-workflow/prompts"] = self._json_entry(
                get(
                    "/api/comfy-workflow/prompts",
                    _query("/api/comfy-workflow/prompts", path=extras / "workflow.png"),
                ),
                norm,
            )
            results["GET /api/comfy-workflow/editor"] = self._json_entry(
                get(
                    "/api/comfy-workflow/editor",
                    _query(
                        "/api/comfy-workflow/editor",
                        path=extras / "workflow.png",
                        node_id="9",
                    ),
                ),
                norm,
            )

            # Media & binary assets
            results["GET /api/media"] = _describe_exact_binary(
                get("/api/media", _query("/api/media", path=dataset / "city_night.jpg"))
            )
            missing_media = get(
                "/api/media",
                _query("/api/media", path=dataset / "missing.jpg", optional=True),
            )
            results["GET /api/media (optional missing)"] = {"status": missing_media.status_code}
            results["GET /api/thumbnail"] = _describe_binary_image(
                get(
                    "/api/thumbnail",
                    _query("/api/thumbnail", path=dataset / "city_night.jpg", w=256),
                )
            )
            results["GET /api/animation-info"] = self._json_entry(
                get("/api/animation-info", _query("/api/animation-info", path=extras / "loop.gif")),
                norm,
            )
            results["GET /api/animation-frame"] = _describe_binary_image(
                get(
                    "/api/animation-frame",
                    _query("/api/animation-frame", path=extras / "loop.gif", frame=0),
                )
            )
            results["GET /api/media/animation-to-mp4"] = self._json_entry(
                get(
                    "/api/media/animation-to-mp4",
                    _query("/api/media/animation-to-mp4", path=extras / "loop.gif"),
                ),
                norm,
            )
            results["GET /api/media/model-info"] = self._json_entry(
                get(
                    "/api/media/model-info",
                    _query("/api/media/model-info", path=extras / "adapter.safetensors"),
                ),
                norm,
            )
            results["GET /api/media/image-edit"] = self._json_entry(
                get(
                    "/api/media/image-edit",
                    _query("/api/media/image-edit", path=dataset / "city_night.jpg"),
                ),
                norm,
            )
            results["GET /api/media/video-edit"] = self._json_entry(
                get(
                    "/api/media/video-edit",
                    _query("/api/media/video-edit", path=dataset / "mountains.mp4"),
                ),
                norm,
            )
            results["GET /api/media/audio-edit"] = self._json_entry(
                get(
                    "/api/media/audio-edit",
                    _query("/api/media/audio-edit", path=dataset / "test.wav"),
                ),
                norm,
            )
            results["GET /api/media/audio-info (audio)"] = self._json_entry(
                get(
                    "/api/media/audio-info",
                    _query("/api/media/audio-info", path=dataset / "test.wav"),
                ),
                norm,
            )
            results["GET /api/media/audio-info (silent video)"] = self._json_entry(
                get(
                    "/api/media/audio-info",
                    _query("/api/media/audio-info", path=dataset / "beach_rays.mp4"),
                ),
                norm,
            )
            proxy_resp = get(
                "/api/media/audio-proxy",
                _query("/api/media/audio-proxy", path=dataset / "test.wav", pitch=2),
            )
            results["GET /api/media/audio-proxy"] = {
                "status": proxy_resp.status_code,
                "content_type": proxy_resp.headers.get("content-type", ""),
                "magic": proxy_resp.content[:4].decode("ascii", errors="replace"),
                "non_empty": len(proxy_resp.content) > 0,
            }
            results["GET /api/media/comfy-candidate"] = self._json_entry(
                get(
                    "/api/media/comfy-candidate",
                    _query("/api/media/comfy-candidate", path=dataset / "sunset.jpg"),
                ),
                norm,
            )
            results["GET /api/media/image-fill/presets"] = self._json_entry(
                get("/api/media/image-fill/presets", "/api/media/image-fill/presets"), norm
            )
            results["GET /api/media/image-fill/operation (missing)"] = self._json_entry(
                get(
                    "/api/media/image-fill/operation",
                    _query("/api/media/image-fill/operation", id="0" * 32),
                ),
                norm,
            )
            results["GET /api/media/image-fill/preview"] = _describe_binary_image(
                get(
                    "/api/media/image-fill/preview",
                    _query("/api/media/image-fill/preview", path=dataset / "city_night.jpg"),
                )
            )

            # Automation read routes
            results["GET /api/automation/watermark/image/info"] = self._json_entry(
                get("/api/automation/watermark/image/info", "/api/automation/watermark/image/info"),
                norm,
            )
            results["GET /api/automation/watermark/image (missing)"] = self._json_entry(
                get("/api/automation/watermark/image", "/api/automation/watermark/image"), norm
            )
            results["GET /api/automation/comfy-showcase/loras"] = self._json_entry(
                get("/api/automation/comfy-showcase/loras", "/api/automation/comfy-showcase/loras"),
                norm,
            )
            results["GET /api/automation/comfy-showcase/sets"] = self._json_entry(
                get("/api/automation/comfy-showcase/sets", "/api/automation/comfy-showcase/sets"),
                norm,
            )
            results["GET /api/automation/comfy-process/presets"] = self._json_entry(
                get(
                    "/api/automation/comfy-process/presets",
                    "/api/automation/comfy-process/presets",
                ),
                norm,
            )
            results["GET /api/automation/comfy-process/presets/{name}"] = self._json_entry(
                get(
                    "/api/automation/comfy-process/presets/{name}",
                    "/api/automation/comfy-process/presets/example_lanczos_2x",
                ),
                norm,
            )

            # Jobs, external jobs, notifications, workflows, events
            results["GET /api/jobs"] = self._json_entry(
                get("/api/jobs", "/api/jobs"), norm, id_namespace="jobs"
            )
            results["GET /api/jobs/folder-latest"] = self._json_entry(
                get("/api/jobs/folder-latest", _query("/api/jobs/folder-latest", path=dataset)),
                norm,
            )
            results["GET /api/jobs/{job_id} (missing)"] = self._json_entry(
                get("/api/jobs/{job_id}", "/api/jobs/missing-job"), norm
            )
            results["GET /api/jobs/{job_id}/results (missing)"] = self._json_entry(
                get("/api/jobs/{job_id}/results", "/api/jobs/missing-job/results"), norm
            )
            results["GET /api/external/jobs"] = self._json_entry(
                get("/api/external/jobs", "/api/external/jobs"), norm, id_namespace="jobs"
            )
            results["GET /api/external/{provider}/training/{name}/samples"] = self._json_entry(
                get(
                    "/api/external/{provider}/training/{name}/samples",
                    "/api/external/fizgig/training/sample_lora/samples",
                ),
                norm,
            )
            results["GET /api/external/{provider}/training/{name}/loss"] = self._json_entry(
                get(
                    "/api/external/{provider}/training/{name}/loss",
                    "/api/external/fizgig/training/sample_lora/loss",
                ),
                norm,
            )
            results["GET /api/notifications"] = self._json_entry(
                get("/api/notifications", "/api/notifications"), norm
            )
            results["GET /api/workflows"] = self._json_entry(
                get("/api/workflows", "/api/workflows"), norm
            )

            # SSE events endpoint
            covered_gets.add("/api/events")
            with patch("dataforge.app.api.events.HEARTBEAT_SECONDS", 0.01):
                with client.stream("GET", "/api/events?tab=golden-tab") as sse:
                    lines: list[str] = []
                    for line in sse.iter_lines():
                        if not line:
                            continue
                        lines.append(line)
                        if line.startswith("data: "):
                            app.state.context.events.close_streams()
                            break
                    results["GET /api/events"] = {
                        "status": sse.status_code,
                        "content_type": sse.headers.get("content-type", ""),
                        "initial_frame": lines[0],
                        "heartbeat": json.loads(lines[1].removeprefix("data: ")),
                    }
            app.state.context.events.clear_subscribers()

            # Preferences & settings
            results["GET /api/preferences/ui"] = self._json_entry(
                get("/api/preferences/ui", "/api/preferences/ui"), norm
            )
            results["GET /api/preferences/gallery-display"] = self._json_entry(
                get(
                    "/api/preferences/gallery-display",
                    _query("/api/preferences/gallery-display", path=dataset),
                ),
                norm,
            )
            results["GET /api/preferences/automation"] = self._json_entry(
                get(
                    "/api/preferences/automation",
                    _query("/api/preferences/automation", path=dataset),
                ),
                norm,
            )
            results["GET /api/preferences/remembered"] = self._json_entry(
                get("/api/preferences/remembered", "/api/preferences/remembered"), norm
            )
            results["GET /api/preferences/snippets/{book}"] = self._json_entry(
                get("/api/preferences/snippets/{book}", "/api/preferences/snippets/instructions"),
                norm,
            )
            results["GET /api/settings"] = self._json_entry(
                get("/api/settings", "/api/settings"), norm
            )
            cache_resp = get("/api/thumbnails/cache", "/api/thumbnails/cache")
            cache_body = cache_resp.json()
            self.assertIsInstance(cache_body["file_count"], int)
            self.assertIsInstance(cache_body["size_bytes"], int)
            self.assertGreaterEqual(cache_body["file_count"], 1)
            results["GET /api/thumbnails/cache"] = {
                "status": cache_resp.status_code,
                "body": {
                    "directory": norm.normalize_string(str(cache_body["directory"])),
                    "file_count": "<non-zero-int>" if cache_body["file_count"] > 0 else 0,
                    "size_bytes": "<non-zero-int>" if cache_body["size_bytes"] > 0 else 0,
                },
            }

            # Video projects read routes
            results["GET /api/video-projects/start"] = self._json_entry(
                get(
                    "/api/video-projects/start",
                    _query("/api/video-projects/start", path=dataset / "beach_rays.mp4"),
                ),
                norm,
                normalize_vp_ids=True,
            )
            results["GET /api/video-projects/new"] = self._json_entry(
                get("/api/video-projects/new", _query("/api/video-projects/new", folder=dataset)),
                norm,
                normalize_vp_ids=True,
            )
            results["GET /api/video-projects"] = self._json_entry(
                get("/api/video-projects", _query("/api/video-projects", folder=dataset)), norm
            )
            results["GET /api/video-projects/all"] = self._json_entry(
                get("/api/video-projects/all", "/api/video-projects/all"), norm
            )
            project_resp = get(
                "/api/video-projects/project",
                _query(
                    "/api/video-projects/project",
                    path=dataset / "video_project.video-project.json",
                ),
            )
            sample_project = project_resp.json()["project"]
            results["GET /api/video-projects/project"] = self._json_entry(project_resp, norm)
            results["GET /api/video-projects/versions"] = self._json_entry(
                get(
                    "/api/video-projects/versions",
                    _query("/api/video-projects/versions", project_id="dce7c8a6a5a6"),
                ),
                norm,
            )
            results["GET /api/video-projects/versions/{version_id} (missing)"] = self._json_entry(
                get(
                    "/api/video-projects/versions/{version_id}",
                    _query("/api/video-projects/versions/missing-version", folder=dataset),
                ),
                norm,
            )
            results["GET /api/video-projects/source"] = self._json_entry(
                get(
                    "/api/video-projects/source",
                    _query("/api/video-projects/source", path=dataset / "beach_rays.mp4"),
                ),
                norm,
            )
            results["GET /api/video-projects/grades"] = self._json_entry(
                get("/api/video-projects/grades", "/api/video-projects/grades"), norm
            )
            fonts_resp = get("/api/video-projects/fonts", "/api/video-projects/fonts")
            fonts_body = fonts_resp.json()
            self.assertIsInstance(fonts_body["families"], list)
            for family in fonts_body["families"]:
                self.assertIsInstance(family["family"], str)
                self.assertIsInstance(family["styles"], list)
            results["GET /api/video-projects/fonts"] = {
                "status": fonts_resp.status_code,
                "body": {"families": ["<installed-fonts>"]},
            }
            title_spec = json.dumps({"text": "Golden", "font": None})
            results["GET /api/video-projects/title"] = _describe_binary_image(
                get(
                    "/api/video-projects/title",
                    _query(
                        "/api/video-projects/title",
                        width=320,
                        height=180,
                        spec=title_spec,
                    ),
                )
            )
            results["GET /api/video-projects/filmstrip"] = _describe_binary_image(
                get(
                    "/api/video-projects/filmstrip",
                    _query(
                        "/api/video-projects/filmstrip",
                        path=dataset / "beach_rays.mp4",
                        start=0,
                        end=1,
                        count=3,
                        height=32,
                    ),
                )
            )
            results["GET /api/video-projects/waveform"] = _describe_binary_image(
                get(
                    "/api/video-projects/waveform",
                    _query(
                        "/api/video-projects/waveform",
                        path=dataset / "test.wav",
                        start=0,
                        duration=1,
                        width=256,
                        height=48,
                    ),
                )
            )
            results["GET /api/video-projects/exports"] = self._json_entry(
                get(
                    "/api/video-projects/exports",
                    _query("/api/video-projects/exports", folder=dataset),
                ),
                norm,
            )

            # Studio projects read routes
            story_path = client.put(
                "/api/studio-projects/project",
                json={"folder": str(dataset), "project": STUDIO_STORY},
            ).json()["path"]
            results["GET /api/studio-projects"] = self._json_entry(
                get("/api/studio-projects", _query("/api/studio-projects", folder=dataset)), norm
            )
            results["GET /api/studio-projects/all"] = self._json_entry(
                get("/api/studio-projects/all", "/api/studio-projects/all"), norm
            )
            results["GET /api/studio-projects/project"] = self._json_entry(
                get(
                    "/api/studio-projects/project",
                    _query("/api/studio-projects/project", path=story_path),
                ),
                norm,
            )
            results["GET /api/studio-projects/takes"] = self._json_entry(
                get(
                    "/api/studio-projects/takes",
                    _query("/api/studio-projects/takes", path=story_path),
                ),
                norm,
            )
            client.delete(_query("/api/studio-projects/project", path=story_path))

            # Read-only POST preview, analysis, and probe routes
            results["POST /api/operations/replace_captions/sample"] = self._json_entry(
                client.post(
                    _query("/api/operations/replace_captions/sample", path=dataset),
                    json={
                        "settings": {"mode": "replace", "search": "sky", "replacement": "horizon"}
                    },
                ),
                norm,
            )
            results["POST /api/operations/resize/sample"] = self._json_entry(
                client.post(
                    _query("/api/operations/resize/sample", path=dataset),
                    json={},
                ),
                norm,
            )
            results["GET /api/caption/backup/summary"] = self._json_entry(
                get(
                    "/api/caption/backup/summary",
                    _query("/api/caption/backup/summary", path=dataset),
                ),
                norm,
            )
            results["POST /api/caption/backup/compare"] = self._json_entry(
                client.post(
                    _query("/api/caption/backup/compare", path=dataset),
                    json={},
                ),
                norm,
            )
            results["GET /api/caption/backup/diff"] = self._json_entry(
                get(
                    "/api/caption/backup/diff",
                    _query("/api/caption/backup/diff", path=dataset / "sunset.jpg"),
                ),
                norm,
            )
            with _fake_vision_context(_EDIT_CAPTION_REPLY):
                results["POST /api/operations/edit_captions/sample"] = self._json_entry(
                    client.post(
                        _query("/api/operations/edit_captions/sample", path=dataset),
                        json={
                            "settings": {"instruction": "Shorten to one sentence."},
                            "paths": [str(dataset / "city_night.jpg")],
                        },
                    ),
                    norm,
                )
            results["POST /api/automation/comfy-process/map"] = self._json_entry(
                client.post(
                    "/api/automation/comfy-process/map",
                    json={"preset": "example_lanczos_2x"},
                ),
                norm,
            )
            results["POST /api/files/import/preview"] = self._json_entry(
                client.post(
                    _query("/api/files/import/preview", path=dataset),
                    json={"filenames": ["city_night.jpg", "brand_new.png", "notes.md"]},
                ),
                norm,
            )
            results["POST /api/media/move/preview"] = self._json_entry(
                client.post(
                    _query("/api/media/move/preview", destination=target),
                    json={"paths": [str(dataset / "city_night.jpg")]},
                ),
                norm,
            )
            results["POST /api/media/copy/preview"] = self._json_entry(
                client.post(
                    _query("/api/media/copy/preview", destination=target),
                    json={"paths": [str(dataset / "city_night.jpg")]},
                ),
                norm,
            )
            results["POST /api/media/image-edit/auto"] = self._json_entry(
                client.post(
                    _query("/api/media/image-edit/auto", path=dataset / "city_night.jpg"),
                    json={},
                ),
                norm,
            )
            results["POST /api/media/video-edit/auto"] = self._json_entry(
                client.post(
                    _query("/api/media/video-edit/auto", path=dataset / "beach_rays.mp4"),
                    json={},
                ),
                norm,
            )
            loudness_resp = client.post(
                _query("/api/media/audio-edit/loudness", path=dataset / "test.wav"),
                json={},
            )
            loudness_body = loudness_resp.json()
            self.assertIsInstance(loudness_body["integrated_lufs"], (int, float))
            results["POST /api/media/audio-edit/loudness"] = {
                "status": loudness_resp.status_code,
                "body": {"integrated_lufs": round(float(loudness_body["integrated_lufs"]), 1)},
            }
            results["POST /api/media/video-edit/loudness (silent video)"] = self._json_entry(
                client.post(
                    _query("/api/media/video-edit/loudness", path=dataset / "beach_rays.mp4"),
                    json={},
                ),
                norm,
            )
            results["POST /api/video-projects/auto-adjust"] = self._json_entry(
                client.post(
                    "/api/video-projects/auto-adjust",
                    json={"path": str(dataset / "city_night.jpg")},
                ),
                norm,
            )
            results["POST /api/video-projects/frame"] = _describe_binary_image(
                client.post(
                    "/api/video-projects/frame",
                    json={"folder": str(dataset), "project": sample_project, "time": 0.5},
                )
            )
            with patch("dataforge.app.service_probe.httpx.Client", _make_probe_client):
                results["POST /api/settings/probe"] = self._json_entry(
                    client.post(
                        "/api/settings/probe",
                        json={"service": "vision", "base_url": "http://127.0.0.1:8888/v1"},
                    ),
                    norm,
                )

            # Verify every single GET route in OpenAPI was exercised.
            openapi_gets = {
                route_path
                for route_path, methods in app.openapi()["paths"].items()
                if "get" in methods
            }
            self.assertEqual(covered_gets, openapi_gets, "Missing GET routes in golden suite")
            self.assertEqual(refused_requests, [])

            self._compare_golden("read_routes.json", results, paths)

    def test_write_routes_and_folder_contents_match_golden(self) -> None:
        refused_requests.clear()
        write_results: dict[str, Any] = {}
        folder_snapshots: dict[str, Any] = {}

        # Scenario 0: pristine sample_media snapshot (reference baseline)
        with _isolated_golden_environment() as paths:
            norm = _make_normalizer(paths)
            folder_snapshots["00_initial_sample_media"] = snapshot_folder(paths["dataset"], norm)

        # Scenario 1: direct caption edits, issue resolution, folder instructions, and note
        with _isolated_golden_environment() as paths:
            norm = _make_normalizer(paths)
            dataset = paths["dataset"]
            s1: dict[str, Any] = {}

            before_rev = client.get(
                _query("/api/folders/contents", path=dataset, tab="golden-tab")
            ).json()["revision"]

            city_rev = client.get(_query("/api/caption", path=dataset / "city_night.jpg")).json()[
                "caption_revision"
            ]
            city_put = client.put(
                _query("/api/caption", path=dataset / "city_night.jpg"),
                json={
                    "text": "Golden updated city skyline reflected over calm water.",
                    "base_revision": city_rev,
                },
            )
            city_written_rev = city_put.json()["caption_revision"]
            self.assertEqual(
                city_written_rev, caption_revision((dataset / "city_night.txt").read_bytes())
            )
            s1["PUT /api/caption (update existing)"] = self._json_entry(
                city_put, norm, normalize_caption_revision=True
            )

            new_put = client.put(
                _query("/api/caption", path=dataset / "no_caption.jpg"),
                json={
                    "text": "Golden caption written for previously uncaptioned photo.",
                    "base_revision": None,
                },
            )
            new_written_rev = new_put.json()["caption_revision"]
            self.assertEqual(
                new_written_rev, caption_revision((dataset / "no_caption.txt").read_bytes())
            )
            s1["PUT /api/caption (create new)"] = self._json_entry(
                new_put, norm, normalize_caption_revision=True
            )

            forest_rev = client.get(
                _query("/api/caption", path=dataset / "forest_path.jpg")
            ).json()["caption_revision"]
            forest_put = client.put(
                _query("/api/caption", path=dataset / "forest_path.jpg"),
                json={
                    "text": "A quiet sunlit path winding through tall forest trees.",
                    "base_revision": forest_rev,
                    "resolve_issue": True,
                },
            )
            forest_written_rev = forest_put.json()["caption_revision"]
            self.assertEqual(
                forest_written_rev, caption_revision((dataset / "forest_path.txt").read_bytes())
            )
            s1["PUT /api/caption (resolve issue)"] = self._json_entry(
                forest_put, norm, normalize_caption_revision=True
            )

            delta_resp = client.get(
                _query(
                    "/api/folders/changes",
                    path=dataset,
                    since=before_rev,
                    tab="golden-tab",
                )
            )
            changed_revs = {
                item["file"]["name"]: item["caption"]["revision"]
                for item in delta_resp.json()["changed"]
            }
            self.assertEqual(
                changed_revs,
                {
                    "city_night.jpg": city_written_rev,
                    "forest_path.jpg": forest_written_rev,
                    "no_caption.jpg": new_written_rev,
                },
            )
            after_caption_rev = delta_resp.json()["revision"]
            s1["GET /api/folders/changes (incremental after captions)"] = self._json_entry(
                delta_resp, norm, normalize_caption_revision=True, id_namespace="folder"
            )
            s1["PUT /api/sysprompt"] = self._json_entry(
                client.put(
                    _query("/api/sysprompt", path=dataset),
                    json={"text": "# Subject\nGolden landscape photographs.\n"},
                ),
                norm,
            )
            s1["PUT /api/caption-rules"] = self._json_entry(
                client.put(
                    _query("/api/caption-rules", path=dataset),
                    json={"text": "words:\n  min: 5\n"},
                ),
                norm,
            )
            s1["PUT /api/folder-note"] = self._json_entry(
                client.put(
                    _query("/api/folder-note", path=dataset),
                    json={"text": "Golden dataset note."},
                ),
                norm,
            )
            s1["GET /api/folders/changes (full after instructions/note)"] = self._json_entry(
                client.get(
                    _query(
                        "/api/folders/changes",
                        path=dataset,
                        since=after_caption_rev,
                        tab="golden-tab",
                    )
                ),
                norm,
                id_namespace="folder",
            )

            write_results["01_captions_and_instructions"] = s1
            folder_snapshots["01_captions_and_instructions"] = snapshot_folder(dataset, norm)

        # Scenario 2: caption automation jobs, job inspection, undo, and job deletion
        with _isolated_golden_environment() as paths:
            norm = _make_normalizer(paths)
            dataset = paths["dataset"]
            s2: dict[str, Any] = {}

            def run_job(endpoint: str, body: dict[str, Any]) -> tuple[str, dict[str, Any]]:
                op_id = endpoint.replace("-", "_")
                settings = dict(body)
                payload: dict[str, Any] = {}
                if "paths" in settings:
                    payload["paths"] = settings.pop("paths")
                if settings:
                    payload["settings"] = settings
                started = client.post(
                    _query(f"/api/operations/{op_id}/start", path=dataset), json=payload
                )
                self.assertEqual(started.status_code, 200, started.text)
                job_id = started.json()["id"]
                wait_for_job(job_id, app.state.context.engine, app.state.context.db)
                finished = client.get(f"/api/jobs/{job_id}")
                return job_id, self._json_entry(finished, norm, id_namespace="job")

            backup_id, s2["POST /api/operations/backup_captions/start"] = run_job(
                "backup-captions", {}
            )
            set_id, s2["POST /api/operations/set_captions/start"] = run_job(
                "set-captions", {"caption": "Golden fallback caption.", "overwrite": False}
            )
            replace_id, s2["POST /api/operations/replace_captions/start"] = run_job(
                "replace-captions",
                {"mode": "append", "replacement": " [golden]", "backup": False},
            )
            _lint_id, s2["POST /api/operations/check_caption_rules/start"] = run_job(
                "check-caption-rules", {}
            )

            s2["GET /api/jobs/{job_id}"] = self._json_entry(
                client.get(f"/api/jobs/{set_id}"), norm, id_namespace="job"
            )
            s2["GET /api/jobs/{job_id}/results"] = self._json_entry(
                client.get(f"/api/jobs/{set_id}/results"), norm, id_namespace="job"
            )
            s2["GET /api/jobs/folder-latest"] = self._json_entry(
                client.get(_query("/api/jobs/folder-latest", path=dataset)),
                norm,
                id_namespace="job",
            )
            s2["GET /api/jobs (populated)"] = self._json_entry(
                client.get("/api/jobs"), norm, id_namespace="jobs"
            )
            s2["POST /api/jobs/{job_id}/undo"] = self._json_entry(
                client.post(f"/api/jobs/{replace_id}/undo"), norm, id_namespace="job"
            )
            s2["POST /api/jobs/{job_id}/cancel (completed)"] = self._json_entry(
                client.post(f"/api/jobs/{set_id}/cancel"), norm, id_namespace="job"
            )
            _restore_id, s2["POST /api/operations/restore_captions/start"] = run_job(
                "restore-captions", {}
            )

            with _fake_vision_context(_AUTO_CAPTION_REPLY):
                _auto_id, s2["POST /api/operations/auto_caption/start"] = run_job(
                    "auto-caption",
                    {
                        "thinking": "off",
                        "paths": [str(dataset / "no_caption.jpg")],
                    },
                )
            with _fake_vision_context(_VERIFY_CAPTION_REPLY):
                _verify_id, s2["POST /api/operations/verify_captions/start"] = run_job(
                    "verify-captions",
                    {
                        "thinking": "off",
                        "paths": [str(dataset / "city_night.jpg")],
                    },
                )
            with _fake_vision_context(_EDIT_CAPTION_REPLY):
                _edit_id, s2["POST /api/operations/edit_captions/start"] = run_job(
                    "edit-captions",
                    {
                        "thinking": "off",
                        "instruction": "Condense into one sentence.",
                        "backup": False,
                        "paths": [str(dataset / "city_night.jpg")],
                    },
                )

            s2["DELETE /api/jobs/{job_id}"] = self._json_entry(
                client.delete(f"/api/jobs/{backup_id}"), norm
            )
            s2["DELETE /api/jobs"] = self._json_entry(client.delete("/api/jobs"), norm)

            write_results["02_caption_jobs_and_undo"] = s2
            folder_snapshots["02_caption_jobs_and_undo"] = snapshot_folder(dataset, norm)

        # Scenario 3: quality check/dismiss, duplicate dismiss/detect/resolve, sidecar sweep
        with _isolated_golden_environment() as paths:
            norm = _make_normalizer(paths)
            dataset = paths["dataset"]
            s3: dict[str, Any] = {}

            s3["POST /api/quality/check"] = self._json_entry(
                client.post(
                    "/api/quality/check",
                    json={"path": str(dataset / "city_night_small.jpg")},
                ),
                norm,
            )
            s3["POST /api/quality/dismiss"] = self._json_entry(
                client.post(
                    "/api/quality/dismiss",
                    json={"paths": [str(dataset / "city_night_small.jpg")]},
                ),
                norm,
            )
            s3["POST /api/duplicates/dismiss"] = self._json_entry(
                client.post(
                    "/api/duplicates/dismiss",
                    json={
                        "paths": [
                            str(dataset / "city_night.jpg"),
                            str(dataset / "city_night_small.jpg"),
                        ]
                    },
                ),
                norm,
            )
            dup_start = client.post(
                _query("/api/operations/find_duplicates/start", path=dataset),
                json={"settings": {"threshold": "near"}},
            )
            wait_for_job(dup_start.json()["id"], app.state.context.engine, app.state.context.db)
            s3["POST /api/operations/find_duplicates/start"] = self._json_entry(
                client.get(f"/api/jobs/{dup_start.json()['id']}"), norm, id_namespace="job"
            )
            s3["POST /api/duplicates/resolve"] = self._json_entry(
                client.post(
                    "/api/duplicates/resolve",
                    json={
                        "keep": str(dataset / "city_night.jpg"),
                        "discard": [str(dataset / "city_night_small.jpg")],
                    },
                ),
                norm,
            )
            s3["POST /api/sidecars/delete (issue)"] = self._json_entry(
                client.post(
                    "/api/sidecars/delete",
                    json={"folder": str(dataset), "kind": "issue"},
                ),
                norm,
            )

            write_results["03_review_findings_and_sidecars"] = s3
            folder_snapshots["03_review_findings_and_sidecars"] = snapshot_folder(dataset, norm)

        # Scenario 4: image/video/audio edits, cancels, reverts, audio proxy, candidate accept
        with _isolated_golden_environment() as paths:
            norm = _make_normalizer(paths)
            dataset = paths["dataset"]
            s4: dict[str, Any] = {}

            s4["POST /api/media/image-edit (city_night)"] = self._json_entry(
                client.post(
                    _query("/api/media/image-edit", path=dataset / "city_night.jpg"),
                    json={"mirror_h": True},
                ),
                norm,
                normalize_rendered_size=True,
            )
            s4["POST /api/media/image-edit/revert (city_night)"] = self._json_entry(
                client.post(
                    _query("/api/media/image-edit/revert", path=dataset / "city_night.jpg")
                ),
                norm,
            )
            s4["POST /api/media/image-edit (forest_path kept)"] = self._json_entry(
                client.post(
                    _query("/api/media/image-edit", path=dataset / "forest_path.jpg"),
                    json={"rotate": 90},
                ),
                norm,
                normalize_rendered_size=True,
            )
            s4["POST /api/media/video-edit (beach_rays)"] = self._json_entry(
                client.post(
                    _query("/api/media/video-edit", path=dataset / "beach_rays.mp4"),
                    json={"trim_start": 0.0, "trim_end": 1.0},
                ),
                norm,
                normalize_rendered_size=True,
            )
            s4["POST /api/media/video-edit/cancel"] = self._json_entry(
                client.post(
                    _query("/api/media/video-edit/cancel", path=dataset / "beach_rays.mp4")
                ),
                norm,
            )
            s4["POST /api/media/video-edit/revert (mountains)"] = self._json_entry(
                client.post(_query("/api/media/video-edit/revert", path=dataset / "mountains.mp4")),
                norm,
            )
            s4["POST /api/media/audio-edit (test.wav)"] = self._json_entry(
                client.post(
                    _query("/api/media/audio-edit", path=dataset / "test.wav"),
                    json={"trim_start": 0.0, "trim_end": 0.75},
                ),
                norm,
                normalize_rendered_size=True,
            )
            s4["POST /api/media/audio-edit/cancel"] = self._json_entry(
                client.post(_query("/api/media/audio-edit/cancel", path=dataset / "test.wav")),
                norm,
            )
            s4["POST /api/media/audio-edit/revert (test.wav)"] = self._json_entry(
                client.post(_query("/api/media/audio-edit/revert", path=dataset / "test.wav")),
                norm,
            )
            s4["POST /api/media/audio-proxy"] = self._json_entry(
                client.post(_query("/api/media/audio-proxy", path=dataset / "test.wav", pitch=2)),
                norm,
            )
            s4["POST /api/media/comfy-candidate/accept"] = self._json_entry(
                client.post(
                    _query("/api/media/comfy-candidate/accept", path=dataset / "sunset.jpg")
                ),
                norm,
            )
            s4["POST /api/media/image-fill/discard"] = self._json_entry(
                client.post(
                    _query(
                        "/api/media/image-fill/discard",
                        path=dataset / "city_night.jpg",
                        id="0" * 32,
                    )
                ),
                norm,
            )
            s4["POST /api/media/image-fill/operation/cancel (missing)"] = self._json_entry(
                client.post(_query("/api/media/image-fill/operation/cancel", id="0" * 32)),
                norm,
            )

            write_results["04_media_edits_and_candidates"] = s4
            folder_snapshots["04_media_edits_and_candidates"] = snapshot_folder(dataset, norm)

        # Scenario 5: folder ops, favorites, import, rename, copy, move, delete, stars, batch rename
        with _isolated_golden_environment() as paths:
            norm = _make_normalizer(paths)
            dataset = paths["dataset"]
            s5: dict[str, Any] = {}

            s5["POST /api/folders/open"] = self._json_entry(
                client.post(_query("/api/folders/open", path=dataset)), norm
            )
            s5["POST /api/media/open"] = self._json_entry(
                client.post(_query("/api/media/open", path=dataset / "city_night.jpg")), norm
            )
            s5["POST /api/folders/create"] = self._json_entry(
                client.post(_query("/api/folders/create", path=dataset, name="sub_alpha")), norm
            )
            s5["POST /api/folders/rename"] = self._json_entry(
                client.post(
                    _query(
                        "/api/folders/rename",
                        path=dataset / "sub_alpha",
                        name="sub_beta",
                    )
                ),
                norm,
            )
            s5["POST /api/folders/favorites"] = self._json_entry(
                client.post(_query("/api/folders/favorites", path=dataset)), norm
            )
            s5["PUT /api/folders/favorites"] = self._json_entry(
                client.put("/api/folders/favorites", json={"paths": [str(dataset)]}), norm
            )
            s5["DELETE /api/folders/favorites"] = self._json_entry(
                client.delete(_query("/api/folders/favorites", path=dataset)), norm
            )

            png_upload = make_png_bytes(32, 24)
            s5["POST /api/files/import"] = self._json_entry(
                client.post(
                    _query("/api/files/import", path=dataset),
                    files=[
                        ("files", ("imported_scene.png", png_upload, "image/png")),
                        (
                            "files",
                            ("imported_scene.txt", b"Imported golden caption.", "text/plain"),
                        ),
                    ],
                ),
                norm,
            )
            s5["POST /api/media/rename"] = self._json_entry(
                client.post(
                    _query(
                        "/api/media/rename",
                        path=dataset / "no_caption.jpg",
                        name="renamed_photo",
                    )
                ),
                norm,
            )
            s5["POST /api/media/copy"] = self._json_entry(
                client.post(
                    _query("/api/media/copy", destination=dataset / "sub_beta"),
                    json={"paths": [str(dataset / "forest_path.jpg")]},
                ),
                norm,
            )
            s5["POST /api/media/move"] = self._json_entry(
                client.post(
                    _query("/api/media/move", destination=dataset / "sub_beta"),
                    json={"paths": [str(dataset / "renamed_photo.jpg")]},
                ),
                norm,
            )
            s5["DELETE /api/media"] = self._json_entry(
                client.delete(_query("/api/media", path=dataset / "city_night_small.jpg")), norm
            )
            s5["POST /api/stars (star)"] = self._json_entry(
                client.post(
                    "/api/stars",
                    json={
                        "stars": [
                            {
                                "path": str(dataset / "city_night.jpg"),
                                "starred_at": "2026-01-01T00:00:00.000000+00:00",
                            }
                        ]
                    },
                ),
                norm,
            )
            s5["GET /api/stars/contents (starred)"] = self._json_entry(
                client.get("/api/stars/contents"), norm
            )
            s5["POST /api/stars (unstar)"] = self._json_entry(
                client.post(
                    "/api/stars",
                    json={"stars": [{"path": str(dataset / "city_night.jpg"), "starred_at": None}]},
                ),
                norm,
            )
            rename_start = client.post(
                _query("/api/operations/batch_rename/start", path=dataset / "sub_beta"),
                json={"settings": {"stem": "item", "start_number": 1}},
            )
            wait_for_job(rename_start.json()["id"], app.state.context.engine, app.state.context.db)
            s5["POST /api/operations/batch_rename/start"] = self._json_entry(
                client.get(f"/api/jobs/{rename_start.json()['id']}"), norm, id_namespace="job"
            )
            client.post(_query("/api/folders/create", path=dataset, name="empty_del"))
            s5["POST /api/folders/delete"] = self._json_entry(
                client.post(_query("/api/folders/delete", path=dataset / "empty_del")), norm
            )

            write_results["05_files_folders_stars_and_rename"] = s5
            folder_snapshots["05_files_folders_stars_and_rename"] = snapshot_folder(dataset, norm)

        # Scenario 6: editing/generation automation jobs + watermark upload + animation-to-mp4
        with _isolated_golden_environment() as paths:
            norm = _make_normalizer(paths)
            dataset = paths["dataset"]
            extras = paths["extras"]
            s6: dict[str, Any] = {}

            def run_job(endpoint: str, body: dict[str, Any]) -> dict[str, Any]:
                op_id = endpoint.replace("-", "_")
                settings = dict(body)
                payload: dict[str, Any] = {}
                if "paths" in settings:
                    payload["paths"] = settings.pop("paths")
                if settings:
                    payload["settings"] = settings
                started = client.post(
                    _query(f"/api/operations/{op_id}/start", path=dataset), json=payload
                )
                self.assertEqual(started.status_code, 200, started.text)
                job_id = started.json()["id"]
                wait_for_job(job_id, app.state.context.engine, app.state.context.db)
                return self._json_entry(client.get(f"/api/jobs/{job_id}"), norm, id_namespace="job")

            wm_png = make_png_bytes(16, 16)
            s6["PUT /api/automation/watermark/image"] = self._json_entry(
                client.put(
                    "/api/automation/watermark/image",
                    files={"file": ("logo.png", wm_png, "image/png")},
                ),
                norm,
                id_namespace="watermark",
            )
            s6["GET /api/automation/watermark/image (stored)"] = _describe_binary_image(
                client.get("/api/automation/watermark/image")
            )
            s6["POST /api/operations/watermark/start"] = run_job(
                "watermark",
                {
                    "text_enabled": False,
                    "image_enabled": True,
                    "paths": [str(dataset / "city_night.jpg")],
                },
            )
            s6["POST /api/operations/resize/start"] = run_job(
                "resize",
                {
                    "megapixels": 0.1,
                    "multiple": 16,
                    "mode": "larger",
                    "paths": [str(dataset / "forest_path.jpg")],
                },
            )
            s6["POST /api/operations/auto_adjust/start"] = run_job(
                "auto-adjust",
                {"paths": [str(dataset / "no_caption.jpg")]},
            )
            s6["POST /api/operations/strip_metadata/start"] = run_job(
                "strip-metadata",
                {"paths": [str(dataset / "city_night.jpg")]},
            )
            s6["POST /api/operations/split_video/start"] = run_job(
                "split-video",
                {
                    "mode": "interval",
                    "interval_seconds": 0.75,
                    "shortest_seconds": 0.5,
                    "paths": [str(dataset / "beach_rays.mp4")],
                },
            )
            s6["POST /api/operations/trim_video/start"] = run_job(
                "trim-video",
                {
                    "max_seconds": 1.0,
                    "keep": "start",
                    "paths": [str(dataset / "beach_rays.mp4")],
                },
            )
            s6["POST /api/operations/check_quality/start"] = run_job(
                "check-quality",
                {"paths": [str(dataset / "city_night_small.jpg")]},
            )
            s6["POST /api/operations/comfy_run/start (edit)"] = run_job(
                "comfy-run",
                {
                    "preset": "example_lanczos_2x",
                    "paths": [str(dataset / "no_caption.jpg")],
                },
            )
            s6["POST /api/operations/comfy_run/start (generate)"] = run_job(
                "comfy-run",
                {
                    "preset": "example_solid_color",
                    "count": 1,
                    "name_prefix": "gen",
                },
            )
            s6["POST /api/media/animation-to-mp4"] = self._json_entry(
                client.post(_query("/api/media/animation-to-mp4", path=extras / "loop.gif")),
                norm,
                normalize_rendered_size=True,
            )

            write_results["06_editing_and_comfy_jobs"] = s6
            folder_snapshots["06_editing_and_comfy_jobs"] = snapshot_folder(dataset, norm)

        # Scenario 7: video projects CRUD, versions, grades, compatible copy, export
        with _isolated_golden_environment() as paths:
            norm = _make_normalizer(paths)
            dataset = paths["dataset"]
            s7: dict[str, Any] = {}

            new_doc = client.get(_query("/api/video-projects/new", folder=dataset)).json()
            new_project = new_doc["project"]
            new_project["name"] = "golden_draft"
            saved_resp = client.put(
                "/api/video-projects/project",
                json={
                    "folder": str(dataset),
                    "path": None,
                    "base_revision": None,
                    "project": new_project,
                },
            )
            saved_path = saved_resp.json()["path"]
            s7["PUT /api/video-projects/project (create)"] = self._json_entry(saved_resp, norm)

            ver_resp = client.post(
                "/api/video-projects/versions",
                json={"project": new_project, "label": "Checkpoint 1"},
            )
            version_id = ver_resp.json()["id"]
            s7["POST /api/video-projects/versions"] = self._json_entry(
                ver_resp, norm, id_namespace="version", normalize_vp_ids=True
            )
            s7["GET /api/video-projects/versions/{version_id}"] = self._json_entry(
                client.get(_query(f"/api/video-projects/versions/{version_id}", folder=dataset)),
                norm,
                normalize_vp_ids=True,
            )
            s7["DELETE /api/video-projects/versions/{version_id}"] = self._json_entry(
                client.delete(f"/api/video-projects/versions/{version_id}"), norm
            )

            grade_resp = client.post(
                "/api/video-projects/grades",
                json={"name": "Warm Glow", "adjust": {"warmth": 0.25, "contrast": 0.1}},
            )
            grade_id = grade_resp.json()["id"]
            s7["POST /api/video-projects/grades"] = self._json_entry(
                grade_resp, norm, id_namespace="grade"
            )
            s7["DELETE /api/video-projects/grades/{grade_id}"] = self._json_entry(
                client.delete(f"/api/video-projects/grades/{grade_id}"), norm
            )

            s7["POST /api/video-projects/compatible-copy"] = self._json_entry(
                client.post(
                    "/api/video-projects/compatible-copy",
                    json={"path": str(dataset / "beach_rays.mp4")},
                ),
                norm,
                normalize_rendered_size=True,
                normalize_modified_us=True,
            )

            sample_project = client.get(
                _query(
                    "/api/video-projects/project",
                    path=dataset / "video_project.video-project.json",
                )
            ).json()["project"]
            export_start = client.post(
                "/api/video-projects/exports",
                json={
                    "folder": str(dataset),
                    "project": sample_project,
                    "project_path": str(dataset / "video_project.video-project.json"),
                },
            )
            self.assertEqual(export_start.status_code, 200, export_start.text)
            export_id = export_start.json()["id"]
            finished_export = _wait_for_export(dataset, export_id)
            s7["POST /api/video-projects/exports (completed)"] = {
                "status": 200,
                "body": _normalize_export_state(finished_export, norm),
            }
            s7["POST /api/video-projects/exports/{export_id}/cancel (completed)"] = {
                "status": 200,
                "body": _normalize_export_state(
                    client.post(f"/api/video-projects/exports/{export_id}/cancel").json(), norm
                ),
            }
            s7["DELETE /api/video-projects/project"] = self._json_entry(
                client.delete(_query("/api/video-projects/project", path=saved_path)), norm
            )

            story_body = {"folder": str(dataset), "project": STUDIO_STORY}
            story_resp = client.put("/api/studio-projects/project", json=story_body)
            story_path = story_resp.json()["path"]
            s7["PUT /api/studio-projects/project (create)"] = self._json_entry(story_resp, norm)
            s7["PUT /api/studio-projects/project (conflict)"] = self._json_entry(
                client.put(
                    "/api/studio-projects/project",
                    json={**story_body, "path": story_path, "base_revision": 0},
                ),
                norm,
            )
            s7["DELETE /api/studio-projects/project"] = self._json_entry(
                client.delete(_query("/api/studio-projects/project", path=story_path)), norm
            )

            write_results["07_video_projects_and_export"] = s7
            folder_snapshots["07_video_projects_and_export"] = snapshot_folder(dataset, norm)

        # Scenario 8: preferences, settings, notifications, workflows, showcase sets, reject
        with _isolated_golden_environment() as paths:
            norm = _make_normalizer(paths)
            dataset = paths["dataset"]
            s8: dict[str, Any] = {}

            s8["PUT /api/preferences/ui"] = self._json_entry(
                client.put("/api/preferences/ui", json={"theme": "dark"}), norm
            )
            s8["PUT /api/preferences/gallery-display"] = self._json_entry(
                client.put(
                    "/api/preferences/gallery-display",
                    json={"mode": "list", "sort": "name-asc", "folder_path": str(dataset)},
                ),
                norm,
            )
            s8["DELETE /api/preferences/remembered/display-modes"] = self._json_entry(
                client.delete("/api/preferences/remembered/display-modes"), norm
            )
            s8["DELETE /api/preferences/remembered/job-options"] = self._json_entry(
                client.delete("/api/preferences/remembered/job-options"), norm
            )
            s8["PUT /api/preferences/snippets/{book}"] = self._json_entry(
                client.put(
                    "/api/preferences/snippets/instructions",
                    json={"name": "Concise", "text": "Keep to one clear sentence."},
                ),
                norm,
            )
            s8["DELETE /api/preferences/snippets/{book}"] = self._json_entry(
                client.delete(_query("/api/preferences/snippets/instructions", name="Concise")),
                norm,
            )
            s8["PUT /api/settings"] = self._json_entry(
                client.put("/api/settings", json={"draft_caption_threshold": 300}), norm
            )
            s8["DELETE /api/thumbnails/cache"] = self._json_entry(
                client.delete("/api/thumbnails/cache"), norm
            )
            s8["POST /api/notifications"] = self._json_entry(
                client.post(
                    "/api/notifications",
                    json={"message": "Golden notice", "variant": "success"},
                ),
                norm,
                id_namespace="notification",
            )
            s8["POST /api/notifications/read"] = self._json_entry(
                client.post("/api/notifications/read"), norm, id_namespace="notification"
            )
            s8["DELETE /api/notifications"] = self._json_entry(
                client.delete("/api/notifications"), norm
            )
            s8["PUT /api/workflows"] = self._json_entry(
                client.put(
                    "/api/workflows",
                    json={
                        "workflow": {
                            "name": "Golden Flow",
                            "steps": [
                                {
                                    "job_type": "set_captions",
                                    "settings": {"caption": "Flow caption.", "overwrite": False},
                                },
                                {
                                    "job_type": "check_caption_rules",
                                    "settings": {},
                                },
                            ],
                        }
                    },
                ),
                norm,
            )
            wf_run = client.post(
                _query("/api/workflows/run", path=dataset),
                json={"name": "Golden Flow"},
            )
            self.assertEqual(wf_run.status_code, 200, wf_run.text)
            for wf_job in wf_run.json()["jobs"]:
                wait_for_job(wf_job["id"], app.state.context.engine, app.state.context.db)
            finished_wf_jobs = [
                client.get(f"/api/jobs/{wf_job['id']}").json() for wf_job in wf_run.json()["jobs"]
            ]
            s8["POST /api/workflows/run"] = {
                "status": wf_run.status_code,
                "body": norm.normalize({"jobs": finished_wf_jobs}, id_namespace="job"),
            }
            s8["DELETE /api/workflows"] = self._json_entry(
                client.delete(_query("/api/workflows", name="Golden Flow")), norm
            )
            s8["PUT /api/automation/comfy-showcase/sets"] = self._json_entry(
                client.put(
                    "/api/automation/comfy-showcase/sets",
                    json={
                        "name": "Golden Set",
                        "preset": "example_solid_color",
                        "items": [{"prompt_text": "Golden lake", "seed": 7}],
                    },
                ),
                norm,
            )
            s8["DELETE /api/automation/comfy-showcase/sets"] = self._json_entry(
                client.delete(_query("/api/automation/comfy-showcase/sets", name="Golden Set")),
                norm,
            )
            s8["POST /api/external/{provider}/jobs/{job_id}/stop"] = self._json_entry(
                client.post("/api/external/fizgig/jobs/run%3Agolden/stop"), norm
            )
            s8["POST /api/media/comfy-candidate/reject"] = self._json_entry(
                client.post(
                    _query("/api/media/comfy-candidate/reject", path=dataset / "sunset.jpg")
                ),
                norm,
            )
            s8["POST /api/media/comfy-candidates/reject (empty skipped)"] = self._json_entry(
                client.post(
                    "/api/media/comfy-candidates/reject",
                    json={"paths": [str(dataset / "sunset.jpg")]},
                ),
                norm,
            )

            write_results["08_preferences_workflows_and_misc"] = s8
            folder_snapshots["08_preferences_workflows_and_misc"] = snapshot_folder(dataset, norm)

        self.assertEqual(refused_requests, [])
        with _isolated_golden_environment() as paths:
            self._compare_golden("write_routes.json", write_results, paths)
            self._compare_golden("folder_snapshots.json", folder_snapshots, paths)

    def test_copy_sample_media_normalizes_crlf_for_caption_revision(self) -> None:
        with tempfile.TemporaryDirectory(prefix="dataforge-golden-eol-") as raw_root:
            root = Path(raw_root)
            crlf_source = root / "crlf_source"
            shutil.copytree(SAMPLE_MEDIA_DIR, crlf_source)
            for item in sorted(crlf_source.rglob("*")):
                if item.is_file() and _is_sidecar(item):
                    raw = item.read_bytes().replace(b"\r\n", b"\n")
                    item.write_bytes(raw.replace(b"\n", b"\r\n"))

            self.assertIn(b"\r\n", (crlf_source / "beach_rays.txt").read_bytes())
            self.assertIn(b"\r\n", (crlf_source / "test.txt").read_bytes())

            lf_dest = _copy_sample_media(root / "lf_dest")
            crlf_dest = _copy_sample_media(root / "crlf_dest", source=crlf_source)

            for item in sorted(crlf_dest.rglob("*")):
                if item.is_file() and _is_sidecar(item):
                    rel = item.relative_to(crlf_dest)
                    crlf_bytes = item.read_bytes()
                    self.assertNotIn(b"\r\n", crlf_bytes, f"Unnormalized CRLF in {rel}")
                    self.assertEqual(crlf_bytes, (lf_dest / rel).read_bytes(), str(rel))

            def revisions_for(folder: Path) -> dict[str, str | None]:
                resp = client.get(_query("/api/folders/contents", path=folder, tab="eol-tab"))
                self.assertEqual(resp.status_code, 200, resp.text)
                return {
                    item["file"]["name"]: item["caption"]["revision"]
                    for item in resp.json()["items"]
                }

            with _isolated_golden_environment():
                raw_crlf_revs = revisions_for(crlf_source)
                norm_crlf_revs = revisions_for(crlf_dest)
                lf_revs = revisions_for(lf_dest)

            self.assertEqual(norm_crlf_revs, lf_revs)
            self.assertNotEqual(raw_crlf_revs["beach_rays.mp4"], norm_crlf_revs["beach_rays.mp4"])
            self.assertNotEqual(raw_crlf_revs["test.wav"], norm_crlf_revs["test.wav"])
            self.assertEqual(norm_crlf_revs["beach_rays.mp4"], "ae08d089a1a11d1b")
            self.assertEqual(norm_crlf_revs["test.wav"], "ef5eb2fa264d76b0")

    def test_gallery_created_at_normalization_handles_linux_none_and_windows_timestamp(
        self,
    ) -> None:
        self.assertEqual(
            _normalize_gallery_created_at("2026-01-01T00:00:00Z", platform_name="nt"),
            "<created_at>",
        )
        with self.assertRaises(AssertionError):
            _normalize_gallery_created_at(None, platform_name="nt")
        self.assertEqual(_normalize_gallery_created_at(None, platform_name="posix"), "<created_at>")
        self.assertEqual(
            _normalize_gallery_created_at("2026-01-01T00:00:00Z", platform_name="posix"),
            "<created_at>",
        )
        with self.assertRaises(AssertionError):
            _normalize_gallery_created_at("not-a-timestamp", platform_name="posix")

        norm = Normalizer({})
        with patch("test_golden_api.os.name", "posix"):
            gallery_item = norm.normalize(
                {
                    "name": "photo.jpg",
                    "media_type": "image",
                    "modified_at": "2026-01-01T00:00:00Z",
                    "created_at": None,
                }
            )
            missing_backup = norm.normalize({"exists": False, "created_at": None})
        self.assertEqual(gallery_item["created_at"], "<created_at>")
        self.assertIsNone(missing_backup["created_at"])

    def test_video_auto_adjust_tolerance_bounds(self) -> None:
        baseline = {
            "status": 200,
            "body": {
                "suggestion": {
                    "black_point": 0.0,
                    "brightness": 0.0,
                    "brilliance": 0.0,
                    "contrast": 0.0,
                    "definition": 0.0,
                    "exposure": 0.3,
                    "highlights": 0.0,
                    "hue": 0.0,
                    "noise_reduction": 0.0,
                    "saturation": 0.0,
                    "shadows": 0.0,
                    "tint": 0.0,
                    "vibrance": 0.0,
                    "warmth": 0.0,
                    "white_point": 0.5,
                }
            },
        }
        within = {
            "status": 200,
            "body": {
                "suggestion": {
                    **baseline["body"]["suggestion"],
                    "exposure": 0.26,
                    "white_point": 0.44,
                }
            },
        }
        _assert_video_auto_adjust_within_tolerance(within, baseline)

        too_far = {
            "status": 200,
            "body": {
                "suggestion": {
                    **baseline["body"]["suggestion"],
                    "exposure": 0.45,
                }
            },
        }
        with self.assertRaises(AssertionError):
            _assert_video_auto_adjust_within_tolerance(too_far, baseline)

        out_of_bounds = {
            "status": 200,
            "body": {
                "suggestion": {
                    **baseline["body"]["suggestion"],
                    "white_point": 1.05,
                }
            },
        }
        with self.assertRaises(AssertionError):
            _assert_video_auto_adjust_within_tolerance(out_of_bounds, baseline, tolerance=1.0)

    def test_snapshot_folder_hashes_crlf_and_lf_sidecars_identically(self) -> None:
        samples = {
            "photo.txt": "First line.\nSecond line.\n",
            "meta.json": '{\n  "description": "Calm lake"\n}\n',
            ".sysprompt": "# Subject\nLandscape\n",
            ".captionrules": "words:\n  min: 5\n",
            ".note": "Dataset note\nLine two\n",
            ".backup/photo.txt": "Original line.\nSecond line.\n",
        }
        with tempfile.TemporaryDirectory(prefix="dataforge-golden-snap-eol-") as raw_root:
            root = Path(raw_root)
            lf_dir = root / "lf"
            crlf_dir = root / "crlf"
            for rel, content in samples.items():
                lf_file = lf_dir / rel
                crlf_file = crlf_dir / rel
                lf_file.parent.mkdir(parents=True, exist_ok=True)
                crlf_file.parent.mkdir(parents=True, exist_ok=True)
                lf_file.write_bytes(content.encode("utf-8"))
                crlf_file.write_bytes(content.replace("\n", "\r\n").encode("utf-8"))

            self.assertEqual(
                snapshot_folder(crlf_dir, Normalizer({"<dataset>": crlf_dir})),
                snapshot_folder(lf_dir, Normalizer({"<dataset>": lf_dir})),
            )

            # .issue.json differing only in checked caption revisions hashes identically;
            # differing findings still produce a distinct hash.
            issue_a = root / "issue_a"
            issue_b = root / "issue_b"
            issue_diff = root / "issue_diff"
            for folder in (issue_a, issue_b, issue_diff):
                folder.mkdir()
            (issue_a / "photo.jpg.issue.json").write_text(
                json.dumps(
                    {
                        "rules": ["Too short."],
                        "checked": {"rules": "0123456789abcdef"},
                    }
                ),
                encoding="utf-8",
            )
            (issue_b / "photo.jpg.issue.json").write_text(
                json.dumps(
                    {
                        "rules": ["Too short."],
                        "checked": {"rules": "fedcba9876543210"},
                    }
                ),
                encoding="utf-8",
            )
            (issue_diff / "photo.jpg.issue.json").write_text(
                json.dumps(
                    {
                        "rules": ["Different finding."],
                        "checked": {"rules": "0123456789abcdef"},
                    }
                ),
                encoding="utf-8",
            )
            snap_a = snapshot_folder(issue_a, Normalizer({"<dataset>": issue_a}))
            snap_b = snapshot_folder(issue_b, Normalizer({"<dataset>": issue_b}))
            snap_diff = snapshot_folder(issue_diff, Normalizer({"<dataset>": issue_diff}))
            self.assertEqual(snap_a, snap_b)
            self.assertNotEqual(snap_a, snap_diff)

    def test_leak_guard_rejects_machine_paths(self) -> None:
        fake_root = Path(tempfile.gettempdir()) / "dataforge-golden-check"
        paths = {"temp_root": fake_root}
        with self.assertRaises(AssertionError):
            _assert_no_machine_leaks(json.dumps({"path": str(fake_root)}), paths)
        with self.assertRaises(AssertionError):
            _assert_no_machine_leaks(json.dumps({"path": fake_root.as_posix()}), paths)
        with self.assertRaises(AssertionError):
            _assert_no_machine_leaks(json.dumps({"home": str(Path.home())}), paths)
        with self.assertRaises(AssertionError):
            _assert_no_machine_leaks(json.dumps({"home": Path.home().as_posix()}), paths)
        _assert_no_machine_leaks('{"path": "<dataset>/city_night.jpg"}', paths)


if __name__ == "__main__":
    unittest.main()
