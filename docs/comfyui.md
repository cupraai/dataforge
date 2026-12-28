# ComfyUI

[Documentation](README.md)

Run images or videos through ComfyUI workflows such as upscaling, restoration, or interpolation. DataForge stages each result for review, so processing never changes the source until you accept. You can also [generate new media](#generate-media) into a folder, [showcase a LoRA](#showcases), and ComfyUI powers the image editor's [generative fill](#generative-fill). Install and run ComfyUI separately.

- [Connect ComfyUI](#connect-comfyui)
- [Try it](#try-it)
- [Run a folder](#run-a-folder)
- [Generate media](#generate-media)
- [Showcases](#showcases)
- [The workflow map](#the-workflow-map)
- [Review candidates](#review-candidates)
  - [Bulk acceptance and deletion](#bulk-acceptance-and-deletion) · [How results pair with sources](#how-results-pair-with-sources)
- [Write a preset](#write-a-preset)
  - [Edit and generation presets](#edit-and-generation-presets) · [Input and output nodes](#input-and-output-nodes) · [Optional nodes](#optional-nodes) · [References](#references) · [Custom inputs](#custom-inputs)
- [Generative fill](#generative-fill)
  - [Install](#install) · [Presets and settings](#presets-and-settings) · [What ComfyUI receives](#what-comfyui-receives)
- [Inspect embedded workflows](#inspect-embedded-workflows)
- [Troubleshooting](#troubleshooting)

## Connect ComfyUI

1. Start ComfyUI.
2. Open **Settings > Integrations > Generation**.
3. Enter its origin in **ComfyUI URL**: the service address, not a page URL. The default is `http://127.0.0.1:9000`.
4. Use **Test connection**.

| Variable | Default | Where | Effect |
| --- | --- | --- | --- |
| `COMFY_BASE_URL` | `http://127.0.0.1:9000` | Settings > Integrations > Generation | HTTP(S) origin of ComfyUI |
| `COMFY_WORKFLOWS_DIR` | `comfy_workflows/` | env | Folder of API-format JSON presets |
| `COMFY_IMAGE_TIMEOUT` | `900` | env | Seconds per image, per generation with an image saver, and per generative fill; below 30 uses the default |
| `COMFY_VIDEO_TIMEOUT` | `7200` | env | Seconds per GIF or video, and per generation with any other saver; below 60 uses the default |

Environment changes need a restart, and a value saved in Settings wins; see [How settings are loaded](configuration.md#how-settings-are-loaded). Generative fill variables are under [Presets and settings](#presets-and-settings).

- **Remote ComfyUI** receives the source media, start files, references, and workflow inputs.
- **Uploads accumulate** in ComfyUI's `input/dataforge/` folder. ComfyUI has no endpoint to remove them, so clear old uploads there by hand.
- **Tools** offers each ComfyUI job when a preset for it exists, even if ComfyUI is stopped; the dialog reports whether it is available.

## Try it

- **Edit preset.** The bundled [`example_lanczos_2x.json`](../comfy_workflows/example_lanczos_2x.json) resizes images 2× with core nodes and needs no model downloads.
- **Generation preset.** The bundled [`example_solid_color.json`](../comfy_workflows/example_solid_color.json) writes a 512 × 512 solid-color image, with **Color** and **Batch size** fields.
- **References and prompts.** The bundled [`example_storyboard.json`](../comfy_workflows/example_storyboard.json) takes a prompt, a seed, and two images without a model. The `studio_project` in [`sample_media/`](../sample_media/) uses it in [Studio](studio.md).
- **Review without a run.** Open [`sample_media/`](../sample_media/) and choose **Review candidates**.

## Run a folder

Open the dataset itself, not its `staging/` folder, limit the files with the [job scope](user-guide.md#scope) if needed, and choose **Run ComfyUI workflow** with an [edit preset](#edit-and-generation-presets) in **Edit** mode. **Prompt**, **Seed**, and [custom inputs](#custom-inputs) appear only when the workflow has the matching titled node. Under **Output**, choose whether to replace candidates already waiting in `staging/`.

DataForge uploads one file at a time and stages the workflow's output with a `.comfy.json` run record.

- **Caption in the prompt.** `{caption}` in the prompt is replaced by each file's caption, as written (a JSON caption stays JSON). A file without a caption gets nothing in its place; an unreadable caption is reported and the file is skipped. The run record keeps the prompt each file ran with. **Generate** refuses `{caption}`.
- **Existing candidates** are skipped unless overwrite is on.
- **Collisions.** Outputs that would [collide](#how-results-pair-with-sources) with another source's candidate are refused, even with overwrite on.
- **Validation.** A result must decode before it is staged, and again before it is accepted, so a bad output never replaces a source or an earlier candidate. Validating video needs FFmpeg.
- **Unsupported files.** Files the preset cannot load, such as videos for a preset that loads an image, are left out; a [workflow](user-guide.md#workflows) step tries them and reports them. A file that fails is reported, and processing continues.
- **Cancel** removes the queued prompt or interrupts the running one; results already staged remain.

## Generate media

**Run ComfyUI workflow** set to **Generate** runs a preset a number of times and adds what it makes to the open folder as new files. It reads no files from the scope and runs in an empty folder too; a `staging/` folder is refused. A generation preset can only **Generate**; an edit preset, such as an image-to-video workflow, can **Generate** from an optional **Start image** or **Start video**. Set **Generations**, and optionally a **File name prefix** and **Save as caption**.

**Saved** beside **Prompt** keeps prompts under a name, for any folder. A prompt that starts with `{` is edited and checked as JSON, as in the [caption editor](user-guide.md#edit-a-caption), including Ideogram 4 prompts and Ideogram 4.6 [instruction captions](https://github.com/ideogram-oss/ideogram4.6/blob/main/docs/prompting.md) for edit presets.

**File names**

- **Pattern.** Files are named `<prefix>_0001.png` onwards, as `.png`, `.mp4`, `.mov` or `.gif`. A workflow that writes any other format fails that generation.
- **Prefix.** The prefix is the preset's name unless you enter one.
- **Numbering** continues after the highest number the prefix already uses in the folder, counting captions and other related files, so a re-run adds to the series.
- **No replacement.** A file is never replaced: if a name is taken while a result downloads, the next free number is used.
- **Batches.** A workflow that saves a batch writes one file per image, all from one generation.

**Seed, prompt, and results**

- **Seed.** Leave it empty for a new random seed per generation. A number seeds the first generation and counts up for each one after, so running the same settings again repeats the images. Each file's row in **Activity > Jobs** names its seed.
- **Where the seed goes.** To the **DataForge Seed** node, or, when the preset has none, to every sampler that holds its own `seed` or `noise_seed`, edit presets included. A preset with neither repeats the same settings each time.
- **Prompt.** An empty field runs the prompt saved in the preset.
- **Save as caption** saves the prompt the run used as each file's `.txt` caption, or as a `.json` caption when the prompt is a JSON object. It needs a **DataForge Prompt** node.
- **What is kept.** The file is saved exactly as ComfyUI wrote it, including its embedded workflow, so the [workflow view](#inspect-embedded-workflows) can show how it was made. It must decode before it gets a name in the folder.
- **Failures.** A generation that fails is reported and the rest continue. Files a failed batch already wrote are kept.
- **One queue.** Generations, showcases, processing, and fills share one queue, so they never run at the same time.
- **Not a workflow step.** Generating and showcases cannot be [workflow](user-guide.md#workflows) steps, because the steps after them run on a scope fixed before their files exist.

<a id="start-files"></a>

**Start files**

- **One for the run.** The chosen file is uploaded once and loaded by every generation of the run. The next run of the same preset starts from it again while it is still in the open folder.
- **Without one.** The run leaves out the loader and the nodes that only prepare its file. That works when the workflow takes the file through an optional input, such as `first_frame` on MiniMax H3's image-to-video node. Otherwise the job stops before generating anything and names the node that requires it.
- **Two loaders.** A workflow with two untitled loaders, such as first and last frame, cannot run. Title the one that takes the start file `DataForge Input`, or give each a name to make it a [reference](#references).

<a id="choose-references"></a>

**References**

A preset with [reference loaders](#references) shows one slot per loader, in **Edit** and in **Generate**. Each slot takes an image, a video, or an audio file from the open folder.

- **Slots keep their place.** Emptying one never moves the others, so you can fill Image 1 and Image 3 and leave Image 2 empty.
- **Empty slots** are left out of the run, like a missing start file: with their loader and the nodes that only prepare its file. If the workflow needs one, or would stop using a file you did choose, the job stops before the first run and names it.
- **One upload.** A file is uploaded once per run, even in two slots, and every file or generation of the run uses it.
- **Remembered** per preset, while the files are still in the open folder.
- **Workflow steps and showcases** have no slots, so they run without references.

## Showcases

**LoRA showcase** renders a list of items with a LoRA you trained, in one run. Each item has its own prompt, seed, extra LoRAs, custom inputs, and optional start file. To compare LoRAs, such as the saves of one training run, choose several: every item renders once per LoRA on the same seed, so only the LoRA differs.

<a id="prepare-a-showcase"></a>

**Prepare.** Copy the LoRA into ComfyUI's `models/loras` folder, in any subfolder; DataForge lists what ComfyUI lists and never copies files. Any [preset](#write-a-preset) that renders one result works, with or without a source loader. The LoRAs go after its only `UNETLoader` or `CheckpointLoaderSimple`; with several, title each node whose model they patch `DataForge Model`.

- **Model only.** LoRAs are added with ComfyUI's core **LoraLoaderModelOnly**, so they patch the diffusion model only, as AI-Toolkit trains them. LoRAs already in the workflow still run.
- **Recorded.** Results embed what was added, so the [workflow view](#inspect-embedded-workflows) lists every LoRA and strength.

**Run.** Results go to the open folder with the same [file naming](#generate-media) as generation.

- **Limits.** Up to 8 showcased LoRAs, 50 items, and 200 generations in all. Strength runs from -10 to 10, for the showcased LoRA and up to 8 more per item. Up to 50 **Sets** (a preset and its items, without the showcased LoRAs) can be saved for any folder.
- **Order.** Items run in list order, each once per LoRA. Unticked items are kept but not rendered. A failed one is reported and the rest continue.
- **Seed.** Empty draws one random seed per item; a number is used as entered. It goes where a [generation seed](#generate-media) goes.
- **Start files** are offered for presets with a source loader and follow the [start file](#start-files) rules.
- **Missing LoRAs.** The job asks ComfyUI for every LoRA first and stops before rendering if one is missing.

**Showcase sheet.** **Make a showcase sheet** lays the finished results out on one labelled grid, saved as `<prefix>_sheet_0001.png`, or `.mp4` when any result is a video.

- **Layout.** With several LoRAs, items run down and LoRAs across, with saves of one training run in training order, labelled by step. With one LoRA, the items fill a square grid.
- **Labels.** The item's label, else its prompt's first line, or its number when several prompts open alike.
- **Failed results** leave their place blank; an item that failed throughout is left out.
- **Limits.** A sheet holds up to 64 results. Video sheets run as long as their longest clip, up to two minutes, have no sound, and need FFmpeg. A cancelled showcase makes no sheet, and a sheet that fails leaves the results as they are.

## The workflow map

The **Run ComfyUI workflow** dialog draws the selected preset in the same style as the [embedded workflow map](#inspect-embedded-workflows): what feeds each sampling pass, and the output.

- **Live values.** The map shows the prompt, seed, custom inputs, and references you enter (empty fields show saved values; a random seed is drawn only at the start; an empty reference is not drawn). Switching a boolean that drives an If/Else or Impact switch marks the pass it turns off as not run.
- **Parse errors.** A preset that cannot be parsed shows the reason instead of a map.

## Review candidates

Open **Review > Pending candidates** (**Review candidates** in Quick actions), or the review control in a file's inspector, for a side-by-side comparison. It shows dimensions, sizes, resolution gain, and perceptual difference; when both sides are video, playback and seeking stay in sync.

| Action | Key | Effect |
| --- | --- | --- |
| **Accept** | `Ctrl+Enter` | Replaces the source with the result, in the result's format |
| **Reject** | `Ctrl+Backspace` | Removes the candidate and its run record, leaving the source unchanged |
| **Skip**, **Back** | Arrow keys, `Home` / `End` | Navigate without deciding |

When you accept, the stem and caption are kept, and issue and duplicate file names are updated. **No source backup is kept; acceptance has no undo.**

**Keep original metadata** (on by default, remembered for individual and bulk acceptance) replaces the result's EXIF, XMP, and text/workflow metadata with the source's.

- **Supported pairings.** Image sources with PNG results, and video sources with MP4 or MOV results. Other pairings, and an image source with no metadata at all, keep the result's metadata.
- **Failure.** If a supported transfer fails, the result stays staged and the source is unchanged.

**Special cases**

- **Edited sources.** If the source has an edit, accepting asks before discarding its settings and kept original; the candidate becomes the new original. Cancelling that question leaves both versions unchanged.
- **Videos.** Review warns about duration differences and lost audio. The difference score compares only the first frame, so watch playback before accepting.
- **Orphans.** An orphan, whose source was moved or deleted outside DataForge, can only be rejected.

### Bulk acceptance and deletion

Use these commands in Quick actions (`Ctrl+P`):

| Command | With a selection |
| --- | --- |
| **Accept all staged candidates** | **Accept selected candidates** |
| **Delete all staged candidates** | **Delete selected candidates** |

With a selection, the commands include only those sources' candidates. Filters alone do not limit these commands.

- **Bulk acceptance** asks for confirmation, offers **Keep original metadata**, and skips the individual comparisons. It discards any source edit and original, and keeps no backup.
- **Bulk deletion** keeps the sources and sends the candidates to the Recycle Bin or Trash.
- **Failures.** Each command reports failures; candidates that failed stay available for review.

### How results pair with sources

- **Same stem, any format.** A result is staged under its source's stem, in whatever format the workflow produces: `photo.jpg` can pair with `staging/photo.png` or `staging/photo.mp4`.
- **Same-stem sources.** If both `photo.jpg` and `photo.png` exist, `staging/photo.png` belongs to the PNG. Results named exactly like their source, including older `staging/photo.jpg` results, still pair.
- **Collisions.** Processing refuses output names that would collide with another source's candidate, even with overwrite on. Give same-stem sources unique names before processing.
- **Run record.** Each result has a `<result-name>.comfy.json` record of the workflow, run details, and perceptual difference score. Older results without a score show no difference score when reviewed.
- **Difference score.** The percentage of bits that differ in a perceptual hash, a compact fingerprint of a frame's appearance. It helps spot large visual changes; it does not measure quality.

## Write a preset

1. Build a workflow in ComfyUI and test it on one file.
2. Export it with **Save (API Format)**. A regular workflow save is not accepted.
3. Put the `.json` file in `comfy_workflows/`, or the folder set by `COMFY_WORKFLOWS_DIR`. It appears in open dialogs within a second or two.

The file name becomes the preset name: `upscale-2x.json` appears as `upscale-2x`. Git tracks only the bundled examples; your presets in the default folder are ignored.

### Edit and generation presets

One folder holds both kinds. A source loader is a node titled `DataForge Input` or any `LoadImage`, `LoadVideo`, or `VHS_LoadVideo` node that is not a [reference](#references).

| Kind | Source loader | What it does |
| --- | --- | --- |
| Edit preset | Yes | Runs on each file in the scope and stages the results for review, or, set to **Generate**, makes new files from a [start file](#start-files) |
| Generation preset | No | Makes new files only |

- **Run ComfyUI workflow** lists both kinds; **workflow steps** list only edit presets; **LoRA showcase** lists both when it can [place the LoRAs](#prepare-a-showcase).
- **Unparseable presets** are listed everywhere, so starting one names the fix.
- **Other images it loads.** A preset that loads another image, for example for a ControlNet, takes it for the source. Title that loader `DataForge <name>` to choose its file in the dialog as a [reference](#references).

### Input and output nodes

Generation presets need only the output node. A workflow with one loader and one saver works without titles:

| Media | Loader | Saver |
| --- | --- | --- |
| Images | `LoadImage` | `SaveImage` |
| Video | `LoadVideo`, `VHS_LoadVideo` | `SaveVideo`, `VHS_VideoCombine` |

If there is more than one candidate, give these **node titles** (not node types):

| Node title | Node | Input DataForge changes |
| --- | --- | --- |
| `DataForge Input` | Source loader | `image`, `file`, or `video`, set to the uploaded file name |
| `DataForge Output` | Result saver | `filename_prefix` |

- **Direct file writers.** For these, `DataForge Output` sets `filename` instead of `filename_prefix`.
- **Ambiguity.** A video preview node can count as another saver. DataForge refuses ambiguous workflows.
- **No output.** If the designated output produces no file, that source fails; output from another node is never used instead.

Not supported:

- Filesystem-path loaders such as `VHS_LoadVideoPath`: DataForge supplies uploaded file names, not paths on the ComfyUI machine.
- `VHS_BatchManager`: its follow-up prompts cannot be tracked and cancelled as one run. Use shorter clips, or process chunks within one prompt.

### Optional nodes

| Node title | Input DataForge changes | Value written |
| --- | --- | --- |
| `DataForge Prompt` | `text`, `value`, or `prompt` | The entered prompt |
| `DataForge Seed` | `seed`, `noise_seed`, or `value` | The seed |
| `DataForge Mask` | `image` | An uploaded black-and-white mask |
| `DataForge Model` | None | None |

- **Prompt and seed** are written only when entered; a blank field uses the value saved in the preset. Set the value directly on the titled node, not through a connection. When editing, a seed is offered only with a `DataForge Seed` node; generating and showcases also use samplers' own `seed` or `noise_seed`.
- **Mask.** Only the editor's [generative fill](#generative-fill) uploads a mask; **Run ComfyUI workflow** runs a mask node with its saved file.
- **Model.** A [showcase](#showcases) adds its LoRAs after this node's model.

### References

A loader titled `DataForge <name>` takes a file of its own beside the source. [Run ComfyUI workflow](#choose-references) shows a slot called `<name>` for it, and so does every prompt in [Studio](studio.md#slots).

| Slot takes | Loader |
| --- | --- |
| Image | `LoadImage`, `LoadImageMask` |
| Video or GIF | `LoadVideo`, `VHS_LoadVideo` |
| Audio | `LoadAudio`, `VHS_LoadAudioUpload` |

- **Several of a kind.** Number them, such as `DataForge Image 1` to `DataForge Image 9`, `DataForge Video 1`, and `DataForge Audio 1` for MiniMax H3's reference-to-video node. Slots are listed images first, then videos and audio, each in number order.
- **A role of its own.** Any other name works too, such as `DataForge First frame` or `DataForge Style`.
- **Optional inputs.** Wire each loader to an optional input, so an empty slot can be left out.
- **One title each.** Two loaders with the same title are refused, as is one that gets its file name through a connection.

### Custom inputs

Any other node titled `DataForge <name>` that is not a loader, such as `DataForge Denoise`, adds a field called `<name>` to the dialog. Title a primitive node (Int, Float, String, or Boolean) and wire its output wherever the value is needed. DataForge writes the node's `value`, or its only literal input when it has no `value`; an empty field keeps the saved value. Two nodes with the same title add no field.

## Generative fill

The image editor's **Fill** tool runs Qwen-Image 2.1 with ComfyUI's native masked sampler. See [Using generative fill](user-guide.md#generative-fill) for the tool itself. The Fast and Quality workflows ship in [`comfy_fill_templates/`](../comfy_fill_templates/).

### Install

1. Update ComfyUI to a release with Qwen-Image 2.1 support (the `TextEncodeQwenImage21` node). The templates were written against ComfyUI 0.42.0 and use only core nodes.
2. Download these files from [Comfy-Org/Qwen-Image-2.1](https://huggingface.co/Comfy-Org/Qwen-Image-2.1) into the matching `ComfyUI/models` folders:

| File | Folder | Used by |
| --- | --- | --- |
| `qwen_image_2.1_int8_convrot.safetensors` | `diffusion_models/` | Fast and Quality |
| `qwen3vl_8b_int8_convrot.safetensors` | `text_encoders/` | Fast and Quality |
| `qwen_image_2.1_vae_bf16.safetensors` | `vae/` | Fast and Quality |
| `qwen_image_2.1_turbo_lora_avg_rank_178_bf16.safetensors` | `loras/` | Fast |

- **bf16 alternatives.** The bf16 diffusion model and text encoder from the same repository work too; enter their names in **Settings > Integrations > Generation**.
- **Same release.** Keep every file from the Qwen-Image 2.1 release.
- **Turbo.** Fast adds the Turbo LoRA to the base model. It does not use the separate full Turbo checkpoint, whose fixed eight-step schedule needs a different workflow.
- **License.** The Qwen-Image 2.1 weights are released under the [Qwen Research license](https://huggingface.co/Qwen/Qwen-Image-2.1/blob/main/LICENSE); check its terms before using results commercially.

**Readiness check.** The Fill tool checks ComfyUI each time it opens and names any missing node or model file. A preset that cannot run stays selectable, but **Generate** stays off; DataForge never switches to the other preset by itself.

### Presets and settings

Both presets run the base model in a KSampler.

| Preset | LoRA | Steps | CFG | Sampler | Scheduler |
| --- | --- | --- | --- | --- | --- |
| Fast | Turbo LoRA at strength 1.0 | 8 | 1 | Euler | simple |
| Quality | None | **Quality steps** setting | **Quality CFG** setting | Euler | simple |

Both templates leave the negative prompt empty. At CFG 1 it has no effect; above 1 the sampler guides against the empty prompt, so each Quality step runs the model twice.

These settings are in **Settings > Integrations > Generation** and in `.env`. File names are as ComfyUI lists them; a file in a subfolder may use `/` or `\`.

| Variable | Default | Range | Effect |
| --- | --- | --- | --- |
| `COMFY_FILL_DIFFUSION_MODEL` | `qwen_image_2.1_int8_convrot.safetensors` | — | Diffusion model file |
| `COMFY_FILL_TEXT_ENCODER` | `qwen3vl_8b_int8_convrot.safetensors` | — | Text encoder file |
| `COMFY_FILL_VAE` | `qwen_image_2.1_vae_bf16.safetensors` | — | VAE file |
| `COMFY_FILL_TURBO_LORA` | `qwen_image_2.1_turbo_lora_avg_rank_178_bf16.safetensors` | — | Turbo LoRA file (Fast only) |
| `COMFY_FILL_QUALITY_STEPS` | `30` | 1 to 100 | Steps for Quality |
| `COMFY_FILL_QUALITY_CFG` | `3.0` | 1 to 10 | CFG for Quality |

### What ComfyUI receives

For each generation, DataForge uploads two PNGs to `input/dataforge/`:

- **A crop** around the selection, with enough surrounding scene to continue it, scaled to about one megapixel on a 32-pixel grid. A crop with transparency keeps its alpha, which the Qwen-Image 2.1 VAE edits along with the color.
- **A black-and-white mask**, white where ComfyUI regenerates: the painted selection grown by a small border.

The workflow marks the selection in solid magenta on a separate reference image for Qwen's instruction encoder, which tells the model which edit is wanted and hides the object being removed; the sampler itself works on the original image's latent with a noise mask. DataForge scales the result back, blends it into the original through a feathered version of the selection, and stores it losslessly; pixels outside that blend never change. Each generation uses a new random seed.

## Inspect embedded workflows

Choose **Show workflow** under **ComfyUI workflow** in a file's inspector to inspect its embedded prompts, models, LoRAs, settings, and saved output names. This works for PNG, MP4, MOV, and M4V, including files made outside DataForge; **Strip metadata** removes the embedded workflow.

- **Copy workflow** copies the part of the workflow that leads to the selected output; paste it onto the ComfyUI canvas to load it (this replaces the open tab's graph). It needs the editor workflow ComfyUI embeds alongside the prompt, so it is unavailable for files that carry only the API format.
- **Generate with this workflow...** opens **Run ComfyUI workflow** with the selected output and its prompt, to generate from the embedded workflow directly. A workflow that loads an image or video takes a [start file](#start-files); one with two untitled loaders cannot run.
- **Outputs and passes.** Select an output at the top to see only the stage that feeds it. A stage that samples more than once, such as a base pass followed by an upscale or face-detail pass, is grouped per pass; settings several passes read are listed as **Shared**, and settings read after sampling, such as the frame rate and decoding VAE, under **Output**.
- **Skipped and bypassed.** A pass a switch routes around is marked **Skipped**, and one bypassed in the editor **Bypassed**; their settings are still listed, dimmed. Reading a bypassed node's settings needs a workflow saved by a recent ComfyUI frontend.
- **Workflow map.** The map beside the details shows the stage's passes and what feeds them, including media generated by an earlier stage and any **Spectrum** acceleration nodes (MiniMax H3 and MOSS-Image) between the LoRAs and the pass they speed up. A Spectrum node that is switched off is drawn dimmed and marked **Off**. Pointing at a box, or at a section of the details, lights up everything that feeds it or that it feeds; clicking a box jumps to its settings.
- **Likely made this file.** When an output's saved filename prefix matches the file's name, it is marked **Likely made this file** (or **Name matches** when several outputs could). This is only a hint: the embedded workflow cannot confirm which node wrote the file.

## Troubleshooting

- **Preset missing.** Check the preset folder and the `.json` extension. Export in API format. Which dialogs list it depends on its nodes; see [Edit and generation presets](#edit-and-generation-presets).
- **ComfyUI unavailable.** Start it, check its origin in Settings, and test the connection.
- **Ambiguous workflow or refused prompt.** Title the nodes `DataForge Input` and `DataForge Output`. Prompt, seed, and custom input nodes must hold their own values, not receive them through a connection. Export again.
- **Timeout or failed output.** Check ComfyUI's queue and history, and DataForge's per-file result. Raise `COMFY_IMAGE_TIMEOUT` or `COMFY_VIDEO_TIMEOUT` for slow renders; GIFs use the video timeout and fills the image timeout. Validating video needs FFmpeg.
- **Fill unavailable.** The Fill tool's status line names the missing ComfyUI node or model file. Update ComfyUI or download the file, then reopen the tool.
- **A kept fill cannot be applied.** The original changed outside DataForge, or a fill's stored pixels are gone. Undo the fills it names and generate them again.
