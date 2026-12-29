# ComfyUI

[Documentation](../README.md)

Process dataset images and videos into staged candidates for before/after review, generate brand-new media, build multi-LoRA comparison showcases, inspect embedded workflows, and power [Studio](../studio/index.md) and [Generative fill](../guides/media-editing.md#generative-fill) through your own ComfyUI server.

- [Connect ComfyUI](#connect-comfyui)
- [Try it without downloading models](#try-it-without-downloading-models)
- [Edit media in a folder](#edit-media-in-a-folder)
- [Generate media](#generate-media)
  - [Start files and references](#start-files-and-references)
- [LoRA showcases](#lora-showcases)
- [The workflow map](#the-workflow-map)
- [Review candidates and pairing rules](#review-candidates-and-pairing-rules)
- [Inspect embedded workflows](#inspect-embedded-workflows)
- [Troubleshooting](#troubleshooting)

Want to create your own DataForge-ready presets or install the Qwen-Image 2.1 generative fill models? Drill down into [ComfyUI presets & fill setup](comfyui-presets.md).

## Connect ComfyUI

Install and start ComfyUI separately, then:

1. Open **Settings > Integrations > Generation** (`Ctrl+,`).
2. Set **ComfyUI URL** to ComfyUI's HTTP(S) origin (default `http://127.0.0.1:9000`—the service address, not a page path).
3. Click **Test connection**.

| Variable | Default | Where | Effect |
| --- | --- | --- | --- |
| `COMFY_BASE_URL` | `http://127.0.0.1:9000` | Settings > Integrations > Generation | HTTP(S) origin of ComfyUI |
| `COMFY_WORKFLOWS_DIR` | `comfy_workflows/` | env | Folder of API-format JSON presets |
| `COMFY_IMAGE_TIMEOUT` | `900` | env | Seconds per image, still generation, or generative fill (values `< 30` fall back to `900`) |
| `COMFY_VIDEO_TIMEOUT` | `7200` | env | Seconds per video/GIF or non-image saver generation (values `< 60` fall back to `7200`) |

Environment variables require a restart; values saved in Settings win over `.env` (see [How settings are loaded](../reference/environment.md#how-settings-are-loaded)). Generative fill settings are listed in [ComfyUI presets & fill setup](comfyui-presets.md#presets-and-settings).

> [!NOTE]
> - DataForge uploads inputs to ComfyUI's `input/dataforge/` directory. Because ComfyUI has no API endpoint to delete uploads, clean out old files in `input/dataforge/` periodically. All ComfyUI jobs, Studio renders, and Generative fill runs share a single execution queue so ComfyUI never runs overlapping requests.
> - **Live step progress.** While **Run ComfyUI workflow**, **LoRA showcase**, **Generative fill**, or **Studio** runs, DataForge connects to ComfyUI's WebSocket (`/ws`) to show combined sampling step counts across single- and multi-pass workflows (`Step X of Y`) and remaining-time estimates from the first item. If WebSocket upgrades are unavailable, runs still complete without per-step counts.

## Try it without downloading models

Three bundled presets in [`comfy_workflows/`](../../comfy_workflows/) use core ComfyUI nodes only:

- **Edit preset:** [`example_lanczos_2x.json`](../../comfy_workflows/example_lanczos_2x.json) upscales images `2×` with Lanczos.
- **Generation preset:** [`example_solid_color.json`](../../comfy_workflows/example_solid_color.json) outputs a `512 × 512` solid-color image exposing **Color** and **Batch size** custom inputs.
- **References & prompts:** [`example_storyboard.json`](../../comfy_workflows/example_storyboard.json) takes a prompt, seed, and two image references (used by `studio_project` in [`sample_media/`](../../sample_media/)).

You can also try candidate review with no ComfyUI running by opening `sample_media/` and switching to **Review > Candidates**.

## Edit media in a folder

Open your dataset folder (never `staging/`), choose **Run job > Run ComfyUI workflow**, select an [edit preset](comfyui-presets.md#edit-and-generation-presets), and set **What the run does** to **Edit files**. **Prompt**, **Seed**, reference slots, and custom inputs appear automatically based on the preset's `DataForge` node titles.

- **`{caption}` placeholder.** Include `{caption}` in **Prompt** to substitute each file's caption verbatim (JSON captions stay JSON; uncaptioned files insert empty text; unreadable captions skip the file and log a warning). The resolved prompt is saved in `.comfy.json`. (`{caption}` is refused in **Generate new files** mode.)
- **Existing candidates.** Skipped unless **Replace candidates already waiting** is checked. Outputs that would collide with another source's candidate are refused even with overwrite enabled.
- **Decode validation.** Every result must decode cleanly before staging—and again before acceptance (video validation requires FFmpeg)—so corrupt outputs never overwrite originals.
- **Unsupported files and cancellation.** Files incompatible with the preset's loader are left out of scope (inside a [Workflow](../guides/automation.md#workflows) step, they are tried and reported). **Cancel** interrupts the active ComfyUI prompt while keeping results already staged.

## Generate media

Set **What the run does** to **Generate new files** to run a preset `1`–`100` times and save outputs straight into the open folder—even when the folder is empty (`staging/` is refused). Generation presets only run in **Generate new files** mode; edit presets can also generate using an optional **Start image** or **Start video**.

- **Saved prompts & JSON.** Click **Saved** beside **Prompt** to reuse named prompts across folders. Prompts starting with `{` open in the JSON editor with full Ideogram 4 and Ideogram 4.6 validation.
- **File naming.** Outputs save as `<prefix>_0001.png` (`.png`, `.mp4`, `.mov`, or `.gif`—other formats fail that generation). **File name prefix** defaults to the preset name (up to 80 characters; no leading/trailing `.`, trailing space, or Windows-forbidden characters). Numbering continues after the highest existing number for that prefix (including sidecars) and never overwrites an existing file. Batched workflows write one numbered file per output image.
- **Seeds & captions.** Leave **Seed** empty for a fresh random seed (`0` to `2³² - 1`) per generation; enter an integer to seed generation 1 and count up for subsequent generations. Seeds go to `DataForge Seed`, or—if absent—to every sampler's own `seed`/`noise_seed`. Check **Save as caption** (requires `DataForge Prompt`) to write the used prompt as `.txt` (or `.json` for JSON objects).
- **Embedded workflows kept.** Generated files save byte-for-byte as ComfyUI wrote them so [Inspect embedded workflows](#inspect-embedded-workflows) works immediately.

### Start files and references

- **Start files (edit presets in Generate mode).** Uploaded once and reused across every generation in the run (remembered per preset while the file remains in the folder). Omitting a start file prunes the loader and its preparation-only nodes—this succeeds if the downstream input is optional (such as `first_frame` on MiniMax H3), otherwise the job stops before generating and names the required node. Workflows with two untitled loaders cannot run; title the source loader `DataForge Input` or title loaders as [references](comfyui-presets.md#references).
- **Reference slots (Edit & Generate modes).** Presets with titled reference loaders display one slot per loader for images, videos, or audio from the open folder. Slots hold their position when emptied, empty slots are pruned like omitted start files, files upload once per run even if used in multiple slots, and picks are remembered per preset. Workflow steps and LoRA showcases do not expose reference slots.

## LoRA showcases

**LoRA showcase** renders a list of prompts through one trained LoRA—or compares up to **8 LoRAs** (such as checkpoints from one training run) side by side on identical seeds per item.

1. **Place LoRAs in ComfyUI.** Copy your `.safetensors` LoRAs into ComfyUI's `models/loras` directory (any subfolder). DataForge queries ComfyUI's LoRA list directly and never copies model files.
2. **Choose a preset.** Any single-output preset works; LoRAs are patched with ComfyUI's core `LoraLoaderModelOnly` after the workflow's sole `UNETLoader` or `CheckpointLoaderSimple` (if there are several, title each target model loader `DataForge Model`). Existing workflow LoRAs stay active, and injected LoRAs are recorded in embedded workflow metadata.
3. **Configure items and run.** Each item has its own prompt, optional seed (empty draws one random seed shared across all compared LoRAs for that item), up to **8 extra LoRAs** (strength `-10` to `10`), custom inputs, and optional start file. Reorder items with `Alt+↑` / `Alt+↓`, toggle **Save as caption** to save each item's prompt beside its output, and save reusable **Sets** (up to 50 sets shared across folders). Missing LoRAs fail fast before rendering starts.

**Limits:** Up to **8 showcased LoRAs**, **50 items**, and **200 total generations** per run.

**Showcase sheets.** Enable **Make a showcase sheet** to compile results into a labeled grid (`<prefix>_sheet_0001.png`, or `.mp4` when any result is a video):

- Multiple LoRAs lay items down rows and LoRAs across columns (training checkpoints sort automatically by step); a single LoRA fills a square grid.
- Labels use the item label, else the first line of the prompt, else item number. Failed cells stay blank; completely failed items are omitted.
- **Sheet limits:** Up to **64 results**, `1024 px` max per cell side, `8192 px` max image sheet, `3840 px` / `30 fps` / `120 s` max video sheet (no audio; requires FFmpeg). Cancelling skips sheet creation; a sheet error leaves individual renders intact.

## The workflow map

![DataForge ComfyUI workflow viewer showing an interactive two-pass node graph with models, LoRA, prompts, passes, VAE, and output beside the structured settings panel.](../assets/images/workflow-map.webp)

Both the **Run ComfyUI workflow** dialog and **Studio > Render settings** render a live interactive node map showing each sampling pass, its models/LoRAs, Spectrum acceleration nodes, inputs, and output:

- Reflects live prompt, seed, custom inputs, and plugged-in references (omitting empty references and dimming passes bypassed by boolean/Impact switches).
- Unparseable presets display the exact parse error in place of the map.

## Review candidates and pairing rules

![Review workspace showing a ComfyUI candidate comparison slider.](../assets/images/review.webp)

Open **Review > Candidates** (or click **Review** on a file's inspector card) to compare **Now** vs **Result** using **Slider**, **Side by side**, or **Flip** (hold `Space` to preview **Now**). See [Review > Candidates](../guides/review.md#candidates) for controls, **Keep original metadata**, and bulk actions.

> [!CAUTION]
> **Accepting a ComfyUI candidate (`Ctrl+Enter`) or running Bulk accept has no undo and keeps no source backup.** It replaces the source in place and discards any existing unreverted quick edit (`.bak`, `.edit.json`, `.fills`), while preserving the caption and `.take.json` record and renaming `.issue.json`/`.duplicate.json` to match.

**How results pair with sources:**

- Results stage under their source stem in whatever format ComfyUI outputs (`photo.jpg` pairs with `staging/photo.png` or `staging/photo.mp4`).
- If both `photo.jpg` and `photo.png` exist, `staging/photo.png` binds to `photo.png`; collisions with another source's candidate are refused—give same-stem sources unique names before processing.
- Each staged output gets a `<result-name>.comfy.json` record containing the preset, prompt, run metadata, and a perceptual-hash difference score (% of differing fingerprint bits on frame 1—a quick visual-change indicator, not a quality metric).

## Inspect embedded workflows

Open any PNG, MP4, MOV, or M4V in the gallery inspector to view its **ComfyUI workflow** summary (model, LoRAs & strengths, sampler/steps/CFG, seed) along with **Show workflow**, **Copy**, and **Generate...** buttons—even for files created outside DataForge.

- **Show workflow** opens the interactive workflow map beside structured details for each output, grouping multi-pass stages into passes plus **Shared** and **Output** settings. Hovering any box or section highlights upstream inputs and downstream dependents; clicking jumps straight to its settings.
- **Skipped, bypassed, and Spectrum nodes.** Switch-skipped passes are marked **Skipped**, editor-bypassed passes **Bypassed** (dimmed), and MiniMax H3 / MOSS-Image **Spectrum** acceleration nodes appear between LoRAs and the pass they accelerate (with blend, degree, window, warmup, and tail details on hover, dimmed as **Off** when disabled).
- **Copy workflow** copies the subgraph feeding the selected output for direct paste onto a ComfyUI canvas (replaces the active ComfyUI tab; requires editor-format metadata alongside the API prompt).
- **Generate with this workflow...** opens **Run ComfyUI workflow** pre-populated with that output's workflow and prompt (refuses workflows with two untitled loaders).
- **Likely made this file.** Outputs whose filename prefix matches the current file are tagged **Likely made this file** (or **Name matches** when multiple outputs match)—a heuristic hint rather than a guarantee.

Running **Strip metadata** permanently deletes embedded workflows.

## Troubleshooting

- **Preset missing from dialogs.** Verify the `.json` extension and preset folder (`COMFY_WORKFLOWS_DIR`), export using **Save (API Format)**, and make sure the file is not a symlink and is under 4 MB. Edit-only dialogs (such as Workflow steps) hide generation presets; Studio hides presets without `DataForge Prompt`.
- **ComfyUI unavailable.** Confirm ComfyUI is running, check **ComfyUI URL** in Settings, and click **Test connection**.
- **No live step counts during runs.** If ComfyUI runs behind a reverse proxy or remote host, ensure WebSocket upgrades (`/ws`) are forwarded; jobs still complete without WebSocket progress.
- **Ambiguous workflow or refused input.** Title source and output nodes `DataForge Input` and `DataForge Output`. Ensure `DataForge Prompt`, `DataForge Seed`, and custom input nodes hold direct widget values rather than incoming links, then re-export in API format.
- **Timeout or failed output.** Inspect ComfyUI's queue/history and **Activity > Jobs > Show files**. Raise `COMFY_IMAGE_TIMEOUT` or `COMFY_VIDEO_TIMEOUT` for long renders (GIFs use the video timeout; fills use the image timeout). Video validation requires FFmpeg.
- **Fill unavailable or kept fill fails to apply.** Check the Fill panel's readiness status for missing nodes/models (see [Generative fill setup](comfyui-presets.md#generative-fill-setup)). If a kept fill fails on Apply, the original changed externally or cached fill pixels were removed—undo the named fills and regenerate them.
