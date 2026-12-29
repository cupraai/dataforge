# Getting started

[Documentation](README.md)

Install DataForge, open your first dataset, and learn how to update or troubleshoot startup.

- [Requirements](#requirements)
  - [Hardware](#hardware) · [Software](#software) · [FFmpeg selection](#ffmpeg-selection)
- [Install and run](#install-and-run)
  - [Windows](#windows) · [Linux and macOS](#linux-and-macos) · [Launcher options](#launcher-options)
- [Open your first dataset](#open-your-first-dataset)
- [Stop, restart, and update](#stop-restart-and-update)
- [Troubleshooting](#troubleshooting)
  - [Setup problems](#setup-problems) · [Startup problems](#startup-problems)
- [Run without the launchers](#run-without-the-launchers)

## Requirements

DataForge runs on **Windows 10/11**, **Linux**, and **macOS**.

### Hardware

| Component | Minimum (local gallery & editing) | Recommended (local gallery + AI suite) |
| --- | --- | --- |
| CPU | 64-bit dual-core | 8 cores, 16 threads |
| Memory | 8 GB RAM | 64 GB RAM |
| Disk | ~2 GB for the app, plus datasets and thumbnail cache | NVMe SSD with ~100 GB free for models |
| GPU | None | NVIDIA with 24 GB VRAM |

DataForge itself does not require a GPU—browsing, manual captioning, rule linting, quick editing, and the video editor all run on CPU. The recommended spec runs DataForge together with local AI services on one machine:

- **Vision model.** [Qwen4 35B A3B](integrations/vision-models.md#tested-models) at `UD-Q4_K_XL` is ~37 GB including its multimodal projector. Because it is a mixture-of-experts model, inactive experts can live in system RAM while VRAM holds active layers, context, and image tokens.
- **ComfyUI.** The Qwen-Image 2.1 [generative fill](integrations/comfyui-presets.md#generative-fill-setup) models total ~18 GB. ComfyUI offloads between VRAM and RAM, so 64 GB RAM lets it coexist with a loaded vision model.
- **CPU.** Video exports, splitting, resizing, duplicate hashing, and other [CPU-heavy jobs](guides/automation.md#heavy-job-concurrency) run FFmpeg and imaging work on CPU threads.
- **Smaller machines.** With less VRAM or RAM, choose a smaller model or quantization, lower the [media input budgets](integrations/vision-models.md#media-input-budgets), or stop the vision server while running ComfyUI.

Training in [AI-Toolkit](integrations/ai-toolkit.md) or [Fizgig](integrations/fizgig.md) has its own hardware requirements.

### Software

| Runtime | Requirement | Windows setup supplies | CI verifies |
| --- | --- | --- | --- |
| Python | 3.14.x (any final release) | 3.14.11 | 3.14.11 |
| Node.js | 26.x LTS with npm | Pinned in [`.node-version`](../.node-version) | Pinned in [`.node-version`](../.node-version) |
| FFmpeg | 9.0.x | 9.0.2 (Windows x64 only) | 9.0.3 |

- **FFmpeg capabilities.** Required for video/audio editing, video exports, splitting, audio captioning, and animated WebP/video watermarking. The build must include the `drawtext` filter (`libfreetype` + `libharfbuzz`) and encoders `libmp3lame`, `libvorbis`, `libopus`, and `libwebp_anim`.
- **Browser playback.** In-browser video playback depends on the codecs your browser supports; incompatible files can be converted to H.264 inside DataForge.

### FFmpeg selection

DataForge automatically picks the **highest patch version of FFmpeg 9.0.x** it finds across three locations, breaking ties in this order:

1. `.ffmpeg/bin` inside the project folder (installed by Windows x64 setup)
2. `PATH`
3. The 9.0.x binary bundled with DataForge's backend Python packages

> [!IMPORTANT]
> Only the **FFmpeg 9.0.x** release series is accepted. Global 7.x, 8.x, 9.1, or unversioned development builds are ignored. On Apple Silicon, the bundled copy is `9.0.0`, so DataForge logs a warning until a newer 9.0.x build is placed on `PATH`.

Check which binary DataForge selects at any time:

```bash
backend/.venv/Scripts/python scripts/check_ffmpeg.py   # Windows
backend/.venv/bin/python scripts/check_ffmpeg.py       # Linux / macOS
```

## Install and run

Clone the [repository](https://github.com/cupraai/dataforge) with Git, or download a ZIP via **Code > Download ZIP** and extract it to a writable folder. Run all commands below from the project root.

### Windows

> [!WARNING]
> Do not place DataForge in a folder path containing `&` or `^`. npm's Windows batch wrappers fail on those characters (spaces are fine).

1. Run `setup.bat` once. It keeps every runtime self-contained inside the project folder so nothing needs to be installed globally:
   - Portable Python 3.14.11 in `.python/` and Node 26 LTS in `.node/` (checksum-verified).
   - On Windows x64, checksum-verified FFmpeg 9.0.2 in `.ffmpeg/` (Windows ARM64 uses a 9.0.x build on `PATH` or the bundled copy).
   - The `backend/.venv` virtual environment, Python & npm dependencies, and generated frontend API types.
2. Run `start.bat`. It builds the UI on first launch (and automatically whenever frontend sources or dependencies change), starts the server, and opens `http://127.0.0.1:18081` (also reachable as `http://localhost:18081`).

### Linux and macOS

1. Install any final **Python 3.14.x** release and a **Node 26.x LTS** release with `npm`. Installing FFmpeg 9.0.x on `PATH` is optional if the bundled copy passes setup's FFmpeg check (see [FFmpeg selection](#ffmpeg-selection)).
2. From the project root, run:

   ```bash
   ./scripts/setup.sh
   ./scripts/start.sh
   ```

**Choosing a specific Python interpreter:**

- **With pyenv:** run `pyenv install 3.14.11` and `pyenv local 3.14.11` (matching [`.python-version`](../.python-version)).
- **With an explicit path:** run `DATAFORGE_PYTHON=/path/to/python3.14 ./scripts/setup.sh`.
- **Upgrading an existing venv:** setup automatically recreates `backend/.venv` if it was built with a different Python series or a prerelease.

### Launcher options

The production launcher serves the built UI and API from a single process without hot reload. `start.bat` forwards flags directly to `scripts/start.ps1`.

| Windows (`start.bat`) | Linux and macOS (`./scripts/start.sh`) | Effect |
| --- | --- | --- |
| `-Rebuild` | `--rebuild` | Force a clean frontend UI rebuild |
| `-NoBuild` | `--no-build` | Reuse the existing UI build (fails if none exists) |
| `-NoBrowser` | `--no-browser` | Start the server without opening a browser tab |
| `-Detach` | `--detach` | Return to the shell once ready; stop later with `stop.bat` / `./scripts/stop.sh` |

`-Rebuild` / `--rebuild` and `-NoBuild` / `--no-build` cannot be combined. To change the listening port, set `DATAFORGE_UI_PORT` in `.env` and restart; see [Server, storage, and logging](reference/environment.md#server-storage-and-logging). For development hot reload, see [Development](development.md#run-with-hot-reload).

## Open your first dataset

DataForge ships with [`sample_media/`](../sample_media/)—a ready-to-explore dataset containing captioned and uncaptioned images, videos, and audio, flagged caption issues, a duplicate pair, a quality finding, `.sysprompt` and `.captionrules`, a staged ComfyUI candidate, a [video editor](video-editor/index.md) project, and a [Studio](studio/index.md) story.

1. Open `sample_media/` in DataForge (click the folder breadcrumb or press `Ctrl+P` and paste the path).
2. Click any card to open the **Inspector** and edit its caption—changes autosave directly to its `.txt` (or `.json`) sidecar.
3. Open the **Review** tab to step through flagged captions, duplicates, quality findings, and the staged ComfyUI candidate.
4. Click **Run job** and try **Lint captions**—it checks [`sample_media/.captionrules`](../sample_media/.captionrules) locally with no AI model required.
5. Open `video_project` or `studio_project` from the shelf above the gallery to try the [Video editor](video-editor/index.md) and [Studio](studio/index.md).

> [!TIP]
> On macOS, use `⌘` in place of `Ctrl` and `⌥` in place of `Alt` for shortcuts (word completion stays `Ctrl+Space`). Press `?` anywhere outside a text box to view the shortcut sheet for the active workspace, or see the full [Keyboard shortcuts reference](reference/shortcuts.md).

When you are ready for AI-assisted workflows:

- Connect an OpenAI-compatible vision server for **Auto-caption**, **Edit captions**, and **Verify captions**—see [Vision models](integrations/vision-models.md). Auto-caption also requires a `#`-headed [system prompt](guides/captions.md#folder-instructions) in the folder or an ancestor folder.
- Connect ComfyUI for **Run ComfyUI workflow**, **LoRA showcase**, **Generative fill**, and **Studio**—see [ComfyUI](integrations/comfyui.md).

## Stop, restart, and update

### Stop

Press any key in the launcher console, close it, or press `Ctrl+C`. For a detached server (or one left running after its terminal closed), run `stop.bat` on Windows or `./scripts/stop.sh` on Linux and macOS after stopping any supervising launcher.

> [!NOTE]
> The stop scripts only stop DataForge server processes started from **this** repository folder—they never terminate other applications or other copies of DataForge. On Linux and macOS, `stop.sh` requires `lsof` or `ss`.

### Update

Stop DataForge before updating.

- **Git clone:** Run `update.bat` (Windows) or `./scripts/update.sh` (Linux and macOS), then launch DataForge again. The updater requires `git` on `PATH`, runs a fast-forward pull (`git pull --ff-only`, non-interactive), and automatically reruns setup when Python, Node, setup scripts, or backend requirements change. It refuses to overwrite local commits or conflicting local edits.
- **ZIP install:**
  1. Extract the new release into a fresh folder.
  2. Copy over your `.env`, custom presets from `comfy_workflows/`, and `backend/data/` (settings, history, and caches).
  3. Run setup (`setup.bat` or `./scripts/setup.sh`) in the new copy.

Your dataset folders stay wherever you keep them. On launch, the launcher automatically syncs `node_modules` and rebuilds the UI whenever frontend files or lockfiles changed.

## Troubleshooting

### Setup problems

- **Setup cannot find Python or Node.** On Windows, setup downloads both automatically—read the download error reported in the console. On Linux and macOS, install supported versions and rerun `./scripts/setup.sh` (with `DATAFORGE_PYTHON=/path/to/python3.14` if needed).
- **Python version rejected.** Only final `3.14.x` releases are accepted; prereleases and other series are rejected. On Windows run `setup.bat`; on Linux/macOS install Python 3.14.x and rerun setup (setup automatically rebuilds incompatible venvs).
- **Setup cannot find FFmpeg 9.0.x.** Install an FFmpeg 9.0.x build with `drawtext`, `libmp3lame`, `libvorbis`, `libopus`, and `libwebp_anim`, put its `bin/` folder on `PATH`, and rerun setup. On Windows x64, delete `.ffmpeg/` and rerun `setup.bat` to repair the bundled download. Verify selection with `scripts/check_ffmpeg.py`.
- **Setup refuses the folder on Windows.** Move DataForge to a path without `&` or `^`.
- **The backend venv will not start.** Moving or renaming the DataForge folder (or deleting the system Python it pointed to) breaks venv shims. Rerun setup to rebuild `backend/.venv`.
- **Shell scripts lack execute permission.** Extracting a ZIP on Linux or macOS can strip `+x`; run `bash scripts/setup.sh` and `bash scripts/start.sh` instead.

### Startup problems

- **No UI build with `--no-build`.** Start once without `--no-build`, or build manually with `cd frontend && npm run build`.
- **Port already in use.** Close an earlier DataForge launcher, run the stop script, or set a different `DATAFORGE_UI_PORT` / `DATAFORGE_API_PORT` in `.env`.
- **Browser shows "Backend unreachable".** The backend stopped or failed to start. Restart the launcher—the browser reconnects automatically once the server responds.
- **Server never becomes ready.** Check the console output (or `backend/data/logs/backend.log`) for incomplete setup, a missing UI build, an invalid `.env` bind address/path, or a port conflict.

For vision-model, ComfyUI, or training connection issues after startup, see the troubleshooting sections in [Vision models](integrations/vision-models.md#troubleshooting), [ComfyUI](integrations/comfyui.md#troubleshooting), [AI-Toolkit](integrations/ai-toolkit.md#troubleshooting), and [Fizgig](integrations/fizgig.md#troubleshooting).

## Run without the launchers

If you manage Python 3.14.x and Node 26 LTS yourself, run these commands from the project root.

**Linux and macOS:**

```bash
python3.14 -m venv backend/.venv
backend/.venv/bin/python scripts/py_version.py
backend/.venv/bin/python -m pip install -r backend/requirements.txt -r backend/requirements-dev.txt
backend/.venv/bin/python scripts/check_ffmpeg.py
cd frontend && npm ci && cd ..
backend/.venv/bin/python scripts/generate_types.py
cd frontend && npm run build && cd ..
backend/.venv/bin/python scripts/prod_server.py
```

**Windows (PowerShell, with Python 3.14.x and Node 26 LTS on `PATH`):**

```powershell
python -m venv backend/.venv
backend/.venv/Scripts/python scripts/py_version.py
backend/.venv/Scripts/python -m pip install -r backend/requirements.txt -r backend/requirements-dev.txt
backend/.venv/Scripts/python scripts/check_ffmpeg.py
cd frontend; npm ci; cd ..
backend/.venv/Scripts/python scripts/generate_types.py
cd frontend; npm run build; cd ..
backend/.venv/Scripts/python scripts/prod_server.py
```

Open `http://localhost:18081`. Rebuild `frontend/` after frontend source changes, and press `Ctrl+C` to stop `prod_server.py`.
