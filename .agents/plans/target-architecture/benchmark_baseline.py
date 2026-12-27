"""Repeatable baseline speed benchmark for DataForge target-architecture gates.

Measures on a temporary copy of ``sample_media/`` and a generated 10,000-file folder:
  - Opening cold and warm (API + Chromium UI)
  - Scrolling the gallery in Chromium (frame times across 20 scroll steps)
  - Starting a job (whole folder, explicit 10k selection, and 10k preview/plan)
  - Exporting ``sample.video-project.json`` on the ``sample_media/`` copy

Run from the repository root:
  backend/.venv/Scripts/python .agents/plans/target-architecture/benchmark_baseline.py
"""

from __future__ import annotations

import argparse
import io
import json
import os
import shutil
import socket
import statistics
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[3]
BACKEND = ROOT / "backend"
FRONTEND = ROOT / "frontend"
SAMPLE_MEDIA = ROOT / "sample_media"
UI_SCRIPT = Path(__file__).resolve().with_name("benchmark_ui.mjs")

APP_ENV_PREFIXES = (
    "DATAFORGE_",
    "OPENAI_",
    "COMFY_",
    "OSTRIS_",
    "FIZGIG_",
    "VIDEO_",
    "IMAGE_",
    "DRAFT_",
)

ITEM_COUNT_10K = 10_000
CAPTION_COUNT_10K = 6_000


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def _http_json(
    method: str,
    url: str,
    body: dict[str, Any] | None = None,
    timeout: float = 120.0,
) -> tuple[int, Any, float]:
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {"Content-Type": "application/json"} if data is not None else {}
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    started = time.perf_counter()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read()
            elapsed_ms = (time.perf_counter() - started) * 1000.0
            parsed = json.loads(raw.decode("utf-8")) if raw else None
            return resp.status, parsed, elapsed_ms
    except urllib.error.HTTPError as exc:
        raw = exc.read()
        elapsed_ms = (time.perf_counter() - started) * 1000.0
        try:
            parsed = json.loads(raw.decode("utf-8")) if raw else None
        except ValueError:
            parsed = raw.decode("utf-8", errors="replace")
        return exc.code, parsed, elapsed_ms


def _wait_ready(
    url: str,
    proc: subprocess.Popen[Any] | None = None,
    log_path: Path | None = None,
    timeout: float = 60.0,
) -> None:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if proc is not None and proc.poll() is not None:
            detail = log_path.read_text(encoding="utf-8", errors="replace") if log_path and log_path.is_file() else ""
            raise RuntimeError(f"Server exited early (code {proc.returncode}) waiting for {url}:\n{detail}")
        try:
            with urllib.request.urlopen(url, timeout=2.0) as resp:
                if resp.status < 500:
                    return
        except OSError:
            pass
        time.sleep(0.2)
    detail = log_path.read_text(encoding="utf-8", errors="replace") if log_path and log_path.is_file() else ""
    raise RuntimeError(f"Timed out waiting for {url}\n{detail}")


def _terminate_tree(proc: subprocess.Popen[Any]) -> None:
    if proc.poll() is not None:
        return
    if os.name == "nt":
        subprocess.run(
            ["taskkill", "/T", "/F", "/PID", str(proc.pid)],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=False,
        )
    if proc.poll() is None:
        proc.kill()
    try:
        proc.wait(timeout=5)
    except subprocess.TimeoutExpired:
        pass


def _make_sample_jpeg_bytes() -> bytes:
    from PIL import Image

    buf = io.BytesIO()
    img = Image.new("RGB", (64, 64), (72, 128, 192))
    img.save(buf, format="JPEG", quality=75)
    return buf.getvalue()


def _build_10k_folder(folder: Path) -> list[str]:
    folder.mkdir(parents=True, exist_ok=True)
    jpeg = _make_sample_jpeg_bytes()
    (folder / ".captionrules").write_text("words:\n  min: 3\n  max: 60\n", encoding="utf-8")
    paths: list[str] = []
    for index in range(ITEM_COUNT_10K):
        stem = f"img_{index:05d}"
        media_path = folder / f"{stem}.jpg"
        media_path.write_bytes(jpeg)
        paths.append(str(media_path))
        if index < CAPTION_COUNT_10K:
            (folder / f"{stem}.txt").write_text(
                f"Sample landscape photo number {index} under daylight sky",
                encoding="utf-8",
            )
    return paths


