# Settings dialog & defaults

[Documentation](../README.md)

Configure DataForge's appearance, notifications, AI services, storage limits, and history retention from **Settings** (`Ctrl+,`), and review which Job sheet options are remembered between runs.

- [How the Settings dialog works](#how-the-settings-dialog-works)
- [Settings pages](#settings-pages)
  - [Appearance](#appearance) · [Notifications](#notifications) · [Vision model](#vision-model) · [Integrations](#integrations) · [Data](#data) · [About](#about)
- [Job dialog options](#job-dialog-options)
  - [Reset on every run](#reset-on-every-run) · [ComfyUI job memory](#comfyui-job-memory)

For `.env` configuration, precedence rules, server ports, and Windows hardware sensors, see [Environment, server & sensors](environment.md).

## How the Settings dialog works

- **Instant apply.** Every toggle, slider, and selection applies immediately with no **Save** button or restart required. Text fields save on `Enter` or blur (`Escape` discards your edit). Invalid values stay in the field alongside an inline error message.
- **Value source badges.** Each setting displays whether its active value is **Saved** (stored in DataForge's SQLite database), comes from **.env** (or OS environment), or is the **Default**. Click the reset arrow beside **Saved** (or a slider group's shared **Reset** button) to remove the saved override and fall back to `.env` / default.
- **Search.** Use the search box at the top left of Settings (or **Quick actions**, `Ctrl+P`) to jump straight to any setting by name.
- **Running jobs.** Changing connection or sampling settings does not alter an AI job already in progress—finish or cancel the job first.

## Settings pages

### Appearance

| Page | Controls |
| --- | --- |
| **Appearance > Color scheme** | **Light**, **Dark**, or **System** |
| **Appearance > Gallery** | **Cards:** **Caption lines** slider (`0` = hidden), **Show megapixels**, **Show aspect ratio**.<br>**Card actions:** choose which of 15 actions appear on hover (defaults: **Star**, **Edit**, **Copy caption**, **Move file**, **Delete**; also **Open**, **Open in video editor**, **Open in image preview**, **Save a frame as JPG**, **Copy file**, **Rename file**, **Resolve issue**, **Review candidate**, **Resolve duplicate**, **Review quality**).<br>**List:** **Show a caption preview**.<br>**Folders:** **Show hidden folders**, **Folder mosaic** (**Oldest created**, **Newest created**, **Starred**).<br>**Background:** **Show snowfall** (automatically paused when your OS requests reduced motion) |
| **Appearance > Editor** | Line wrapping, line numbers, spell checking and language, word suggestions, and **Show bounding boxes** (toggles Ideogram `bbox` overlays on images globally) |

### Notifications

- **Show desktop notifications:** Displays OS desktop notifications while DataForge is in the background (prompts for browser permission).
- **Send to the desktop:** Filter desktop notifications to all events, warnings and errors, or errors only.

### Vision model

| Page | Controls | Deep reference |
| --- | --- | --- |
| **Vision model > Server** | API URL, API key, Model ID, Max tokens, Top-k, Draft caption threshold, **Test connection** | [Vision model settings](../integrations/vision-models.md#vision-model-settings) |
| **Vision model > Sampling** | Separate Temperature, Top-p, Min-p, Presence penalty, and Repeat penalty profiles for **Thinking** and **Thinking off** | [Sampling and thinking](../integrations/vision-models.md#sampling-and-thinking) |
| **Vision model > Media input** | Image pixel budget, Video keyframes/s, Max keyframes, Short-clip and Long-clip frame pixel budgets | [Media input budgets](../integrations/vision-models.md#media-input-budgets) |

### Integrations

| Page | Controls | Deep reference |
| --- | --- | --- |
| **Integrations > Generation** | **ComfyUI URL** + **Test connection**; Generative fill model filenames (Diffusion model, Text encoder, VAE, Turbo LoRA), **Quality steps**, and **Quality CFG** | [ComfyUI](../integrations/comfyui.md#connect-comfyui), [Fill setup](../integrations/comfyui-presets.md#presets-and-settings) |
| **Integrations > Training** | **AI-Toolkit URL** and **Fizgig URL** + **Test connection** | [AI-Toolkit](../integrations/ai-toolkit.md), [Fizgig](../integrations/fizgig.md) |

### Data

- **Data > History:** Configure **Job history** retention (`0`–`36,500` days, default `30`; `0` keeps forever) and **Notification history** retention (`0`–`36,500` days, default `3`; capped at 50 entries). Also provides **Jobs > Delete all** and **Clear** buttons for recent folders, recent quick actions, per-folder job options, and per-folder display/sort/filter memory.
- **Data > Storage:** Inspect current thumbnail cache usage, set the cache ceiling (`0`–`1,048,576` MiB, default `2048`; `0` disables eviction), or click **Clear cache**.

> [!CAUTION]
> Clicking **Delete all** next to **Jobs** under **Settings > Data > History** **cancels any currently running jobs** and permanently removes every job record—which **destroys caption-job undo history**. None of the **Clear** or **Delete all** actions under **Data** ever delete your dataset media or captions.

### About

- **About > About:** Displays DataForge version, Python runtime version, FFmpeg location, detected GPU, active storage/config paths, and **Copy diagnostics** (automatically omits your Vision API key).
- **About > Performance:** Live sparklines, CPU load (overall and per-thread), CPU temperature & package power (where available), RAM usage, GPU load/VRAM/temperature/power (with per-program VRAM breakdown), disk, and network telemetry.

## Job dialog options

Options inside the **Job sheet** are UI choices rather than environment variables. Most are remembered **per folder**, and newly opened folders inherit your most recent choices.

| Option | Jobs | Default | Effect |
| --- | --- | --- | --- |
| **Format** | Set captions, Auto-caption | **Prose** | Writes **Prose** or **Ideogram 4** JSON captions (in Auto-caption, Ideogram 4 captions images only and turns **Caption audio** off) |
| **Thinking** | Auto-caption, Verify captions, Edit captions | **Max** | Controls reasoning effort and selects the matching sampling profile; falls back to the model's strongest supported level |
| **Preserve thinking** | Auto-caption, Verify captions, Edit captions | On | Preserves prior reasoning in multi-turn templates (unavailable when Thinking is **Off**; current jobs send single-turn prompts) |
| **Caption audio** | Auto-caption | Off | Sends the first 15 s of video audio alongside keyframes |
| **Instruction** | Verify captions, Edit captions | — | Optional dataset context for Verify captions; required rewrite instruction for Edit captions |
| **Send media** | Edit captions | Off | Attaches downscaled image or video keyframes so edits can verify or add visual details |
| **System prompt** | Verify captions, Edit captions | Off | Prepends (**Before**) or appends (**After**) the folder's `.sysprompt` to your instruction |

### Reset on every run

Safety-sensitive switches deliberately reset to their safe default every time you open the Job sheet (unless saved inside a [Workflow](../guides/automation.md#workflows) step):

- **Edit captions** and **Find & replace:** **Back up captions first** resets to **On**.
- **Set captions:** overwrite permission resets to **Off**.
- **Auto-adjust:** **Replace earlier adjustments** and **Reset all color adjustments to zero** reset to **Off**.
- **Resize:** **Reset size to the original** resets to **Off**.
- **Trim to length:** **Clear the trim** resets to **Off**.

**Always overwrite:** **Backup captions** always overwrites `.backup/` copies, and **Watermark** always overwrites `watermarked/` outputs.

### ComfyUI job memory

- **Run ComfyUI workflow:** Remembers the last preset globally; per preset, remembers prompt, custom inputs, reference slot picks (while files remain in the folder), mode (**Edit files** / **Generate new files**), seed, and start file (while in the folder); per folder, remembers candidate overwrite, generation count, prefix, and **Save as caption**. Launching an embedded workflow from the inspector does not overwrite remembered settings.
- **LoRA showcase:** Remembers the entire last run per folder (including seeds); saved **Sets** are shared across all folders.
- **Keep original metadata:** Defaults to **On** and is remembered across both single-item and bulk candidate acceptance.
