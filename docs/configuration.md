# Configuration

[Documentation](README.md)

Use **Settings** (`Ctrl+,`) to connect services and tune AI jobs. Browsing, manual captioning, editing, and local checks need no model and no `.env` file.

Environment variables cover startup options and supply defaults for Settings; see [How settings are loaded](#how-settings-are-loaded). Integration-specific options are in the [ComfyUI](comfyui.md#connect-comfyui), [AI-Toolkit](ai-toolkit.md#connect-ai-toolkit), and [Fizgig](fizgig.md#connect-fizgig) guides.

- [Settings dialog](#settings-dialog)
- [Connect a vision model](#connect-a-vision-model)
  - [Tested models](#tested-models) · [Vision model settings](#vision-model-settings)
- [Media input budgets](#media-input-budgets)
  - [Defaults and sampling rules](#defaults-and-sampling-rules) · [Audio](#audio)
- [Sampling](#sampling)
  - [Thinking choices](#thinking-choices)
- [Job dialog options](#job-dialog-options)
- [How settings are loaded](#how-settings-are-loaded)
- [Server, storage, and logging](#server-storage-and-logging)
- [Data sent to integrations](#data-sent-to-integrations)
- [Hardware sensors on Windows](#hardware-sensors-on-windows)
- [Troubleshooting](#troubleshooting)

## Settings dialog

| Section | Contains |
| --- | --- |
| **Appearance > Color scheme** | Light, Dark, or System |
| **Appearance > Gallery** | Caption length on large and small cards; megapixels on cards and aspect ratio on large cards; which [card actions](user-guide.md#find-files) appear on hover; the list's caption preview; hidden folders and folder mosaic order; the snowfall behind the files |
| **Appearance > Editor** | Line wrapping, line numbers, spell checking and its language, word suggestions, and whether Ideogram captions show their bounding boxes |
| **Notifications** | **Show desktop notifications** and **Send to the desktop** |
| **Vision model > Server** | Connection and limits |
| **Vision model > Sampling** | Separate profiles for thinking and for thinking off |
| **Vision model > Media input** | Image and video budgets |
| **Integrations > Generation** | ComfyUI URL; [generative fill](comfyui.md#generative-fill) model files, Quality steps, and Quality CFG |
| **Integrations > Training** | AI-Toolkit URL and Fizgig URL |
| **Data > History** | Job and notification retention; **Delete all jobs**; **Clear** for recent folders, recent quick actions, per-folder job options, and per-folder display, sort, and filters |
| **Data > Storage** | Thumbnail-cache size and limit; **Clear cache** |
| **About > About** | Version, runtimes, GPU, and storage/config paths; **Copy diagnostics** |
| **About > Performance** | Live CPU, RAM, GPU, VRAM, disk, and network telemetry |

- **Desktop notifications** appear while DataForge is in the background, after the browser asks for permission. **Send to the desktop** narrows them to warnings and errors, or errors only.
- **Copy diagnostics** leaves out the API key.

**Saving and resetting**

- **Every change applies at once**, without a restart; a text field saves on `Enter` or when you leave it, and `Escape` takes back what you typed. A value DataForge refuses stays in the field with the reason.
- **Value source.** Each field says whether its value is **Saved**, comes from **.env** (or the environment), or is the **Default**. The arrow beside **Saved** removes the saved value; groups of sliders share one **Reset**.
- **Search** at the top left finds a setting by its name.
- **Clear** actions remove app history and cache, never dataset media or captions.
- **Running jobs.** A running AI job keeps the connection it started with. Finish or cancel it before retuning.

## Connect a vision model

Auto-caption and Verify captions need an OpenAI-compatible chat-completions server that accepts images. Edit captions sends text only, unless **Send media** is on. Install and run the model server separately, then:

1. Open **Settings > Vision model > Server**.
2. Enter the API URL, including `/v1`, and a key if the server requires one. The default URL is `http://127.0.0.1:8888/v1`.
3. Select **Test connection**. It tests the entered address and key and lists the model ids the server reports.
4. Choose the server's model id. The default `Qwen/Qwen4-35B-A3B` is only an id, not a model download.
5. Try **Auto-caption**, **Edit captions**, or **Verify captions** on a few files. Auto-caption also needs a [system prompt](user-guide.md#folder-instructions).

- **Test connection** only checks the server's model list; it does not prove that image or audio input works.
- **API key.** A saved key is never displayed again. If the key field is blank during a test, the saved or environment key is used.

**llama.cpp** needs the model in GGUF format and its matching multimodal projector, which lets the model see images. Load both:

```bash
llama-server --port 8888 -m <model.gguf> --mmproj <mmproj.gguf>
```

- Some download-based llama.cpp setups load the projector automatically; see its [multimodal instructions](https://github.com/ggml-org/llama.cpp/blob/master/docs/multimodal.md).
- If the server uses `--api-key`, enter the same key in Settings.

### Tested models

**Qwen4 35B A3B is the recommended starting point**, and **Muse Glimmer 1.5 30B** is the recommended dense model. For llama.cpp, try the `UD-Q4_K_XL` GGUF quantization of [Qwen4 35B A3B](https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF) or [Muse Glimmer 1.5 30B](https://huggingface.co/unsloth/Muse-Glimmer-1.5-30B-GGUF). Quantization reduces the memory the weights need; leave room for context and media input as well.

| Model | When to choose it |
| --- | --- |
| [Qwen4 35B A3B](https://huggingface.co/Qwen/Qwen4-35B-A3B) | Default recommendation for image and video captioning; mixture-of-experts (MoE) |
| [Muse Glimmer 1.5 30B](https://huggingface.co/meta-models/Muse-Glimmer-1.5-30B) | Recommended dense model |
| [Qwen3.8 27B](https://huggingface.co/Qwen/Qwen3.8-27B) | Alternative dense model |
| [Inkling 2 Mini](https://huggingface.co/thinkingmachines/Inkling-2-Mini) | Smaller MoE model for limited memory |
| [Qwen3-Omni 30B A3B Instruct](https://huggingface.co/Qwen/Qwen3-Omni-30B-A3B-Instruct) | Captions video audio as well as frames |
| [Gemma 4 31B](https://huggingface.co/google/gemma-4-31B-it) / [26B A4B](https://huggingface.co/google/gemma-4-26B-A4B-it) | Alternative dense / MoE models |

- **Qwen4 35B A3B.** Activates about 3B of its 35B parameters per token, so most can be offloaded to system memory.
- **Muse Glimmer 1.5 30B.** Thinking cannot be turned off, so cap the output tokens. Start with top-k `64` and min-p `0.05`.
- **Inkling 2 Mini.** Activates about 3.4B of its 26.4B parameters per token. Thinking cannot be turned off, so cap the output tokens.
- **Qwen3-Omni 30B A3B Instruct.** Turn on **Caption audio**; the server must accept `input_audio` parts.
- **Gemma 4.** Start with repeat penalty `1.1`.

[Thinking choices](#thinking-choices) lists what each of these models offers.

Abliterated and uncensored GGUF builds — huihui-ai's [Qwen4 35B A3B](https://huggingface.co/huihui-ai/Huihui-Qwen4-35B-A3B-abliterated-GGUF), [Qwen3.8 27B](https://huggingface.co/huihui-ai/Huihui-Qwen3.8-27B-abliterated-GGUF), and [Inkling 2 Mini](https://huggingface.co/huihui-ai/Huihui-Inkling-2-Mini-abliterated-GGUF), and AtomicChat's [Muse Glimmer 1.5 30B](https://huggingface.co/AtomicChat/Muse-Glimmer-1.5-30B-Uncensored-GGUF) — reduce refusals. Check their captions on a small, representative selection before a full run.

Load the matching projector and a compatible chat template for your model.

### Vision model settings

All of these are under **Settings > Vision model > Server**, except `OPENAI_TIMEOUT`, which is environment-only.

| Variable | Default | Accepted value | Effect |
| --- | --- | --- | --- |
| `OPENAI_API_BASE_URL` | `http://127.0.0.1:8888/v1` | HTTP(S) URL, including `/v1` | Address of the OpenAI-compatible API |
| `OPENAI_API_KEY` | `EMPTY` | Nonempty key, at most 500 characters, without whitespace | API key |
| `OPENAI_MODEL` | `Qwen/Qwen4-35B-A3B` | Nonempty model id, at most 200 characters | Model id; use the server's id |
| `OPENAI_MAX_TOKENS` | `16384` | Integer ≥ 1 | Response cap |
| `OPENAI_TOP_K` | `20` | Integer ≥ 0 | Server-specific top-k sampling |
| `DRAFT_CAPTION_THRESHOLD` | `256` | Integer ≥ 1 | Caption length in characters |
| `OPENAI_TIMEOUT` | `600` | Positive seconds | Time limit per response |

- `OPENAI_API_KEY`. `EMPTY` is the placeholder for no key.
- `OPENAI_MAX_TOKENS` includes any reasoning the server counts.
- `DRAFT_CAPTION_THRESHOLD` is used by Auto-caption only; see below.
- `OPENAI_TIMEOUT`. Nonpositive or malformed values use the default.
- **Retries.** Each model call gets up to three attempts, with a 10-second connection timeout.

**Draft threshold** decides what Auto-caption does with each file:

| Existing caption | Auto-caption |
| --- | --- |
| None or empty | Writes one from the media alone |
| Up to the threshold | Treats it as a draft and expands it |
| Longer than the threshold | Skips it (`skipped_long`) |

- **Too short.** A generated caption at or under the threshold is retried, and reported as `too_short` if every attempt is too short.
- **Longer captions.** Raise the threshold and make sure the system prompt asks for enough detail.
- **Other jobs.** Verify captions and Edit captions ignore the threshold. In Auto-caption's **Ideogram 4** format, the threshold applies to `high_level_description`, and complete JSON captions are skipped.

## Media input budgets

Tune **Settings > Vision model > Media input** when captions miss detail, or when requests exceed GPU memory or context (how many input and response tokens the model can handle). Adjust these before sampling: more frames and pixels use more memory and context.

| Problem | Change |
| --- | --- |
| Images miss fine detail | Raise **Pixel budget** |
| Short clips exhaust memory | Lower **Frame budget, short clips**, for example to `524288` |
| Long clips still exhaust memory | Also lower **Frame budget, long clips** |
| Brief actions fall between frames | Raise **Keyframes** (per second) |
| Short clips miss fine detail | Raise **Frame budget, short clips** |

- **Frame budget, long clips** also sets the resize floor; see **Frame size** below.
- **Keyframes** (per second) helps only below the cap set by **Max keyframes**.

### Defaults and sampling rules

All five are positive integers under **Settings > Vision model > Media input**. They apply to Auto-caption, Verify captions, and Edit captions when **Send media** is on. Originals never change; request images are converted to JPEG. Only a video's first 15 seconds are sent, the same span as **Caption audio**.

| Variable | Default | Controls |
| --- | --- | --- |
| `IMAGE_MAX_PIXELS` | `2097152` | Pixel budget for a still, or a GIF's or animated WebP's first frame |
| `VIDEO_KEYFRAMES_PER_SECOND` | `2` | Requested frames per second, before the cap |
| `VIDEO_MAX_KEYFRAMES` | `42` | Maximum frames sent per video |
| `VIDEO_FRAME_MAX_PIXELS` | `1048576` | Per-frame pixel budget for clips up to 7 seconds |
| `VIDEO_FRAME_MIN_PIXELS` | `262144` | Per-frame budget for clips of 15 seconds or more |

`VIDEO_FRAME_MIN_PIXELS` is also the basis of the per-side size floor.

**Frame count**

- **Known duration.** DataForge requests `min(max(fps × ceil(seconds) + 2, 8), max_keyframes)` evenly spaced frames, including both ends, where `seconds` stops at 15. The maximum may be set below 8.
- **Unknown duration.** 8 frames; without a usable frame rate they span the whole clip.
- **Fewer decodable frames.** The video sends fewer.
- **At the defaults,** a clip of 15 seconds or more sends 32 frames, so **Max keyframes** only caps a raised rate.

**Frame size**

- **Budget by length.** The per-frame budget is the short-clip value up to 7 seconds, then falls linearly until 15 seconds to the smaller of the two budgets.
- **Resize.** A picture (stills included) over its budget is shrunk to fit, each side rounded down to a multiple of 32; one within budget is sent at its original size.
- **Size floor.** No side goes below `sqrt(VIDEO_FRAME_MIN_PIXELS)`, rounded down to the same grid and kept between 32 and 512 pixels.

At the default floor, a 1920 × 1080 frame becomes:

| Budget | Sent size |
| --- | --- |
| 1,048,576 pixels | 1344 × 768 |
| 524,288 pixels | 960 × 512 |
| 262,144 pixels | 896 × 512 |

As the last row shows, the floor can exceed the budget (458,752 pixels for a 262,144-pixel budget); the aspect ratio is kept. To shrink frames below it, lower the long-clip budget as well as the short-clip one. Actual vision-token use depends on the model and server, not on frame counts alone.

### Audio

**Caption audio** sends the first 15 seconds of a video's first audio track as 16 kHz mono WAV, in the same request as its frames. There is no audio budget setting.

- **Server support.** The server and model must accept OpenAI `input_audio` parts; a vision-only setup may reject or ignore them.
- **FFmpeg** is required.
- **Videos without audio** are still captioned from their frames, and the result notes that the video had no audio.
- **Never sent.** Images, GIFs, animated WebPs, Verify captions, and Edit captions never send audio.

## Sampling

Tune sampling last, once the connection and media budgets work. Thinking and thinking off each have their own profile under **Settings > Vision model > Sampling**; top-k is shared and lives under **Server**.

**Defaults**

| Setting | Thinking variable | Thinking default | Thinking off variable | Thinking off default |
| --- | --- | --- | --- | --- |
| Temperature | `OPENAI_THINKING_TEMPERATURE` | `1.0` | `OPENAI_INSTRUCT_TEMPERATURE` | `0.7` |
| Top-p | `OPENAI_THINKING_TOP_P` | `0.95` | `OPENAI_INSTRUCT_TOP_P` | `0.8` |
| Min-p | `OPENAI_THINKING_MIN_P` | `0.0` | `OPENAI_INSTRUCT_MIN_P` | `0.0` |
| Presence penalty | `OPENAI_THINKING_PRESENCE_PENALTY` | `0.0` | `OPENAI_INSTRUCT_PRESENCE_PENALTY` | `1.5` |
| Repeat penalty | `OPENAI_THINKING_REPEAT_PENALTY` | `1.0` | `OPENAI_INSTRUCT_REPEAT_PENALTY` | `1.0` |

**Ranges and meaning**

| Setting | Range | Meaning | Off at |
| --- | --- | --- | --- |
| Temperature | 0–2 | Randomness; lower is more predictable | — |
| Top-p | 0.01–1 | Probability mass kept for sampling | — |
| Min-p | 0–1 | Drops tokens far less likely than the best one | 0 |
| Presence penalty | −2–2 | Positive values discourage returning to concepts already mentioned | — |
| Repeat penalty | 0–2 | Sent as `repeat_penalty` | 1 |

At 1, the repeat penalty is also left out of the request.

**What reaches the server:**

- Min-p and top-k are sent in `extra_body`.
- The repeat penalty is sent as `repeat_penalty`, the llama.cpp name. A server expecting `repetition_penalty` may reject or ignore it; DataForge does not rename it.
- Thinking **Off** sends `chat_template_kwargs.enable_thinking=false`.
- Every other choice sends `enable_thinking=true` and `preserve_thinking` in `chat_template_kwargs`. A level is also sent as `reasoning_effort`, both at the top level and in `chat_template_kwargs`; **Extra high** is sent as `xhigh`.

Whether these controls work depends on the server and its chat template.

### Thinking choices

The **Thinking** row in Auto-caption, Verify captions, and Edit captions sets how much the model thinks before answering:

- **Off** answers without thinking, and **On** thinks at the model's own default.
- **None**, **Low**, **Medium**, **High**, **Extra high**, and **Max** are effort levels, weakest first. **None** still thinks, briefly.

With llama.cpp or Unsloth Studio, the dialogs offer only what the loaded model's chat template supports. Other servers do not report a template, so they get **Off**, **Low**, **Medium**, and **High**.

Every job starts at **Max**. When the model lacks a choice, its strongest one runs instead.

| Model | Offered |
| --- | --- |
| Qwen4 | Off, Low, High, Extra high |
| Muse Glimmer 1.5 | Low, Medium, High, Extra high |
| Qwen3.8 | Off, Low, Medium, Extra high |
| Inkling 2 | None, Low, Medium, High, Max |
| Qwen3-Omni Instruct | Off |
| Gemma 4 | Off, On |

## Job dialog options

These are choices in each job's dialog, not environment variables. Most are remembered per folder, and a new folder starts from your latest choices.

| Option | Jobs | Default | Effect |
| --- | --- | --- | --- |
| **Format** | Set captions, Auto-caption | **Prose** | Writes **Prose** or **Ideogram 4** JSON captions; in Auto-caption, Ideogram 4 captions images only and turns **Caption audio** off |
| **Thinking** | Auto-caption, Verify captions, Edit captions | **Max** | How much the model thinks before answering; picks the sampling profile |
| **Preserve thinking** | All three | On | Keeps earlier reasoning in multi-turn prompts |
| **Caption audio** | Auto-caption | Off | Sends audio alongside video frames |
| **Instruction** | Verify captions, Edit captions | — | Verify captions: optional dataset facts for the checker. Edit captions: describes the rewrite |
| **Send media** | Edit captions | Off | Sends each file's image or video keyframes so the edit can check and add visible details |
| **System prompt** | Verify captions, Edit captions | Off | **Before** or **After** adds the folder's [system prompt](user-guide.md#folder-instructions) before or after the instruction |

- **Thinking** offers only what the loaded model supports; see [Thinking choices](#thinking-choices).
- **Preserve thinking** works when the template supports it, and is unavailable with thinking off. Current jobs use single-turn prompts.
- **Instruction** is required in Edit captions.

**Not remembered; reset every run:**

- **Back up captions first** in Edit captions and Find & replace starts on. It refreshes existing backups before editing.
- **Set captions** asks for overwrite permission again each time.
- Auto-adjust's **Replace earlier adjustments** and **Reset all color adjustments to zero** start off.
- Resize's **Reset size to the original** and Trim to length's **Clear the trim** start off.

**Always overwrite:** Backup captions replaces existing copies, and Watermark replaces earlier output in `watermarked/`.

**ComfyUI jobs:**

- **Run ComfyUI workflow** remembers the last preset globally; per preset, its prompt, inputs, mode (**Edit** or **Generate**), seed, and the last start file while it is still in the open folder; per folder, overwrite permission, generations, prefix, and caption. Running a file's embedded workflow is not remembered.
- **LoRA showcase** remembers its whole last run per folder, seeds included; showcase sets are shared by every folder.
- **Keep original metadata** is on by default and remembered across individual and bulk acceptance; see [candidate review](comfyui.md#review-candidates).

## How settings are loaded

To set values outside the app:

1. Copy [`.env.example`](../.env.example) to `.env` in the project root.
2. Uncomment what you need.
3. Restart DataForge.

`.env` is gitignored; keep keys and machine-specific paths there, never in source.

For a setting that also appears in **Settings**, the first of these wins:

1. A value saved in **Settings** (stored in the database)
2. An environment variable already set in the shell or OS
3. The project-root `.env`, or `backend/.env` only when the root file does not exist
4. The built-in default

- **Two `.env` files** are never merged.
- **Restart.** Environment changes need a restart.
- **Environment over saved.** To let an environment value win over a saved one, reset it in Settings.
- **Validation.** Settings validates values before saving. A blank, malformed, or out-of-range environment value for a Settings field falls back to the default. An invalid path or bind address in an environment-only setting can stop the server from starting.
- **Paths.** Default paths are relative to the project. A relative override resolves against the server's working directory, normally `backend/`, so prefer absolute paths.

## Server, storage, and logging

**Where** says how to set each value: **env** settings exist only in the environment and need a restart.

**Network**

| Variable | Default | Where | Effect |
| --- | --- | --- | --- |
| `DATAFORGE_UI_PORT` | `18081` | env | The app's port in production; Vite's port in development |
| `DATAFORGE_API_PORT` | `18080` | env | API port, in development only |
| `DATAFORGE_API_HOST` | `127.0.0.1` | env | Address the server binds to |
| `DATAFORGE_SERVE_UI` | off | env | Serve `frontend/dist` |

- **Ports** must be 1 to 65535.
- `DATAFORGE_API_HOST`. Read **Binding to another address** below before changing it.
- `DATAFORGE_SERVE_UI`. The production launcher sets it; leave it unset in development. `0`, `false`, `no`, `off`, or blank means off; any other value means on.

**Binding to another address.** A non-loopback `DATAFORGE_API_HOST` can expose your datasets to the network. Then:

- The API answers only to loopback names and that address (any name when bound to `0.0.0.0` or `::`).
- It always refuses state-changing requests from other origins.
- The development proxy still connects over loopback.

**Storage**

| Variable | Default | Where | Effect |
| --- | --- | --- | --- |
| `DATAFORGE_DATA_DIR` | `backend/data/` | env | Folder for everything below; each variable below moves one item |
| `DATAFORGE_DB_PATH` | `backend/data/app.db` | env | SQLite file for settings, jobs, and notifications |
| `DATAFORGE_THUMBNAIL_CACHE` | `backend/data/thumbnails/` | env | Thumbnail folder |
| `DATAFORGE_THUMBNAIL_CACHE_MAX_MB` | `2048` | Settings > Data > Storage | Cache limit in MiB |
| `DATAFORGE_FILL_RESULTS` | `backend/data/fill_results/` | env | Generative fill results not yet kept and applied |

- **Folders** are created as needed.
- **Thumbnail cache limit.** Least recently used thumbnails go first. `0` means no limit.
- **Fill results** are deleted a day after they were made.

**History**

| Variable | Default | Where | Effect |
| --- | --- | --- | --- |
| `DATAFORGE_JOB_HISTORY_DAYS` | `30` | Settings > Data > History | Days to keep finished jobs |
| `DATAFORGE_NOTIFICATION_HISTORY_DAYS` | `3` | Settings > Data > History | Days to keep notifications |

- **Jobs.** Running jobs are never removed. `0` keeps finished jobs forever.
- **Notifications.** The feed holds at most 50 either way. `0` turns off age pruning.
- **Pruning** runs at startup, hourly, and after you save a retention change.

**Logging**

| Variable | Default | Where | Effect |
| --- | --- | --- | --- |
| `DATAFORGE_LOG_LEVEL` | `WARNING` | env | Log level |

- **Log level.** `DATAFORGE_LOG_LEVEL` takes a standard level such as `DEBUG` or `INFO`; unknown names use `WARNING`. At `INFO` the console also logs every request, the UI's health checks included.
- **Log files.** The backend also writes what the console shows to `logs/backend.log` in the data folder (`backend/data` unless `DATAFORGE_DATA_DIR` moves it), keeping two older files of 5 MB each. If the backend dies in native code, `logs/crash.log` holds a traceback of every thread, under the start time of the process that died.

Launcher and test variables are listed in [Development](development.md#development-variables). ComfyUI, AI-Toolkit, and Fizgig variables are in their own guides.

## Data sent to integrations

The default endpoints are local. A remote endpoint receives the following; its own storage and logging policies apply.

**Vision model, at `OPENAI_API_BASE_URL`**

| Job | Sends |
| --- | --- |
| Auto-caption | Downscaled image/video frames, draft caption if any, and system prompt |
| Verify captions | Downscaled image/video frames, caption, and instruction |
| Edit captions | Caption and instruction |

- **Auto-caption** optionally also sends 15 seconds of audio.
- **Verify captions** sends no audio.
- **Edit captions** with **Send media** also sends downscaled image/video frames.
- **Verify captions** and **Edit captions** also send the folder's system prompt when **System prompt** is **Before** or **After**.

**ComfyUI, at `COMFY_BASE_URL`**

| Job | Sends |
| --- | --- |
| Run ComfyUI workflow, **Edit** | Source media and workflow inputs |
| Run ComfyUI workflow, **Generate**; LoRA showcase | Workflow inputs, prompts included, and the chosen start files |
| Generative fill | A crop around the painted area, its mask, and the instruction |

**AI-Toolkit, at `OSTRIS_BASE_URL`**

Nothing from your datasets. DataForge reads the current run and its queue, and **Stop** asks AI-Toolkit to save a checkpoint. Samples, the loss graph, and stopping read AI-Toolkit's training folder and database directly.

**Fizgig, at `FIZGIG_BASE_URL`**

Nothing from your datasets. DataForge reads the current run, its queue, and its samples, and **Stop** asks Fizgig to save, stop, or drop a queued run.

## Hardware sensors on Windows

The hardware usage popover in the status bar shows these readings:

- **GPU.** Temperature, power draw against its limit, and fan speed, when `nvidia-smi` reports them.
- **CPU on Linux.** DataForge also tries CPU temperature and CPU package power from the kernel's sensors; package power is usually readable only by root.
- **CPU on Windows.** Windows gives normal programs neither CPU reading, so an optional sensor task reads CPU temperature and package power on Intel CPUs and AMD Ryzen through the third-party [PawnIO](https://pawnio.eu) driver.
- **macOS.** The panel shows CPU load and the Mac's own GPU, with its load and the shared memory it uses. macOS gives normal programs no CPU temperature or power reading, so those stay empty.

**Before installing, note that:**

- PawnIO is a kernel driver maintained outside DataForge. DataForge doesn't ship it, but this installer adds it to your system.
- The `AMDFamily17` module can read any AMD internal (SMN) register, while `IntelMSR` allows only a fixed list of registers. Only administrators and SYSTEM can reach either. The sensor task only reads.
- Some users report that game anti-cheat systems object to PawnIO being installed.

**Install.** Right-click `scripts\install-hardware-sensors.bat` and choose **Run as administrator**, or run it from an administrator terminal at the project root:

```bat
scripts\install-hardware-sensors.bat
```

The installer installs PawnIO if it is missing (the official setup at a pinned version, SHA-256 checked, installed silently, which skips PawnIO's own GPL-2.0 copyright window), picks the `IntelMSR` or `AMDFamily17` module from a pinned, digest-checked [PawnIO.Modules](https://github.com/namazso/PawnIO.Modules) release, and registers the **DataForge hardware sensors** task, replacing the older **DataForge CPU temperature** task. It prints the first readings, and removes the task again if nothing can be read. If Windows needs a restart, restart and run it again.

- **The task** starts with Windows, runs as SYSTEM, and polls every second.
- **Readings file.** It writes `%ProgramData%\DataForge\sensors\sensors.json` in an administrator-controlled folder. DataForge reads that file without elevation and hides readings older than 10 seconds.
- **Older installs.** If you installed the CPU temperature task before power was added, run the installer again; until you do, the panel shows no CPU temperature.

**Uninstall** the task and sensor folder from an administrator terminal. PawnIO stays installed, because other tools may rely on it; remove it from Windows settings if nothing else needs it.

```bat
scripts\install-hardware-sensors.bat -Uninstall
```

## Troubleshooting

- **The server is unreachable.** Check that the server is running, the URL includes `/v1`, the key is accepted, and the model id exists. Raise `OPENAI_TIMEOUT` only for a server that connects but answers slowly.
- **Captions ignore the image.** Check that the server runs a vision model and has loaded its projector. A successful connection test only checks the model list.
- **Captions are empty, cut off, or fail on long clips.** Read the server log and the per-file job results. Empty content can mean exhausted GPU memory or context, or thinking output the server does not support. Shrink [media budgets](#media-input-budgets) first; raise response or context limits for truncated answers.
- **A setting change has no effect.** For `.env` changes, restart DataForge, then check for a saved value, an OS or shell variable, or a root `.env` hiding `backend/.env`; see [precedence](#how-settings-are-loaded). Job dialog options are separate from these settings.

For integration failures, see [ComfyUI](comfyui.md#troubleshooting), [AI-Toolkit](ai-toolkit.md#troubleshooting), or [Fizgig](fizgig.md#troubleshooting).
