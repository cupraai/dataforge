# <img src="docs/assets/anvil-buddy.svg" width="48" height="36" align="absmiddle" alt=""> DataForge

**A local gallery, editor, storyboard studio, and automation workspace for image and video datasets.**

[![Checks](https://github.com/cupraai/dataforge/actions/workflows/checks.yml/badge.svg)](https://github.com/cupraai/dataforge/actions/workflows/checks.yml)
[![License](https://img.shields.io/badge/license-Apache_2.0-blue.svg)](LICENSE)
[![Python](https://img.shields.io/badge/python-3.14.x-3776AB?logo=python&logoColor=white)](https://www.python.org/)
[![Node](https://img.shields.io/badge/node-26_LTS-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20Linux%20%7C%20macOS-lightgrey)](docs/getting-started.md#requirements)

![DataForge gallery showing sample images, videos, audio, and projects on the shelf, with one image open in the inspector showing a caption issue.](docs/assets/images/gallery.webp)

Browse, caption, review, edit, storyboard, and assemble datasets for LoRA training and fine-tuning. Open any folder on disk: captions live as plain `.txt` (or `.json`) files directly beside your media, so there is no library to import into and no lock-in.

## Quick start

[Download and extract the project](docs/getting-started.md#install-and-run), or clone it with Git, then run from the project root:

| Platform | Run | Notes |
| --- | --- | --- |
| Windows | `setup.bat` once, then `start.bat` | Installs portable Python, Node, and FFmpeg inside the project folder; no global installs needed |
| Linux and macOS | `./scripts/setup.sh` once, then `./scripts/start.sh` | Install Python 3.14.x and a [supported Node 26 LTS release](docs/getting-started.md#software) first |

DataForge opens at `http://localhost:18081`. Open [`sample_media/`](sample_media/) to explore an example dataset with captions, review findings, a ComfyUI candidate, a video editor project, and a Studio story.

> [!TIP]
> You do not need a GPU or any AI service to get started. Browsing, manual captioning, caption-rule linting, image/video/audio editing, multi-track video editing, and local batch jobs all work offline out of the box.

## What DataForge does

- **Browse and organize.** Live folder updates, fast regex search, multi-column filters with inline range histograms, custom sorting, card/picture/list views, a folder minimap, **Statistics**, and crash-safe file operations. Folders also inspect `.safetensors` [model files](docs/guides/gallery.md#model-files) (architecture, rank, precision, and trigger words) without loading weights.
- **Caption and lint.** Edit plain-text or Ideogram JSON captions with autosave, word completion, and interactive bounding boxes, or run **Auto-caption**, **Edit captions**, **Find & replace**, and **Set captions** in bulk with backups and undo. Enforce style locally with `.captionrules` and guide models with `.sysprompt`.
- **Review in one workspace.** Step through **Caption issues**, perceptual **Duplicates**, training **Quality** findings, and staged ComfyUI **Candidates** (with **Slider**, **Side by side**, and **Flip** comparisons) using shared keyboard controls.
- **Edit media.** Non-destructive quick editors for images, videos, and audio—crop, resize, color and **Auto** adjustments, effects, masks, generative fill, trimming, speed, EQ, and noise reduction—always keeping your original so you can revert. In bulk, split videos into clips or trim them to training lengths.
- **Video editor.** Cut videos, stills, audio tracks, and titles together on a dedicated multi-track timeline with keyframes, dissolves, audio ducking, scopes, and loudness-controlled MP4 export. See the [Video editor guide](docs/video-editor/index.md).
- **Studio.** Write multi-prompt stories in parts, share images, videos, and audio as `@`-mentioned references across one or more ComfyUI workflows, compare takes in **Focus**, play sequences in **Story**, and hand finished takes straight to the video editor. See the [Studio guide](docs/studio/index.md).
- **Automate with jobs and workflows.** Queue background jobs per folder with live **What will happen** previews, or chain up to 12 jobs into reusable [workflows](docs/guides/automation.md#workflows).
- **ComfyUI and training integrations.** Process folders into staged candidates, generate new files, build multi-LoRA **Showcases** with comparison sheets, inspect embedded ComfyUI workflows, and follow or stop Ostris AI-Toolkit and Fizgig training runs from **Activity**.

## Optional AI services

Install and run only the services you want, then connect them in **Settings** (`Ctrl+,`):

| Service | Default address | Powers | Guide |
| --- | --- | --- | --- |
| OpenAI-compatible vision server | `http://127.0.0.1:8888/v1` | Auto-caption, Verify captions, Edit captions | [Vision models](docs/integrations/vision-models.md) |
| ComfyUI | `http://127.0.0.1:9000` | Run ComfyUI workflow, LoRA showcases, Studio, Generative fill | [ComfyUI](docs/integrations/comfyui.md) |
| AI-Toolkit | `http://127.0.0.1:8675` | Monitoring and stopping training runs in Activity | [AI-Toolkit](docs/integrations/ai-toolkit.md) |
| Fizgig | `http://127.0.0.1:8081` | Monitoring and stopping training runs in Activity | [Fizgig](docs/integrations/fizgig.md) |

<a id="your-data-stays-local"></a>

## Data and privacy

- **With your dataset.** Captions, folder instructions (`.sysprompt`, `.captionrules`), review findings, edit originals (`.bak`), and project drafts live beside your media.
- **In `backend/data/`** (by default). App settings, job and notification history, logs, and thumbnail caches stay on your machine.
- **Leaving your machine.** Nothing by default, because every integration defaults to a local loopback address. Pointing an integration at a remote server sends that job's inputs there; see [Data sent to integrations](docs/reference/environment.md#data-sent-to-integrations).

> [!WARNING]
> A few actions cannot be undone: accepting a ComfyUI candidate (it replaces the source with no backup and discards any unreverted edit), running **Rename** or **Strip metadata**, deleting files on a drive without a Recycle Bin or Trash, and clicking **Delete all** in **Settings > Data > History** (which also removes caption-job undo history). Each guide calls these out next to the action.

## Documentation

Start with **Getting started**, explore the **Guides** for day-to-day workflows, or jump straight to the dedicated **Video editor**, **Studio**, **Integrations**, and **Reference** sections:

| Section | Guide | Covers |
| --- | --- | --- |
| **Start here** | [Getting started](docs/getting-started.md) | Requirements, install, run, update, first dataset, and startup troubleshooting |
| **Core guides** | [Gallery & organization](docs/guides/gallery.md) | Layout, search, filters, ranges, Starred, Statistics, file ops, and `.safetensors` models |
| | [Captions & instructions](docs/guides/captions.md) | Manual & Ideogram JSON editing, `.sysprompt`, `.captionrules`, backups, and undo |
| | [Review workspace](docs/guides/review.md) | Caption issues, Duplicates, Quality checks, and ComfyUI Candidates |
| | [Editing media](docs/guides/media-editing.md) | Image, video, and audio quick editors, Generative fill, and batch media tools |
| | [Jobs & workflows](docs/guides/automation.md) | Job sheet, scope, queuing, Activity, multi-step workflows, and complete job reference |
| **Video editor** | [Overview & editing](docs/video-editor/index.md) | Multi-track timeline, Source monitor, trimming, titles, keyframes, audio mix, and preview |
| | [Settings, export & reference](docs/video-editor/reference.md) | Project settings, timecodes, versions, unsettled files, export loudness, limits, and shortcuts |
| **Studio** | [Overview & storyboarding](docs/studio/index.md) | Projects, references & `@` mentions, parts, rendering takes, Focus, Story, and video handoff |
| | [Render settings, workflows & reference](docs/studio/workflows-and-settings.md) | Shared & per-prompt settings, multiple workflows, tag resolution, file naming, limits, and shortcuts |
| **Integrations** | [Vision models](docs/integrations/vision-models.md) | Connect llama.cpp / OpenAI servers, tested models, thinking levels, sampling, and pixel budgets |
| | [ComfyUI](docs/integrations/comfyui.md) | Edit media, review candidates, generate media, LoRA showcases, and workflow inspection |
| | [ComfyUI presets & fill setup](docs/integrations/comfyui-presets.md) | Authoring API-format presets (`DataForge` nodes, references, custom inputs) and Qwen-Image 2.1 fill |
| | [AI-Toolkit](docs/integrations/ai-toolkit.md) | Connect, train on a DataForge folder, monitor runs, and stop with checkpoint |
| | [Fizgig](docs/integrations/fizgig.md) | Connect locally without a password, monitor runs, and stop rules |
| **Reference** | [Settings dialog & defaults](docs/reference/settings.md) | Every Settings page, instant-apply behavior, and remembered job options |
| | [Environment, server & sensors](docs/reference/environment.md) | All `.env` variables, precedence, network guard, storage, logging, privacy, and Windows sensors |
| | [Supported formats & files](docs/reference/formats-and-files.md) | Format capability matrix, every sidecar file & replacement rule, app data, and hidden folders |
| | [Keyboard shortcuts](docs/reference/shortcuts.md) | Complete shortcut reference across Gallery, Review, Quick editors, Video editor, and Studio |
| **Contributors** | [Development](docs/development.md) | Architecture, extension guides, hot reload, generated code, checks, CI, and versioning |

Looking for a specific task? Open the [documentation topic index](docs/README.md). See [CHANGELOG.md](CHANGELOG.md) for what changed in each release.

## Contributing

Issues and pull requests are welcome. Read [Development](docs/development.md) and [AGENTS.md](AGENTS.md), then run the full checks from the project root:

```bash
backend/.venv/Scripts/python scripts/run_checks.py --fix
```

On Linux and macOS, use `backend/.venv/bin/python`. Report security issues privately as described in [SECURITY.md](SECURITY.md).

## License

[Apache License 2.0](LICENSE). See also [Third-party notices](docs/THIRD_PARTY_NOTICES.md).
