# AI-Toolkit

[Documentation](../README.md)

Follow and stop [Ostris AI-Toolkit](https://github.com/ostris/ai-toolkit) training runs directly inside DataForge under **Activity > Training** alongside Fizgig runs. You configure and start runs in AI-Toolkit (which owns training and checkpoints); DataForge monitors progress, loss, and sample previews, and can stop runs cleanly with a checkpoint save.

- [Connect AI-Toolkit](#connect-ai-toolkit)
  - [Variables and local requirements](#variables-and-local-requirements)
- [Train on a DataForge folder](#train-on-a-dataforge-folder)
- [Monitor runs](#monitor-runs)
- [Stop a run](#stop-a-run)
- [Troubleshooting](#troubleshooting)

## Connect AI-Toolkit

Install and start AI-Toolkit separately, then:

1. Open **Settings > Integrations > Training** (`Ctrl+,`).
2. Enter AI-Toolkit's origin in **AI-Toolkit URL** (default `http://127.0.0.1:8675`).
3. Click **Test connection**.

### Variables and local requirements

| Variable | Default | Where | Effect |
| --- | --- | --- | --- |
| `OSTRIS_BASE_URL` | `http://127.0.0.1:8675` | Settings > Integrations > Training | AI-Toolkit's HTTP(S) origin |
| `OSTRIS_TOOLKIT_ROOT` | unset | env | Absolute path to AI-Toolkit's installation folder where **Stop** locates `aitk_db.db` |

Environment changes require a restart; a URL saved in Settings takes precedence over `.env` (see [How settings are loaded](../reference/environment.md#how-settings-are-loaded)).

> [!IMPORTANT]
> **Local loopback required for samples, loss, and stopping a running job.** DataForge reads run status from AI-Toolkit's HTTP API, but reads sample images, `loss_log.db`, and `aitk_db.db` directly from local disk—and **strictly requires `OSTRIS_BASE_URL` to be a loopback address (`127.0.0.1`, `localhost`, or `::1`) with local (non-UNC) paths** for samples, loss graphs, and checkpointed stops. Against a remote `OSTRIS_BASE_URL`, only active job listing and removing queued runs work.

If AI-Toolkit's `aitk_db.db` does not live beside the training folder, set `OSTRIS_TOOLKIT_ROOT` in `.env` as an absolute local path and restart DataForge:

```dotenv
OSTRIS_TOOLKIT_ROOT=C:\AI-Toolkit
```

`OSTRIS_TOOLKIT_ROOT` only tells **Stop** where to look for `aitk_db.db`; it never launches AI-Toolkit or changes its URL.

## Train on a DataForge folder

Point an AI-Toolkit dataset directly at any DataForge folder—captions sit right beside your media.

> [!IMPORTANT]
> - **One caption format per folder.** AI-Toolkit reads a single `caption_ext` per dataset (`txt`, or `json` when captioned exclusively with `.json`). Do not mix `.txt` and `.json` captions in one training folder.
> - **Subfolders are scanned.** AI-Toolkit ignores dot-folders (like `.backup/`), but **scans normal subfolders such as `staging/`, `clips/`, and `watermarked/`**. Empty or move those subfolders before starting training so unintended files are not trained on.

## Monitor runs

While AI-Toolkit has an active or queued run, **Activity > Training** shows an **AI-Toolkit** section containing:

- Current run status, step count, estimated time remaining, and model name.
- Live loss curve (averaged to at most 240 points, with a green dot marking the lowest loss so far).
- Queued runs in AI-Toolkit's execution order.
- Latest sample-step previews, refreshed every 10 seconds.

Click any run to jump directly to its dataset folder in DataForge. Checkpoints and samples remain in AI-Toolkit's training directory (DataForge keeps no history once runs finish). Open your checkpoints folder in DataForge to inspect `.safetensors` headers under [Model files](../guides/gallery.md#model-files), or copy a LoRA into ComfyUI to [showcase it](comfyui.md#lora-showcases).

## Stop a run

Clicking **Stop** asks for confirmation first and tells you whether a checkpoint will be saved (**Stop job and save checkpoint** vs. **Stop job**):

- **Training.** DataForge requests a checkpoint save after the next step (`<name>_<step>.safetensors` in the training folder, step zero-padded to 9 digits), waits up to **30 minutes** for it to finish writing, then stops the run through `aitk_db.db` (waiting up to **5 minutes** for exit). Status shows **Saving checkpoint**, then **Stopping**.
- **Queued.** Removed from AI-Toolkit's queue immediately (nothing trained yet).

> [!WARNING]
> If AI-Toolkit does not write the checkpoint within 30 minutes, DataForge leaves the run training instead of stopping it unsaved. Whenever the confirmation dialog says **Stop job** (no checkpoint save), progress since the last saved checkpoint will be lost.

## Troubleshooting

- **No AI-Toolkit section in Activity > Training.** Start AI-Toolkit or verify **AI-Toolkit URL** in **Settings > Integrations > Training** with **Test connection**.
- **Stop saves a checkpoint but the run keeps training.** DataForge could not locate `aitk_db.db`. Set [`OSTRIS_TOOLKIT_ROOT`](#variables-and-local-requirements) to AI-Toolkit's local install folder and restart, or stop the run inside AI-Toolkit.
- **No samples or loss graph.** Confirm `OSTRIS_BASE_URL` uses `127.0.0.1` / `localhost`, the training folder is a local (non-UNC) path readable by DataForge, sampling is enabled in the run config, and the run has reached its first sample step.
