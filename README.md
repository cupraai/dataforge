# <img src="docs/assets/anvil-buddy.svg" width="48" height="36" align="absmiddle" alt=""> DataForge

**A local gallery and automation app for image and video caption datasets.**

[![Checks](https://github.com/cupraai/dataforge/actions/workflows/checks.yml/badge.svg)](https://github.com/cupraai/dataforge/actions/workflows/checks.yml)
[![License](https://img.shields.io/badge/license-Apache_2.0-blue.svg)](LICENSE)
[![Python](https://img.shields.io/badge/python-3.14.x-3776AB?logo=python&logoColor=white)](https://www.python.org/)
[![Node](https://img.shields.io/badge/node-26_LTS-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20Linux%20%7C%20macOS-lightgrey)](docs/getting-started.md#requirements)

![DataForge showing a folder of sample images, videos, and audio with their captions, and one image open in the inspector with a caption issue.](docs/gallery.png)

Browse, caption, review, and edit datasets for LoRA training and fine-tuning. Open any folder: captions are plain `.txt` (or JSON `.json`) files beside the media, so there is no library to import into.

## Quick start

[Download and extract the project](docs/getting-started.md#install-and-run), or clone it with Git, then:

| Platform | Run | Notes |
| --- | --- | --- |
| Windows | `setup.bat` once, then `start.bat` | Setup downloads its own Python, Node, and FFmpeg; nothing needs to be installed globally |
| Linux and macOS | `./scripts/setup.sh` once, then `./scripts/start.sh` | Install Python 3.14.x, FFmpeg 9.0.x, and a [supported Node version](docs/getting-started.md#requirements) first |

The app opens at `http://localhost:18081`. Open [`sample_media/`](sample_media/) to try it on an example dataset. [Getting started](docs/getting-started.md) covers updating and troubleshooting.

## What it does

- **Browse and organize.** Live folder updates, regex search, filters, sorting, card and list views, and file operations. Folders also list their `.safetensors` [model files](docs/user-guide.md#model-files) with architecture, rank, and trigger words.
- **Caption.** Edit by hand with autosave and word completion, or in bulk with **Auto-caption**, **Edit captions**, **Find & replace**, and **Set captions**, with backups and undo.
- **Review.** Model checks, caption-rule linting, near-duplicate detection, training-quality checks, and dataset statistics.
- **Edit media.** Crop, resize, color and Auto-adjust, effects, masks, generative fill, and video and audio editing, keeping the original so you can revert. In bulk, split videos into clips or trim them to a length.
- **Video editor.** Cut videos, stills, sound, and titles together on a multi-track timeline and export an MP4. See the [Video editor guide](docs/video-editor.md).
- **Automate.** Queue jobs in a folder, or save a chain of jobs as a [workflow](docs/user-guide.md#workflows).
- **ComfyUI.** **Run ComfyUI workflow** edits files into candidates you review before accepting, or makes new files in the folder. **LoRA showcase** renders a trained LoRA across several prompts and can compare saves on one sheet.
- **Train.** Follow and stop Ostris AI-Toolkit or Fizgig training runs from **Activity**, with their samples and loss.

AI is optional. Browsing, manual captioning, editing, and most bulk tools work without a model. Install and run the services you want separately, then connect them in **Settings**:

| Service | Default address | Used for | Guide |
| --- | --- | --- | --- |
| OpenAI-compatible vision server | `http://127.0.0.1:8888/v1` | Auto-caption, Verify captions, Edit captions | [Configuration](docs/configuration.md#connect-a-vision-model) |
| ComfyUI | `http://127.0.0.1:9000` | Run ComfyUI workflow, LoRA showcases, generative fill | [ComfyUI](docs/comfyui.md) |
| AI-Toolkit | `http://127.0.0.1:8675` | Following its training runs in Activity | [AI-Toolkit](docs/ai-toolkit.md) |
| Fizgig | `http://127.0.0.1:8081` | Following its training runs in Activity | [Fizgig](docs/fizgig.md) |

<a id="your-data-stays-local"></a>

## Data and storage

- **With the dataset.** Captions, folder instructions, review findings, and edit originals.
- **In `backend/data/`** (by default). App settings, job history, and thumbnails.
- **Leaving your machine.** Nothing by default, since every integration defaults to a local address. A remote endpoint receives that job's inputs; see [data sent to integrations](docs/configuration.md#data-sent-to-integrations).

> [!WARNING]
> A few operations cannot be undone: accepting a ComfyUI result (it replaces the source without a backup), **Strip metadata**, and **Rename**. The guides point this out beside each one.

## Documentation

| Guide | Covers |
| --- | --- |
| [Getting started](docs/getting-started.md) | Requirements, install, run, update, and startup troubleshooting |
| [User guide](docs/user-guide.md) | Browse, caption, review, edit, and run jobs; formats, files, and shortcuts |
| [Video editor](docs/video-editor.md) | Edit timelines, manage projects, preview, export, and editor shortcuts |
| [Studio](docs/studio.md) | Write stories of many prompts and render them with ComfyUI, with shared references and settings |
| [Configuration](docs/configuration.md) | Recommended models, Settings, input budgets, and environment variables |
| [ComfyUI](docs/comfyui.md) | Process media, review results, generate media, showcase LoRAs, write presets, and set up generative fill |
| [AI-Toolkit](docs/ai-toolkit.md) | Follow and stop AI-Toolkit training runs from Activity |
| [Fizgig](docs/fizgig.md) | Follow and stop Fizgig training runs from Activity |
| [Development](docs/development.md) | Architecture, extension guides, hot reload, generated code, checks, CI, and versioning |

The [documentation index](docs/README.md) links straight to common tasks. The [changelog](CHANGELOG.md) lists what changed in each version, including changes not yet released.

## Contributing

Issues and pull requests are welcome. Read [Development](docs/development.md) and [AGENTS.md](AGENTS.md), then run the full checks from the project root:

```bash
backend/.venv/Scripts/python scripts/run_checks.py --fix
```

On Linux and macOS, use `backend/.venv/bin/python`. Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md).

## License

[Apache License 2.0](LICENSE). See also [Third-party notices](docs/THIRD_PARTY_NOTICES.md).