def _run_server(port: int, run_dir: Path) -> int:
    os.chdir(BACKEND)
    sys.path.insert(0, str(BACKEND))
    for name in list(os.environ):
        if name.startswith(APP_ENV_PREFIXES):
            del os.environ[name]
    os.environ["DATAFORGE_DISABLE_DOTENV"] = "1"
    os.environ["DATAFORGE_FILL_RESULTS"] = str(run_dir / "fill-results")
    os.environ["DATAFORGE_THUMBNAIL_CACHE"] = str(run_dir / "thumbnails")

    from testing_fixtures import isolate_test_database

    isolate_test_database(allow_requests=True)

    import logging
    import uvicorn
    from main import app

    logging.getLogger("httpx").setLevel(logging.WARNING)
    uvicorn.run(app, host="127.0.0.1", port=port, log_level="error")
    return 0


def _log(msg: str) -> None:
    print(f"[bench] {msg}", file=sys.stderr, flush=True)


def _start_backend(port: int, run_dir: Path) -> subprocess.Popen[Any]:
    run_dir.mkdir(parents=True, exist_ok=True)
    log_path = run_dir / "backend.log"
    log_file = log_path.open("w", encoding="utf-8")
    proc = subprocess.Popen(
        [sys.executable, str(Path(__file__).resolve()), "--serve", str(port), str(run_dir)],
        cwd=ROOT,
        stdout=log_file,
        stderr=log_file,
    )
    log_file.close()
    _wait_ready(f"http://127.0.0.1:{port}/api/health", proc=proc, log_path=log_path, timeout=60.0)
    return proc


def _resolve_node_tools() -> tuple[str, str, dict[str, str]]:
    env = dict(os.environ)
    portable_dir = ROOT / ".node"
    if os.name == "nt" and (portable_dir / "npm.cmd").is_file():
        env["PATH"] = os.pathsep.join((str(portable_dir), env.get("PATH", "")))
        return str(portable_dir / "node.exe"), str(portable_dir / "npm.cmd"), env
    node = shutil.which("node", path=env.get("PATH"))
    npm = shutil.which("npm", path=env.get("PATH"))
    if not node or not npm:
        raise RuntimeError("node/npm not found")
    return node, npm, env


def _start_frontend(
    api_port: int, ui_port: int, run_dir: Path
) -> tuple[subprocess.Popen[Any], str, dict[str, str]]:
    node, npm, env = _resolve_node_tools()
    env["DATAFORGE_API_PORT"] = str(api_port)
    env["DATAFORGE_UI_PORT"] = str(ui_port)
    env["DATAFORGE_DISABLE_DOTENV"] = "1"
    env["NPM_CONFIG_LOGLEVEL"] = "silent"
    run_dir.mkdir(parents=True, exist_ok=True)
    log_path = run_dir / "frontend.log"
    log_file = log_path.open("w", encoding="utf-8")
    proc = subprocess.Popen(
        [npm, "run", "dev"],
        cwd=FRONTEND,
        env=env,
        stdout=log_file,
        stderr=log_file,
    )
    log_file.close()
    _wait_ready(f"http://127.0.0.1:{ui_port}/", proc=proc, log_path=log_path, timeout=90.0)
    return proc, node, env


def _measure_api_open(base: str, folder: Path) -> dict[str, Any]:
    encoded = urllib.parse.quote(str(folder), safe="")
    status, payload, cold_ms = _http_json(
        "GET", f"{base}/api/folders/contents?path={encoded}&tab=bench"
    )
    if status != 200 or not isinstance(payload, dict):
        raise RuntimeError(f"GET /folders/contents failed ({status}): {payload}")

    warm_times: list[float] = []
    for _ in range(3):
        st, _, elapsed = _http_json("GET", f"{base}/api/folders/contents?path={encoded}&tab=bench")
        if st != 200:
            raise RuntimeError(f"Warm GET /folders/contents failed ({st})")
        warm_times.append(elapsed)

    since = str(payload.get("fingerprint", payload.get("revision", "")))
    changes_times: list[float] = []
    for _ in range(3):
        st, _, elapsed = _http_json(
            "GET",
            f"{base}/api/folders/changes?path={encoded}&since={urllib.parse.quote(since, safe='')}&tab=bench",
        )
        if st != 200:
            raise RuntimeError(f"Warm GET /folders/changes failed ({st})")
        changes_times.append(elapsed)

    return {
        "item_count": len(payload.get("items", [])),
        "api_open_cold_ms": round(cold_ms, 1),
        "api_open_warm_ms": round(statistics.median(warm_times), 1),
        "api_changes_warm_ms": round(statistics.median(changes_times), 1),
    }


def _wait_job_settled(base: str, job_id: str, *, cancel: bool = False, timeout: float = 60.0) -> None:
    if cancel:
        _http_json("POST", f"{base}/api/jobs/{job_id}/cancel")
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        status, data, _ = _http_json("GET", f"{base}/api/jobs/{job_id}")
        if status == 200 and isinstance(data, dict):
            if data.get("status") in {"completed", "failed", "cancelled", "done"}:
                return
        time.sleep(0.1)


