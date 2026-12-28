# Getting started

[Documentation](README.md)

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

DataForge runs on Windows 10/11, Linux, or macOS.

### Hardware

| Need | Minimum | Recommended |
| --- | --- | --- |
| CPU | 64-bit dual-core | 8 cores, 16 threads |
| Memory | About 8 GB RAM | 64 GB RAM |
| Disk | About 2 GB for the app, plus datasets and thumbnail cache | NVMe SSD with about 100 GB free for models |
| GPU | None | NVIDIA with 24 GB VRAM |

The minimum covers browsing, manual captioning, editing, and local checks; DataForge itself needs no GPU. The recommended column runs the full suite on one machine: Auto-caption with the [recommended model](configuration.md#tested-models) and ComfyUI processing and [generative fill](comfyui.md#generative-fill). Training in AI-Toolkit or Fizgig has its own requirements.

- **Vision model.** Qwen4 35B A3B at `UD-Q4_K_XL` is about 37 GB with its projector. As a mixture-of-experts model, its experts can sit in system RAM while the GPU holds the rest, context, and media input.
- **ComfyUI.** The generative fill models are about 18 GB. ComfyUI moves models between VRAM and RAM, so 64 GB RAM lets it share the machine with a loaded vision model.
- **CPU.** Video exports, splitting, resizing, and the other [heavy jobs](user-guide.md#running-and-history) run FFmpeg and image work on the processor.
- **Smaller setups.** With less VRAM or RAM, choose a smaller model or quantization, lower the [media input budgets](configuration.md#media-input-budgets), or stop the model server while ComfyUI runs.

### Software

| Need | Minimum | Windows setup supplies | CI uses |
| --- | --- | --- | --- |
| Python | 3.14.x, any final release | 3.14.11 | 3.14.11 |
| Node | 26.x LTS, with npm | The release pinned in [`.node-version`](../.node-version) | The release pinned in [`.node-version`](../.node-version) |
| FFmpeg | 9.0.x | 9.0.2 (x64 only) | Exactly 9.0.3 |

- **FFmpeg** is needed for video and audio work. The build must include `drawtext`, `libmp3lame`, `libvorbis`, `libopus`, and `libwebp_anim`.
- **Browser playback** depends on the browser's codec support.

### FFmpeg selection

DataForge uses the most-patched 9.0.x it finds in `.ffmpeg/bin` inside the project, on PATH, or bundled with its backend packages, preferring them in that order on a tie. Other release series are rejected. The bundled copy is a 9.0.x on every platform; Apple Silicon gets 9.0.0, which lacks the point-release fixes, so DataForge logs a warning while it is the only one available.

## Install and run

Get the project from the [repository](https://github.com/cupraai/dataforge), with **Code > Download ZIP** extracted to a writable folder or with Git, and run the commands below from that folder.

### Windows

1. Run `setup.bat` once. It installs everything inside the project folder, so no global Python or Node is needed:
    - portable Python 3.14.11 in `.python/` and Node 26 LTS in `.node/`;
    - on x64, a checksum-verified FFmpeg 9.0.2 in `.ffmpeg/`;
    - the backend virtual environment `backend/.venv`, all dependencies, and the generated frontend API files.
2. Run `start.bat`. It builds the UI when needed, starts the server, and opens `http://localhost:18081`.

### Linux and macOS

1. Install Python 3.14.x and a supported Node version with npm; see [Requirements](#requirements). FFmpeg 9.0.x on PATH is optional when the bundled copy passes setup's FFmpeg check; see [FFmpeg selection](#ffmpeg-selection).
2. From the project folder, run:

   ```bash
   ./scripts/setup.sh
   ./scripts/start.sh
   ```

**Choosing a Python.** `.python-version` records 3.14.11, the release CI and Windows setup use.

- **With pyenv.** Run `pyenv install 3.14.11` and `pyenv local 3.14.11`.
- **Another installed 3.14.x.** Run `DATAFORGE_PYTHON=/path/to/python3.14 ./scripts/setup.sh`.
- **Existing virtual environment.** Setup rebuilds one that uses another release series or a prerelease.

### Launcher options

The production launcher serves the built UI and API together, without hot reload. It builds the UI on the first start and again only when sources or dependencies change. `start.bat` forwards flags to `scripts/start.ps1`.

| Windows | Linux and macOS | Effect |
| --- | --- | --- |
| `-Rebuild` | `--rebuild` | Force a UI rebuild |
| `-NoBuild` | `--no-build` | Use the existing build; fails if there is none |
| `-NoBrowser` | `--no-browser` | Do not open a browser |
| `-Detach` | `--detach` | Exit once ready; stop later with `stop.bat` or `./scripts/stop.sh` |

To change the port, set `DATAFORGE_UI_PORT` in `.env` and restart; see [server settings](configuration.md#server-storage-and-logging). For hot reload, see [Development](development.md).

## Open your first dataset

Open [`sample_media/`](../sample_media/) to try DataForge on an example dataset: captioned and uncaptioned images, videos, and audio, flagged captions, a duplicate pair, quality findings, folder instructions, caption rules, a ComfyUI result ready for review, a [video editor](video-editor.md) project, and a [Studio](studio.md) story.

- Captions autosave as a `.txt` file beside the media.
- **Lint captions** checks [caption rules](user-guide.md#caption-rules) locally, with no model.
- **Auto-caption**, **Edit captions**, and **Verify captions** need a [connected model](configuration.md#connect-a-vision-model); Auto-caption also needs a **System prompt** in the folder or a parent.
- **Review** opens flagged captions, duplicate groups, quality findings, and staged ComfyUI results.
- Jobs run on the selection, else what the search and filters show, else the whole folder; see [job scope](user-guide.md#scope).

On macOS, use `⌘` instead of `Ctrl` for shortcuts.

## Stop, restart, and update

**Stop.** Press a key in the launcher window, close it, or press `Ctrl+C`. For a detached server, or one left running after its console closed, run `stop.bat` or `./scripts/stop.sh` after stopping any supervising launcher.

**Update** with the app stopped.

**Git clone.** Run `update.bat` on Windows or `./scripts/update.sh` on Linux and macOS, then start again. It needs [Git](https://git-scm.com/downloads) on PATH, pulls the current branch, and reruns setup when a runtime or backend dependency changed. It stops without changing anything on local commits, or on local edits the update would overwrite.

**ZIP install.**

1. Extract a new copy.
2. Move over your `.env`, custom presets, and `backend/data/` (settings, history, and cache).
3. Run setup in the new copy.

Datasets stay where they are. The launcher rebuilds the UI when dependencies change; run setup again after a runtime upgrade or when the launcher asks.

## Troubleshooting

### Setup problems

- **Setup cannot find Python or Node.** On Windows, setup downloads both; read the download error it reports. On Linux and macOS, install supported versions and rerun setup, with `DATAFORGE_PYTHON` if needed.
- **Python is outside the supported 3.14.x series.** On Windows, run `setup.bat`. On Linux and macOS, install any final 3.14.x release and rerun `./scripts/setup.sh`. Other release series and prereleases are rejected, and setup recreates a backend virtual environment built with one.
- **Setup cannot find FFmpeg 9.0.x.** Install a 9.0.x build, put its binary folder on PATH, and run setup again. A global 7.x, 8.x, 9.1, or unversioned development build does not count.
    - The build must include the `drawtext` filter (libfreetype and libharfbuzz) for watermarking, `libmp3lame`, `libvorbis`, and `libopus` for MP3, OGG, and Opus audio edits, and `libwebp_anim` (libwebp) for animated WebP watermarks.
    - On Windows x64, setup installs a matching build into `.ffmpeg/`. To repair it, delete that folder and run setup again.
    - Check which FFmpeg DataForge selects with `backend/.venv/Scripts/python scripts/check_ffmpeg.py` on Windows or `backend/.venv/bin/python scripts/check_ffmpeg.py` on Linux and macOS.
- **Setup refuses the folder on Windows.** npm's Windows scripts cannot run from a path containing `&` or `^`. Move DataForge to a folder without them; spaces are fine.
- **The backend venv does not start.** The folder was moved or renamed after setup, or the Python it was built with is gone. Run setup again; it rebuilds the venv.
- **Shell scripts will not run.** An extracted ZIP may lose executable permissions; run `bash scripts/setup.sh` and `bash scripts/start.sh` instead.

### Startup problems

- **No build with `--no-build`.** Start once without that option, or build with `cd frontend && npm run build` after setup.
- **A port is in use.** Close an earlier launcher or stop a leftover DataForge server, or choose another `DATAFORGE_API_PORT` or `DATAFORGE_UI_PORT`. The launchers and the stop script only stop a DataForge server started from this folder, never another program or another copy of DataForge.
- **The app says "Backend unreachable".** The server stopped or never started. Start it again; the page reconnects by itself. If it keeps stopping, read the launcher output.
- **The server never becomes ready.** Read the server output for incomplete setup, a missing build, or a port conflict. For problems after startup, see [configuration troubleshooting](configuration.md#troubleshooting).

## Run without the launchers

Install supported Python and Node versions yourself, then run from the project root.

Linux and macOS:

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

Windows, with Python 3.14.x on PATH:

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

Open `http://localhost:18081`; rebuild the UI after frontend changes, and stop the server with `Ctrl+C`.
