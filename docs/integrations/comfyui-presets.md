# ComfyUI presets & fill setup

[Documentation](../README.md) · [ComfyUI](comfyui.md)

Author DataForge-compatible ComfyUI API presets with custom inputs and reference slots, and install the Qwen-Image 2.1 models that power the image editor's **Fill** tool.

- [Write a preset](#write-a-preset)
  - [Edit and generation presets](#edit-and-generation-presets) · [Input and output nodes](#input-and-output-nodes) · [Optional nodes](#optional-nodes) · [References](#references) · [Custom inputs](#custom-inputs)
- [Generative fill setup](#generative-fill-setup)
  - [Install models](#install-models) · [Presets and settings](#presets-and-settings) · [What ComfyUI receives](#what-comfyui-receives)

## Write a preset

1. Build and test your workflow on one file inside ComfyUI.
2. Export via **Save (API Format)**.
3. Save the `.json` file inside `comfy_workflows/` (or `COMFY_WORKFLOWS_DIR`). Open dialogs detect new presets within a second or two.

The filename becomes the preset label (`upscale-2x.json` → `upscale-2x`). Git tracks only the bundled `example_*.json` presets; your own `.json` files in `comfy_workflows/` are gitignored.

> [!IMPORTANT]
> - Presets **must** be exported in **API Format**—standard ComfyUI editor workflow saves are rejected.
> - Preset files must be at most **4 MB** and cannot be symlinks (symlinked presets are ignored).

### Edit and generation presets

Both preset kinds live in the same folder. DataForge classifies a preset by whether it has a source loader (a node titled `DataForge Input`, or a sole untitled `LoadImage`, `LoadVideo`, or `VHS_LoadVideo` that is not a [reference](#references)):

| Preset kind | Has source loader | Available in |
| --- | --- | --- |
| **Edit preset** | Yes | **Run ComfyUI workflow** (**Edit files** or **Generate new files** with start file), **Workflow** steps, **LoRA showcase** (if model node found), **Studio** (if `DataForge Prompt` present) |
| **Generation preset** | No | **Run ComfyUI workflow** (**Generate new files** only), **LoRA showcase** (if model node found), **Studio** (if `DataForge Prompt` present) |

Unparseable presets still appear in menus so launching one tells you exactly what to fix. If a workflow loads an auxiliary image (such as a ControlNet map or style image), title that loader `DataForge <name>` so it becomes a [reference slot](#references) instead of colliding with the source loader.

### Input and output nodes

Generation presets need only an output saver. If a workflow has exactly one loader and one saver, no titles are needed:

| Media | Auto-detected loaders | Auto-detected savers |
| --- | --- | --- |
| Images | `LoadImage` | `SaveImage` (plus `PreviewImage`, `SaveImageWebsocket` when titled) |
| Video / animation | `LoadVideo`, `VHS_LoadVideo` | `SaveVideo`, `VHS_VideoCombine` (plus `SaveWEBM`, `SaveAnimatedWEBP`, `SaveAnimatedPNG` when titled) |

When a workflow has multiple loaders or savers (including preview nodes), disambiguate using **node titles** (not node class types):

| Node title | Role | Input rewritten by DataForge |
| --- | --- | --- |
| `DataForge Input` | Primary source loader | `image`, `file`, or `video` (uploaded filename) |
| `DataForge Output` | Result saver | `filename_prefix` (or `filename` for direct file writers) |

- **Strict output binding.** Ambiguous workflows are refused. If the designated `DataForge Output` produces no file, that item fails—outputs from other savers are never substituted.
- **Unsupported node classes.** Path-based loaders (`VHS_LoadVideoPath`, `VHS_LoadImagePath`) are forbidden because DataForge uploads files into ComfyUI's input directory rather than passing host paths. `VHS_BatchManager` is also forbidden because follow-up batch prompts cannot be tracked or cancelled as one run.

### Optional nodes

Add these **node titles** to expose standard controls in dialogs, showcases, and Studio:

| Node title | Input rewritten | Behavior |
| --- | --- | --- |
| `DataForge Prompt` | `text`, `value`, or `prompt` | Receives the entered prompt (blank keeps preset value); required for **Studio** and **Save as caption** |
| `DataForge Seed` | `seed`, `noise_seed`, or `value` | Receives the seed (blank keeps preset value in Edit mode, or draws a random seed in Generate/Studio) |
| `DataForge Mask` | `image` | Used by **Generative fill**; **Run ComfyUI workflow** leaves its saved file intact |
| `DataForge Model` | None | Marks each diffusion model loader where **LoRA showcase** attaches `LoraLoaderModelOnly` |

> [!NOTE]
> `DataForge Prompt`, `DataForge Seed`, and custom inputs must hold direct widget values on the titled node (not incoming connections). Duplicate titles for `DataForge Prompt`, `DataForge Seed`, `DataForge Mask`, or custom inputs are ignored as absent—keep each title unique.

### References

Title any media loader `DataForge <name>` to turn it into a dedicated media slot in **Run ComfyUI workflow** and **Studio**:

| Slot accepts | Supported loader nodes |
| --- | --- |
| Image | `LoadImage`, `LoadImageMask` |
| Video or GIF | `LoadVideo`, `VHS_LoadVideo` |
| Audio | `LoadAudio`, `VHS_LoadAudioUpload` |

- **Numbered series.** Name sequential slots `DataForge Image 1` through `DataForge Image 9`, `DataForge Video 1`, `DataForge Audio 1`, etc. (slots sort images → videos → audio in numeric order). When wired into `MiniMaxH3ReferenceToVideo`, **Studio** automatically maps plugged-in slots to `<Picture N>`, `<Video N>`, and `<Audio N>` tags.
- **Role names.** Descriptive titles like `DataForge First frame` or `DataForge Style` create single-file named slots.
- **Wire to optional inputs.** Connect reference loaders to optional inputs so empty slots can be pruned cleanly at run time.
- **Unique & literal.** Two reference loaders sharing a title—or a loader receiving its filename via a node link—are refused.

### Custom inputs

Any **non-loader** node titled `DataForge <name>` (such as `DataForge Denoise` or `DataForge Steps`) adds a field named `<name>` to **Run ComfyUI workflow**, **LoRA showcase**, and **Studio**:

- Title a primitive node (`PrimitiveInt`, `PrimitiveFloat`, `PrimitiveString`, `PrimitiveStringMultiline`, `PrimitiveBoolean`) and wire its output wherever needed.
- DataForge rewrites the node's `value` input (or its sole literal input if it has no `value`). Leaving a field blank preserves the value saved inside the preset.

## Generative fill setup

The image editor's **Fill** tool runs **Qwen-Image 2.1** using ComfyUI's native masked KSampler. The bundled Fast and Quality workflows live in [`comfy_fill_templates/`](../../comfy_fill_templates/) (`qwen21_fill_fast.json` and `qwen21_fill_quality.json`). See [Using generative fill](../guides/media-editing.md#generative-fill) for the painting workflow.

### Install models

1. Update ComfyUI to a release with Qwen-Image 2.1 support (specifically the `TextEncodeQwenImage21` node; templates target ComfyUI `0.42.0`+ core nodes only).
2. Download the four files from [Comfy-Org/Qwen-Image-2.1](https://huggingface.co/Comfy-Org/Qwen-Image-2.1) into your `ComfyUI/models/` folders:

| Model file | `ComfyUI/models/` folder | Used by |
| --- | --- | --- |
| `qwen_image_2.1_int8_convrot.safetensors` | `diffusion_models/` | Fast & Quality |
| `qwen3vl_8b_int8_convrot.safetensors` | `text_encoders/` | Fast & Quality |
| `qwen_image_2.1_vae_bf16.safetensors` | `vae/` | Fast & Quality |
| `qwen_image_2.1_turbo_lora_avg_rank_178_bf16.safetensors` | `loras/` | Fast only |

- **BF16 weights.** You can substitute the BF16 diffusion model and text encoder from the same repository by updating their filenames in **Settings > Integrations > Generation**. Keep all weights from the same Qwen-Image 2.1 release.
- **Turbo LoRA vs. Turbo checkpoint.** **Fast** applies the Turbo LoRA onto the base model—do not point it at the separate standalone Turbo checkpoint, which uses a different schedule.
- **Live readiness check.** Opening the **Fill** tool queries ComfyUI and reports any missing node or model file immediately. An unready mode stays selectable with **Generate** disabled (DataForge never silently switches modes).

> [!IMPORTANT]
> The Qwen-Image 2.1 weights are distributed under the [Qwen Research license](https://huggingface.co/Qwen/Qwen-Image-2.1/blob/main/LICENSE). Review its terms before commercial use.

### Presets and settings

| Preset | LoRA | Steps | CFG | Sampler / scheduler |
| --- | --- | --- | --- | --- |
| **Fast** | Turbo LoRA (`1.0`) | `8` | `1.0` | `euler` / `simple` |
| **Quality** | None | `COMFY_FILL_QUALITY_STEPS` (`30`) | `COMFY_FILL_QUALITY_CFG` (`3.0`) | `euler` / `simple` |

Both templates use an empty negative prompt (inert at CFG `1.0`; above `1.0`, Quality evaluates conditional + unconditional guidance on every step).

Configure filenames (as ComfyUI lists them, using `/` or `\` for subfolders, `1`–`200` chars) and Quality sampling under **Settings > Integrations > Generation** or in `.env`:

| Variable | Default | Valid range / constraint | Controls |
| --- | --- | --- | --- |
| `COMFY_FILL_DIFFUSION_MODEL` | `qwen_image_2.1_int8_convrot.safetensors` | `1`–`200` chars | Diffusion model filename |
| `COMFY_FILL_TEXT_ENCODER` | `qwen3vl_8b_int8_convrot.safetensors` | `1`–`200` chars | Text encoder filename |
| `COMFY_FILL_VAE` | `qwen_image_2.1_vae_bf16.safetensors` | `1`–`200` chars | VAE filename |
| `COMFY_FILL_TURBO_LORA` | `qwen_image_2.1_turbo_lora_avg_rank_178_bf16.safetensors` | `1`–`200` chars | Turbo LoRA filename (Fast only) |
| `COMFY_FILL_QUALITY_STEPS` | `30` | `1`–`100` | Sampling steps for Quality |
| `COMFY_FILL_QUALITY_CFG` | `3.0` | `1.0`–`10.0` | CFG scale for Quality |

### What ComfyUI receives

Each fill uploads two PNGs into ComfyUI's `input/dataforge/`:

1. **Context crop:** A region surrounding your painted mask (at least `384 px` per side, scaled to ~`1 MP` on a `32 px` grid, up to `2×` upscale). Transparent inputs retain alpha for RGBA editing in the Qwen-Image 2.1 VAE.
2. **Binary mask:** White over the painted selection expanded by a small border.

Inside ComfyUI, the workflow paints solid magenta (`#FF00FF`) over the masked region on a separate instruction-reference image so `TextEncodeQwenImage21` knows where to edit without seeing the removed object, while the KSampler denoises the original latent through the noise mask. DataForge scales the output back, composites it onto the original through a feathered alpha mask so outside pixels stay untouched, and stores the fill losslessly. Every generation uses a fresh random seed.