def _start_lint_job(base: str, folder: Path, paths: list[str] | None) -> tuple[float, str]:
    encoded = urllib.parse.quote(str(folder), safe="")
    body: dict[str, Any] = {}
    if paths is not None:
        body["paths"] = paths
    status, data, elapsed = _http_json(
        "POST", f"{base}/api/automation/check-caption-rules?path={encoded}", body
    )
    if status == 404:
        # Post-Wave-3 generic operation endpoint.
        op_body: dict[str, Any] = {"folder": str(folder), "settings": {}}
        if paths is not None:
            op_body["paths"] = paths
        status, data, elapsed = _http_json(
            "POST", f"{base}/api/operations/check_caption_rules/start", op_body
        )
    if status != 200 or not isinstance(data, dict):
        raise RuntimeError(f"Starting lint job failed ({status}): {data}")
    return elapsed, str(data["id"])


def _measure_preview_10k(base: str, folder: Path, paths: list[str]) -> float:
    encoded = urllib.parse.quote(str(folder), safe="")
    status, data, elapsed = _http_json(
        "POST",
        f"{base}/api/automation/replace-captions/preview?path={encoded}",
        {
            "paths": paths,
            "mode": "replace",
            "search": "daylight",
            "replacement": "sunlight",
            "use_regex": False,
            "case_sensitive": False,
        },
    )
    if status == 404:
        status, data, elapsed = _http_json(
            "POST",
            f"{base}/api/operations/replace_captions/plan",
            {
                "folder": str(folder),
                "paths": paths,
                "settings": {
                    "mode": "replace",
                    "search": "daylight",
                    "replacement": "sunlight",
                    "use_regex": False,
                    "case_sensitive": False,
                },
            },
        )
    if status != 200:
        raise RuntimeError(f"10k preview/plan failed ({status}): {data}")
    return round(elapsed, 1)


def _measure_export(base: str, sample_dir: Path) -> dict[str, Any]:
    project_path = sample_dir / "sample.video-project.json"
    project = json.loads(project_path.read_text(encoding="utf-8"))
    for source in project["sources"]:
        src_file = sample_dir / source["name"]
        encoded = urllib.parse.quote(str(src_file), safe="")
        st, info, _ = _http_json("GET", f"{base}/api/video-projects/source?path={encoded}")
        if st != 200 or not isinstance(info, dict):
            raise RuntimeError(f"Probe source failed for {source['name']} ({st}): {info}")
        for key in ("size", "modified_us", "duration", "width", "height", "frame_rate", "has_audio"):
            if key in info:
                source[key] = info[key]

    started_wall = time.perf_counter()
    st, state, start_ms = _http_json(
        "POST",
        f"{base}/api/video-projects/exports",
        {"folder": str(sample_dir), "project": project, "project_path": str(project_path)},
    )
    if st != 200 or not isinstance(state, dict):
        raise RuntimeError(f"Start export failed ({st}): {state}")
    export_id = state["id"]
    _log(f"Export started ({round(start_ms, 1)} ms): id={export_id} output={state.get('output_name')}")

    encoded = urllib.parse.quote(str(state.get("folder", sample_dir)), safe="")
    deadline = time.monotonic() + 180.0
    last_log = time.monotonic()
    final_state: dict[str, Any] | None = None
    while time.monotonic() < deadline:
        st, listed, _ = _http_json("GET", f"{base}/api/video-projects/exports?folder={encoded}")
        if st == 200 and isinstance(listed, dict):
            for entry in listed.get("exports", []):
                if entry.get("id") == export_id:
                    if entry.get("status") != "running":
                        final_state = entry
                        break
                    if time.monotonic() - last_log >= 5.0:
                        _log(f"Export progress: {entry.get('progress')}")
                        last_log = time.monotonic()
        if final_state is not None:
            break
        time.sleep(0.1)

    total_ms = (time.perf_counter() - started_wall) * 1000.0
    if final_state is None or final_state.get("status") not in {"completed", "done"}:
        raise RuntimeError(f"Export did not finish cleanly: {final_state}")
    output_path = Path(final_state["output_path"])
    if not output_path.is_file() or output_path.stat().st_size == 0:
        raise RuntimeError(f"Export output missing or empty: {output_path}")
    return {
        "export_start_ms": round(start_ms, 1),
        "export_total_ms": round(total_ms, 1),
        "output_bytes": output_path.stat().st_size,
    }


def _measure_ui(
    node: str, env: dict[str, str], ui_port: int, sample_dir: Path, folder_10k: Path
) -> dict[str, Any]:
    run_env = dict(env)
    run_env["NODE_PATH"] = str(FRONTEND / "node_modules")
    result = subprocess.run(
        [
            node,
            str(UI_SCRIPT),
            f"http://127.0.0.1:{ui_port}",
            str(sample_dir),
            str(folder_10k),
        ],
        cwd=FRONTEND,
        env=run_env,
        capture_output=True,
        text=True,
        check=False,
        timeout=180,
    )
    if result.returncode != 0:
        raise RuntimeError(
            f"UI benchmark failed (exit {result.returncode}):\n{result.stdout}\n{result.stderr}"
        )
    return json.loads(result.stdout)


