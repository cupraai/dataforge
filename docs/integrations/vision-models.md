# Vision models

[Documentation](../README.md)

Connect an OpenAI-compatible vision server (such as `llama.cpp`) to power **Auto-caption**, **Verify captions**, and **Edit captions**, then tune pixel budgets, video frame sampling, and sampling profiles for your hardware.

- [Connect a vision model](#connect-a-vision-model)
- [Tested models](#tested-models)
- [Vision model settings](#vision-model-settings)
  - [Draft threshold](#draft-threshold)
- [Media input budgets](#media-input-budgets)
  - [Defaults and sampling rules](#defaults-and-sampling-rules) · [Audio](#audio)
- [Sampling and thinking](#sampling-and-thinking)
  - [Thinking choices](#thinking-choices)
- [Troubleshooting](#troubleshooting)

For Settings UI behavior and environment precedence, see [Settings dialog & defaults](../reference/settings.md) and [Environment, server & sensors](../reference/environment.md).

## Connect a vision model

**Auto-caption** and **Verify captions** require an OpenAI-compatible `/v1/chat/completions` endpoint that accepts image input. **Edit captions** sends text only unless **Send media** is enabled. Install and run the model server separately, then:

1. Open **Settings > Vision model > Server** (`Ctrl+,`).
2. Enter the **API URL** including `/v1` (default `http://127.0.0.1:8888/v1`) and an **API key** if your server enforces one.
3. Click **Test connection** to query `/v1/models` and list the model IDs reported by the server (and refresh live service status immediately).
4. Pick or enter the server's exact **Model ID** (the default `Qwen/Qwen4-35B-A3B` is an identifier, not an automatic download).
5. Test on a few files with **Auto-caption**, **Edit captions**, or **Verify captions**. Remember that **Auto-caption** also requires a `#`-headed [system prompt](../guides/captions.md#folder-instructions).

> [!IMPORTANT]
> - **Test connection** checks only the model list endpoint—it does not verify that a multimodal projector or audio input is loaded.
> - **Live status states.** The status bar and Job sheet sync live across open tabs (refreshing immediately when you change settings or click **Test connection**). Rather than falling back to the configured model ID, the status bar reports **Vision offline** when the server is unreachable, **No model loaded** when `/v1/models` is empty, has no matching single loaded model, or lists only unloaded models on a router/catalog server (tooltip notes `<model> loads on request`), and **Vision error** on HTTP or API-key errors.
> - **API key protection.** Saved keys are never displayed again (leaving the key field blank during a test reuses the saved or environment key). Changing the server URL to a **different origin** automatically clears any saved key unless you supply a new one in the same save, and an `.env` `OPENAI_API_KEY` is never sent to a different saved origin.

**Running with `llama.cpp`:** Load both the GGUF model and its matching multimodal projector (`--mmproj`), which enables vision input:

```bash
llama-server --port 8888 -m <model.gguf> --mmproj <mmproj.gguf>
```

Some download-based `llama.cpp` setups fetch the projector automatically; see llama.cpp's [multimodal documentation](https://github.com/ggml-org/llama.cpp/blob/master/docs/multimodal.md). If you pass `--api-key`, enter the matching key in Settings.

## Tested models

**Qwen4 35B A3B** is the recommended starting point (MoE), and **Muse Glimmer 1.5 30B** is the recommended dense model. For `llama.cpp`, start with the `UD-Q4_K_XL` GGUF quantizations of [Qwen4 35B A3B](https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF) or [Muse Glimmer 1.5 30B](https://huggingface.co/unsloth/Muse-Glimmer-1.5-30B-GGUF), leaving enough RAM/VRAM headroom for context and image tokens.

| Model | Best suited for | Tuning notes |
| --- | --- | --- |
| [Qwen4 35B A3B](https://huggingface.co/Qwen/Qwen4-35B-A3B) | Default recommendation for image & video captioning (MoE) | Activates ~3B of 35B parameters per token; experts offload well to system RAM |
| [Muse Glimmer 1.5 30B](https://huggingface.co/meta-models/Muse-Glimmer-1.5-30B) | Recommended dense model | Thinking cannot be turned off—cap `OPENAI_MAX_TOKENS`; start with top-k `64`, min-p `0.05` |
| [Qwen3.8 27B](https://huggingface.co/Qwen/Qwen3.8-27B) | Alternative dense model | Supports Off, Low, Medium, Extra high thinking |
| [Inkling 2 Mini](https://huggingface.co/thinkingmachines/Inkling-2-Mini) | Smaller MoE for tighter memory (~3.4B active of 26.4B) | Thinking cannot be turned off—cap `OPENAI_MAX_TOKENS` |
| [Qwen3-Omni 30B A3B Instruct](https://huggingface.co/Qwen/Qwen3-Omni-30B-A3B-Instruct) | Captioning video audio alongside frames | Turn on **Caption audio**; server must support `input_audio` parts |
| [Gemma 4 31B](https://huggingface.co/google/gemma-4-31B-it) / [26B A4B](https://huggingface.co/google/gemma-4-26B-A4B-it) | Alternative dense / MoE models | Start with repeat penalty `1.1` |

Always load the matching multimodal projector and compatible chat template for your model.

> [!NOTE]
> Abliterated GGUF builds from huihui-ai—[Qwen4 35B A3B](https://huggingface.co/huihui-ai/Huihui-Qwen4-35B-A3B-abliterated-GGUF), [Muse Glimmer 1.5 30B](https://huggingface.co/huihui-ai/Huihui-Muse-Glimmer-1.5-30B-abliterated-GGUF), [Qwen3.8 27B](https://huggingface.co/huihui-ai/Huihui-Qwen3.8-27B-abliterated-GGUF), and [Inkling 2 Mini](https://huggingface.co/huihui-ai/Huihui-Inkling-2-Mini-abliterated-GGUF)—reduce false refusals. Test caption quality on a small representative slice before running a full dataset.

## Vision model settings

All settings below live in **Settings > Vision model > Server**, except `OPENAI_TIMEOUT` which is environment-only:

| Variable | Default | Valid range / constraint | Effect |
| --- | --- | --- | --- |
| `OPENAI_API_BASE_URL` | `http://127.0.0.1:8888/v1` | `http://` or `https://` URL (no embedded credentials, query, or fragment; port `1`–`65535`) | OpenAI-compatible API base URL including `/v1` |
| `OPENAI_API_KEY` | `EMPTY` | `1`–`500` chars, no whitespace | Bearer key (`EMPTY` is the local no-key placeholder) |
| `OPENAI_MODEL` | `Qwen/Qwen4-35B-A3B` | `1`–`200` chars | Model ID sent in requests |
| `OPENAI_MAX_TOKENS` | `16384` | `1`–`1,000,000` | Maximum completion tokens (includes reasoning tokens when counted by the server) |
| `OPENAI_TOP_K` | `20` | `0`–`100,000` | Server-specific top-k sampling (shared across thinking profiles) |
| `OPENAI_CONCURRENCY` | `0` (Auto) | `0`–`32` | Parallel requests for text-only edits and still images (`0` detects server slots and context) |
| `OPENAI_VIDEO_CONCURRENCY` | `0` (Auto) | `0`–`32` | Parallel requests for video clips (`0` keeps concurrency within the server's context budget) |
| `DRAFT_CAPTION_THRESHOLD` | `256` | `1`–`100,000` | Character threshold for **Auto-caption** draft expansion |
| `OPENAI_TIMEOUT` | `600` (env only) | Positive seconds | Per-request response timeout (invalid values fall back to `600`) |

- **Parallel requests and continuous batching.** Dense models are memory-bandwidth bound at batch size 1; sending 2–4 concurrent requests against a `llama-server` with multiple slots (`-np 4`, the default) and sufficient `-c` multiplies aggregate throughput with zero quality change. At `0` (**Auto**), DataForge reads `total_slots` and `n_ctx` from `/props` (falling back to `1` on servers without `/props`), automatically caps multi-frame video concurrency so clips fit in context, groups items by system prompt to keep prefix caches warm, prefetches media decoding ahead of inference, and steps down automatically if the server ever reports context exhaustion (`HTTP 400`). Keep `f16` KV cache if you want zero quantization drift on fine details and bounding boxes.
- **Streaming and retries.** Vision requests stream over SSE so cancellation, extreme verbatim repetition loops, and **Edit captions** replies already past its length ceiling abort early instead of burning `OPENAI_MAX_TOKENS`. Every vision request makes up to **3 attempts** with a 10-second connect timeout. On retry, JPEG encoding steps down slightly (`85` → `84` → `83`) so servers like `llama.cpp` do not serve a cached identical failure.
- **Active jobs.** Changing Settings does not alter a job already running; finish or cancel it first.

### Draft threshold

`DRAFT_CAPTION_THRESHOLD` applies to **Auto-caption** only (**Verify captions** and **Edit captions** ignore it):

| Existing caption | Auto-caption action |
| --- | --- |
| Missing or empty | Generates a fresh caption from the media alone |
| Length ≤ threshold | Treats it as a rough draft and expands it |
| Length > threshold | Skips the file (`skipped_long`) |

- **Too-short retries (Prose format).** A generated prose caption at or under the threshold is retried and marked `too_short` if all attempts stay too short. To write longer captions, raise the threshold and ask for more detail in `.sysprompt`.
- **Ideogram 4 format.** Complete Ideogram JSON captions are always skipped regardless of `high_level_description` length. For incomplete JSON or prose inputs, the threshold decides whether to keep or expand `high_level_description`, and generated Ideogram descriptions have no `too_short` retry floor.

## Media input budgets

Tune **Settings > Vision model > Media input** before adjusting sampling parameters—pixels and keyframes drive VRAM and context consumption directly.

| Symptom | Recommended adjustment |
| --- | --- |
| Still images miss fine details | Raise **Pixel budget** (`IMAGE_MAX_PIXELS`) |
| Short video clips exhaust VRAM or context | Lower **Frame budget, short clips** (for example to `524288`) |
| Longer video clips still exhaust memory | Lower **Frame budget, long clips** (`VIDEO_FRAME_MIN_PIXELS`) as well |
| Fast actions are missed between sampled frames | Raise **Keyframes** per second (`VIDEO_KEYFRAMES_PER_SECOND`) |
| Short clips need sharper detail | Raise **Frame budget, short clips** (`VIDEO_FRAME_MAX_PIXELS`) |

### Defaults and sampling rules

All five budgets apply to **Auto-caption**, **Verify captions**, and **Edit captions** (when **Send media** is on). Originals are never modified; frames are encoded to JPEG in memory. Only a video's **first 15 seconds** are sampled (matching **Caption audio**).

| Variable | Default | Valid range | Controls |
| --- | --- | --- | --- |
| `IMAGE_MAX_PIXELS` | `2097152` (~2 MP) | `1`–`100,000,000` | Pixel budget for stills, or frame 1 of GIF / animated WebP |
| `VIDEO_KEYFRAMES_PER_SECOND` | `2` | `1`–`60` | Target keyframes per second before the cap |
| `VIDEO_MAX_KEYFRAMES` | `42` | `1`–`1,000` | Maximum frames sent per video |
| `VIDEO_FRAME_MAX_PIXELS` | `1048576` (~1 MP) | `1`–`100,000,000` | Per-frame pixel budget for clips up to 7 seconds |
| `VIDEO_FRAME_MIN_PIXELS` | `262144` (~0.25 MP) | `1`–`100,000,000` | Per-frame budget at 15 seconds or longer, and basis of the side floor |

**Frame count:**

- Known duration: `min(max(fps × ceil(min(seconds, 15)) + 2, 8), max_keyframes)` evenly spaced frames including both ends (setting `VIDEO_MAX_KEYFRAMES` below `8` still caps it). At defaults, a ≥ 15 s clip sends **32 frames**, so `VIDEO_MAX_KEYFRAMES` only binds when you raise the frame rate.
- Unknown duration: 8 frames (spanning the full clip if no frame rate is readable). Shorter clips with fewer decodable frames send fewer.

**Frame sizing and floor:**

- Clips up to 7 s use `VIDEO_FRAME_MAX_PIXELS`, then ramp linearly down to `min(max_pixels, min_pixels)` at 15 s.
- Frames above budget scale down to fit, rounding each side down to a multiple of `32` (frames within budget send at original size).
- No side drops below `sqrt(VIDEO_FRAME_MIN_PIXELS)` rounded down to a multiple of `32` and clamped to `32`–`512` px (default floor: `512` px).

Example sent sizes for a `1920 × 1080` video frame at the default `512` px floor:

| Per-frame pixel budget | Sent dimensions | Actual pixels |
| --- | --- | --- |
| `1,048,576` | `1344 × 768` | `1,032,192` |
| `524,288` | `960 × 512` | `491,520` |
| `262,144` | `896 × 512` | `458,752` |

> [!TIP]
> Notice the bottom row: the `512` px floor keeps a 16:9 frame at `896 × 512` (`458,752` px) even when the target is `262,144` px. To shrink long-clip frames below `512` px on the short side, lower `VIDEO_FRAME_MIN_PIXELS` alongside `VIDEO_FRAME_MAX_PIXELS`.

### Audio

Enabling **Caption audio** in **Auto-caption** extracts the first 15 seconds of a video's primary audio stream as `16 kHz` mono WAV and sends it in the same request alongside its keyframes.

- Requires **FFmpeg** and a server/model supporting OpenAI `input_audio` parts (vision-only models may ignore or reject audio parts).
- Videos without audio still caption normally from their frames (reported in job results).
- Still images, GIFs, animated WebPs, **Verify captions**, and **Edit captions** never send audio.

## Sampling and thinking

Configure separate sampling profiles for **Thinking** and **Thinking off** under **Settings > Vision model > Sampling** (`OPENAI_TOP_K` is shared under **Server**):

| Setting | Thinking var / default | Thinking off var / default | Range | Off at |
| --- | --- | --- | --- | --- |
| Temperature | `OPENAI_THINKING_TEMPERATURE` (`1.0`) | `OPENAI_INSTRUCT_TEMPERATURE` (`0.7`) | `0`–`2` | — |
| Top-p | `OPENAI_THINKING_TOP_P` (`0.95`) | `OPENAI_INSTRUCT_TOP_P` (`0.8`) | `0.01`–`1` | — |
| Min-p | `OPENAI_THINKING_MIN_P` (`0.0`) | `OPENAI_INSTRUCT_MIN_P` (`0.0`) | `0`–`1` | `0` |
| Presence penalty | `OPENAI_THINKING_PRESENCE_PENALTY` (`0.0`) | `OPENAI_INSTRUCT_PRESENCE_PENALTY` (`1.5`) | `-2`–`2` | — |
| Repeat penalty | `OPENAI_THINKING_REPEAT_PENALTY` (`1.0`) | `OPENAI_INSTRUCT_REPEAT_PENALTY` (`1.0`) | `0`–`2` | `1` (omitted) |

**Wire details sent to the server:**

- `min_p` and `top_k` go in `extra_body`.
- Repeat penalty is sent as `repeat_penalty` (`llama.cpp` spelling; omitted at `1.0`). Servers expecting `repetition_penalty` may ignore or reject non-default values.
- **Thinking off** sends `chat_template_kwargs.enable_thinking=false` and appends an empty assistant prefill (`<think>\n\n</think>`) to suppress reasoning blocks.
- **Thinking on / effort levels** send `enable_thinking=true` in `chat_template_kwargs`, plus `reasoning_effort` (`low`, `medium`, `high`, `xhigh`, etc.) at both top level and inside `chat_template_kwargs`. If `content` comes back empty, DataForge can fall back to `reasoning_content`.

### Thinking choices

In **Auto-caption**, **Verify captions**, and **Edit captions**, the **Thinking** selector defaults to **Max** (falling back to the strongest level your model supports). Against `llama.cpp` or Unsloth Studio, DataForge inspects the model's chat template and shows only supported options; other servers offer **Off**, **Low**, **Medium**, and **High**:

| Model family | Supported thinking options |
| --- | --- |
| Qwen4 | Off, Low, High, Extra high |
| Muse Glimmer 1.5 | Low, Medium, High, Extra high |
| Qwen3.8 | Off, Low, Medium, Extra high |
| Inkling 2 | None (brief thinking), Low, Medium, High, Max |
| Qwen3-Omni Instruct | Off |
| Gemma 4 | Off, On |

## Troubleshooting

- **Vision offline, No model loaded, or Vision error.** For **Vision offline**, confirm the server is running and the URL ends with `/v1` (raise `OPENAI_TIMEOUT` only for slow-but-reachable servers). For **No model loaded**, load a model on the server or pick an exact model ID matching `/v1/models`—on router/catalog servers (such as `llama.cpp` router mode or Unsloth Studio) that load models on first request, the status tooltip notes `<model> loads on request`. For **Vision error**, verify the API key matches `--api-key` and check the server log.
- **Model hallucinates or ignores the image.** Verify the server loaded a vision model **and** its matching `--mmproj` projector (`Test connection` does not check image input).
- **Empty, cut-off, or failing responses on long videos.** Inspect the server log and **Activity > Jobs > Show files**. Empty responses usually indicate exhausted VRAM/context or unsupported thinking flags—lower [Media input budgets](#media-input-budgets) first, or raise `OPENAI_MAX_TOKENS` / server context size for truncated captions.
- **`.env` edits have no effect.** Restart DataForge, then check [Settings precedence](../reference/environment.md#how-settings-are-loaded) (a value saved in Settings overrides `.env`).
