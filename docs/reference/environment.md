# Environment, server & sensors

[Documentation](../README.md)

Complete reference for `.env` loading and precedence, server networking and security protections, storage and logging paths, data sent to integrations, and Windows hardware sensor setup.

- [How settings are loaded](#how-settings-are-loaded)
- [Server, storage, and logging](#server-storage-and-logging)
  - [Network and security guard](#network-and-security-guard) · [Storage and history](#storage-and-history) · [Logging](#logging)
- [Complete environment variable index](#complete-environment-variable-index)
- [Data sent to integrations](#data-sent-to-integrations)
- [Hardware sensors on Windows](#hardware-sensors-on-windows)

## How settings are loaded

To supply startup options or environment defaults outside the Settings UI:

1. Copy [`.env.example`](../../.env.example) to `.env` in the repository root.
2. Uncomment and edit the variables you want.
3. Restart DataForge (all environment changes take effect on startup).

`.env` is gitignored—store API keys and machine-specific paths there, never in tracked source files.

For any setting that also appears in **Settings** (`Ctrl+,`), the **first** source in this list wins:

1. Value **Saved** in **Settings** (SQLite database)
2. Environment variable set in the OS or shell
3. Project-root `.env` (or `backend/.env` **only** if project-root `.env` does not exist; the two files are never merged)
4. Built-in default

> [!IMPORTANT]
> - To let an `.env` value take over after you previously saved a value in **Settings**, click the reset arrow beside **Saved** inside Settings.
> - A blank, malformed, or out-of-range environment value for a Settings-backed field silently falls back to the built-in default. An invalid bind address or path in an environment-only variable can prevent the server from starting.
> - Relative path overrides resolve against the backend working directory (`backend/`), so prefer **absolute paths** in `.env`.

## Server, storage, and logging

### Network and security guard

| Variable | Default | Where | Effect |
| --- | --- | --- | --- |
| `DATAFORGE_UI_PORT` | `18081` | env | Combined UI + API port in production; Vite dev port in development (`1`–`65535`) |
| `DATAFORGE_API_PORT` | `18080` | env | Backend API port in development only (`1`–`65535`) |
| `DATAFORGE_API_HOST` | `127.0.0.1` | env | Bind interface for `dev_server.py` and `prod_server.py` (do not set to an empty string) |
| `DATAFORGE_SERVE_UI` | off | env | Serve `frontend/dist` from FastAPI (`0`/`false`/`no`/`off`/blank = off; any other value = on; set automatically by `prod_server.py`) |

> [!CAUTION]
> Binding `DATAFORGE_API_HOST` to a non-loopback address (such as `0.0.0.0`, `::`, or a LAN IP) exposes your datasets to devices that can reach that interface. DataForge has no built-in login or multi-user authentication.

Even when bound to a non-loopback address, DataForge's request guard enforces local browser protections:

- Accepts requests only for loopback hostnames and the bound address (any hostname when bound to `0.0.0.0` or `::`).
- Refuses cross-origin state-changing requests **and** cross-site `GET`/`HEAD` requests to `/api` (checking `Origin` and `Sec-Fetch-Site: cross-site`).
- Sends `Cross-Origin-Resource-Policy: same-site` on `/api` responses. The Vite development proxy always connects over loopback.

### Storage and history

| Variable | Default | Where | Valid range / notes |
| --- | --- | --- | --- |
| `DATAFORGE_DATA_DIR` | `backend/data/` | env | Base directory for DB, logs, thumbnails, and fill cache; individual overrides below take precedence |
| `DATAFORGE_DB_PATH` | `backend/data/app.db` | env | SQLite database for settings, jobs, stars, favorites, versions, and notifications |
| `DATAFORGE_THUMBNAIL_CACHE` | `backend/data/thumbnails/` | env | Folder for image/video thumbnails, HEIC/TIFF WebP renditions, and audio edit preview proxies |
| `DATAFORGE_THUMBNAIL_CACHE_MAX_MB` | `2048` | Settings > Data > Storage | Cache ceiling in MiB (`0`–`1,048,576`; `0` = unlimited; evicts least-recently-used first) |
| `DATAFORGE_FILL_RESULTS` | `backend/data/fill_results/` | env | Unkept generative fill results (results older than 24 hours are swept when a subsequent fill starts) |
| `DATAFORGE_JOB_HISTORY_DAYS` | `30` | Settings > Data > History | Days to retain finished jobs (`0`–`36,500`; `0` = keep forever; running jobs never pruned) |
| `DATAFORGE_NOTIFICATION_HISTORY_DAYS` | `3` | Settings > Data > History | Days to retain notifications (`0`–`36,500`; `0` = disable age pruning; list capped at 50 entries) |

Directories are created automatically on startup. History pruning runs on startup, hourly, and immediately when retention settings change.

> [!NOTE]
> Overriding `DATAFORGE_DB_PATH` also relocates `watermark.png` (saved in the same directory as the SQLite database rather than `DATAFORGE_DATA_DIR`).

### Logging

| Variable | Default | Where | Effect |
| --- | --- | --- | --- |
| `DATAFORGE_LOG_LEVEL` | `WARNING` | env | Python log level (`DEBUG`, `INFO`, `WARNING`, `ERROR`; unknown names fall back to `WARNING`) |

- **Access logs.** In development (`dev_server.py`), `DATAFORGE_LOG_LEVEL=INFO` logs every HTTP request (including UI health checks). In production (`prod_server.py`), HTTP access logging stays off by default even at `INFO` unless you pass `--access-log`.
- **Log files.** Console logs mirror to `<DATAFORGE_DATA_DIR>/logs/backend.log` with two 5 MB rotated backups. Native crashes write thread tracebacks to `<DATAFORGE_DATA_DIR>/logs/crash.log`.

## Complete environment variable index

Every environment variable recognized by DataForge is linked to its full specification below:

- **Server, storage, history, logging:** Listed in [Server, storage, and logging](#server-storage-and-logging) above.
- **Vision model (`OPENAI_*`, `DRAFT_CAPTION_THRESHOLD`, `IMAGE_MAX_PIXELS`, `VIDEO_*`):** [Vision models](../integrations/vision-models.md#vision-model-settings) (23 Settings-backed + `OPENAI_TIMEOUT`).
- **ComfyUI & Generative fill (`COMFY_*`):** [ComfyUI](../integrations/comfyui.md#connect-comfyui) and [ComfyUI presets & fill setup](../integrations/comfyui-presets.md#presets-and-settings) (7 Settings-backed + 3 env-only).
- **Training monitors (`OSTRIS_*`, `FIZGIG_BASE_URL`):** [AI-Toolkit](../integrations/ai-toolkit.md#variables-and-local-requirements) and [Fizgig](../integrations/fizgig.md#variables-and-local-requirements).
- **Development, launchers, and tests (`DATAFORGE_PYTHON`, `DATAFORGE_RELOAD`, `DATAFORGE_DISABLE_DOTENV`, `DATAFORGE_COMPUTE_MODE`, `DATAFORGE_DISABLE_TRASH`, `NO_COLOR`):** [Development variables](../development.md#development-variables).

## Data sent to integrations

All default endpoints point to `127.0.0.1` so nothing leaves your machine unless you point a service URL at a remote host (in which case that host's privacy and logging policies apply):

| Integration | Setting | What DataForge sends |
| --- | --- | --- |
| **Vision model** | `OPENAI_API_BASE_URL` | **Auto-caption:** downscaled JPEG image/video frames (first 15 s), draft caption (if any), `.sysprompt`, and optionally 15 s of 16 kHz mono WAV audio.<br>**Verify captions:** downscaled frames, caption, instruction, and optional `.sysprompt` (never audio).<br>**Edit captions:** caption, instruction, optional `.sysprompt`, and downscaled frames only when **Send media** is on (never audio). |
| **ComfyUI** | `COMFY_BASE_URL` | **Edit files:** source media, reference files, and workflow inputs.<br>**Generate / Showcase / Studio:** prompts, workflow inputs, start files, and references.<br>**Generative fill:** ~1 MP crop around selection, binary mask, and instruction. |
| **AI-Toolkit** | `OSTRIS_BASE_URL` | **No dataset media or captions.** Queries job/queue status and sends save-checkpoint requests; samples, loss, and stopping read local files directly. |
| **Fizgig** | `FIZGIG_BASE_URL` | **No dataset media or captions.** Local-only status/queue/stop requests; samples read local files directly. |

## Hardware sensors on Windows

DataForge surfaces live hardware telemetry in two places:

- **Status bar popover:** GPU load, VRAM, temperature, and power (`nvidia-smi` on NVIDIA; unified GPU load & shared memory on macOS), plus CPU load, temperature, package power, and RAM.
- **Settings > About > Performance:** All of the above plus live sparklines, per-thread CPU load, per-program VRAM usage, disk, and network telemetry.

On **Linux**, DataForge reads CPU temperature and package power from kernel `hwmon`/RAPL interfaces where readable (package power typically requires root). On **macOS**, unprivileged processes cannot read CPU temperature or power, so those stay blank.

On **Windows**, unprivileged programs cannot read CPU temperature or package power natively. DataForge provides an optional administrator installer that sets up a local sensor task using the third-party [PawnIO](https://pawnio.eu) driver (supported on **Intel** and **AMD Ryzen** x64 CPUs only; Windows ARM64 is not supported).

> [!CAUTION]
> **Read before installing Windows hardware sensors:**
> - **Third-party kernel driver.** DataForge does not ship PawnIO, but the installer downloads and installs the official signed PawnIO setup (pinned version `2.2.0`, SHA-256 verified, installed silently—skipping PawnIO's GPL-2.0 copyright window) plus the matching `IntelMSR` or `AMDFamily17` module from [PawnIO.Modules](https://github.com/namazso/PawnIO.Modules) (`0.2.11`, SHA-256 verified).
> - **Privileged access.** `IntelMSR` permits only a fixed allowlist of MSRs, whereas `AMDFamily17` can read arbitrary AMD SMN registers. Only `SYSTEM` and Administrators can access the driver, and DataForge's sensor script only performs reads.
> - **Game anti-cheat.** Some kernel-level game anti-cheat software flags or blocks systems with PawnIO installed.

**Install:** Right-click `scripts\install-hardware-sensors.bat` and choose **Run as administrator**, or run from an elevated terminal at the project root:

```bat
scripts\install-hardware-sensors.bat
```

- Registers the **DataForge hardware sensors** scheduled task (replacing the older **DataForge CPU temperature** task; re-run if you installed the older temperature-only task).
- Runs at Windows startup as `SYSTEM` (above-normal priority), polling every 1 second into `%ProgramData%\DataForge\sensors\sensors.json` with locked ACLs (`SYSTEM` + Administrators full control, Users read-only; rejects symlinks/junctions). Applies automatic Tctl offsets on older Ryzen/Threadripper models and discards implausible values (`≤ 0` or `> 125 °C`, `< 0` or `> 1000 W`).
- DataForge reads `sensors.json` without elevation and hides readings older than 10 seconds. If the installer cannot read valid sensors on first test, it automatically removes the task; reboot and re-run if Windows requests a restart.

**Uninstall** the task and `%ProgramData%\DataForge\sensors\` from an elevated terminal (PawnIO itself stays installed in case other monitoring tools use it—uninstall PawnIO from Windows **Installed apps** if nothing else needs it):

```bat
scripts\install-hardware-sensors.bat -Uninstall
```