def run_benchmark() -> dict[str, Any]:
    with tempfile.TemporaryDirectory(prefix="dataforge-bench-", ignore_cleanup_errors=True) as raw:
        root = Path(raw)
        _log("Copying sample_media and generating 10,000-file folder...")
        sample_dir = root / "sample_media"
        shutil.copytree(SAMPLE_MEDIA, sample_dir)

        gen_start = time.perf_counter()
        folder_10k = root / "generated_10k"
        paths_10k = _build_10k_folder(folder_10k)
        gen_ms = round((time.perf_counter() - gen_start) * 1000.0, 1)
        _log(f"Generated 10,000-file folder in {gen_ms} ms")

        api_port = _free_port()
        ui_port = _free_port()
        base = f"http://127.0.0.1:{api_port}"

        _log(f"Starting backend on port {api_port}...")
        backend_proc = _start_backend(api_port, root / "api-run")
        frontend_proc: subprocess.Popen[Any] | None = None
        try:
            _log("Measuring API open (sample_media)...")
            sample_api = _measure_api_open(base, sample_dir)
            _log(f"sample_media API: {sample_api}")

            _log("Measuring API open (generated_10k)...")
            big_api = _measure_api_open(base, folder_10k)
            _log(f"generated_10k API: {big_api}")

            _log("Measuring job start (sample_media whole folder)...")
            sample_job_ms, job_id = _start_lint_job(base, sample_dir, None)
            _log(f"sample_media job_start_whole_ms={round(sample_job_ms, 1)}")
            _wait_job_settled(base, job_id)

            _log("Measuring job start (generated_10k whole folder)...")
            big_job_whole_ms, job_id = _start_lint_job(base, folder_10k, None)
            _log(f"generated_10k job_start_whole_ms={round(big_job_whole_ms, 1)}")
            _wait_job_settled(base, job_id, cancel=True)

            _log("Measuring job start (generated_10k explicit 10k paths)...")
            big_job_selected_ms, job_id = _start_lint_job(base, folder_10k, paths_10k)
            _log(f"generated_10k job_start_selected_10k_ms={round(big_job_selected_ms, 1)}")
            _wait_job_settled(base, job_id, cancel=True)

            _log("Measuring preview/plan (generated_10k explicit 10k paths)...")
            big_preview_10k_ms = _measure_preview_10k(base, folder_10k, paths_10k)
            _log(f"generated_10k job_preview_10k_ms={big_preview_10k_ms}")

            _log("Measuring timeline export (sample_media)...")
            export_stats = _measure_export(base, sample_dir)
            _log(f"export: {export_stats}")

            _log("Restarting backend on a fresh port + starting Vite for UI/scroll benchmark...")
            _terminate_tree(backend_proc)
            ui_api_port = _free_port()
            backend_proc = _start_backend(ui_api_port, root / "ui-run")
            _log(f"Fresh backend ready on port {ui_api_port}; starting Vite on port {ui_port}...")
            frontend_proc, node, env = _start_frontend(ui_api_port, ui_port, root / "ui-run")
            _log("Running Playwright UI open + scroll benchmark...")
            ui_stats = _measure_ui(node, env, ui_port, sample_dir, folder_10k)
            _log(f"ui: {ui_stats}")
        finally:
            if frontend_proc is not None:
                _terminate_tree(frontend_proc)
            _terminate_tree(backend_proc)

        return {
            "setup_10k_generation_ms": gen_ms,
            "sample_media": {
                **sample_api,
                "job_start_whole_ms": round(sample_job_ms, 1),
                **export_stats,
                **ui_stats["sample_media"],
            },
            "generated_10k": {
                **big_api,
                "job_start_whole_ms": round(big_job_whole_ms, 1),
                "job_start_selected_10k_ms": round(big_job_selected_ms, 1),
                "job_preview_10k_ms": big_preview_10k_ms,
                **ui_stats["generated_10k"],
            },
        }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--serve", nargs=2, metavar=("PORT", "RUN_DIR"), help=argparse.SUPPRESS)
    parser.add_argument("--json-out", type=Path, help="Optional path to write raw JSON results.")
    args = parser.parse_args()

    if args.serve:
        return _run_server(int(args.serve[0]), Path(args.serve[1]))

    results = run_benchmark()
    text = json.dumps(results, indent=2)
    if args.json_out is not None:
        args.json_out.write_text(text + "\n", encoding="utf-8", newline="\n")
    print(text)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
