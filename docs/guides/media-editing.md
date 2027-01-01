# Editing media

[Documentation](../README.md)

Crop, color-grade, apply looks, mask regions, run AI generative fill, trim videos, and clean audio directly inside DataForge—non-destructively for individual files, or across an entire folder with batch media jobs.

![DataForge image quick editor showing live RGB histogram, Auto color adjustment, right-hand tool rail, and active change chips in the footer.](../assets/images/quick-editor.webp)

- [Non-destructive editing model](#non-destructive-editing-model)
- [Quick editor workspace](#quick-editor-workspace)
- [Image and video tools](#image-and-video-tools)
  - [Crop and size](#crop-and-size) · [Color and Auto](#color-and-auto) · [Effects and Masks](#effects-and-masks) · [Video Trim, Speed, and Audio](#video-trim-speed-and-audio)
- [Generative fill](#generative-fill)
- [Audio editor](#audio-editor)
- [Frame capture and animation conversion](#frame-capture-and-animation-conversion)
- [Batch media jobs](#batch-media-jobs)
  - [Auto-adjust a batch](#auto-adjust-a-batch) · [Resize](#resize) · [Split videos into clips](#split-videos-into-clips) · [Trim videos to a length](#trim-videos-to-a-length) · [Watermark](#watermark)

For multi-track video editing with timelines, dissolves, titles, keyframes, and audio ducking, see the [Video editor](../video-editor/index.md).

## Non-destructive editing model

Press `E` (or click **Edit** in the inspector or card hover bar) to open a file's quick editor, adjust settings, and click **Apply** (`Ctrl+Enter`).

- **Originals are always kept.** On the first edit, DataForge preserves the untouched original beside the file as `<name>.bak` and records settings in `<name>.edit.json` (plus `<name>.fills` when generative fills are applied). Every subsequent edit re-renders cleanly from `<name>.bak`, avoiding generational quality loss.
- **Metadata is preserved.** Image edits keep EXIF, XMP, comments, and PNG text chunks (including embedded ComfyUI workflows), dropping only EXIF Orientation because saved pixels are written upright. If you previously ran **Strip metadata**, later edits keep the file stripped.
- **External replacements.** If you replace an edited file outside DataForge, the next edit or revert treats the new file as the original and sends the outdated `.bak` and `.edit.json` to the Recycle Bin or Trash.

> [!WARNING]
> Clicking **Revert** restores `<name>.bak` and permanently discards **all** applied edit settings (`.edit.json`) and kept generative fills (`.fills`) for that file.

## Quick editor workspace

The image, video, and audio quick editors share one layout:

| Area | What it provides |
| --- | --- |
| **Centered stage** | Live preview of the image, video, or audio waveform with playback controls, **Undo** (`Ctrl+Z`), **Redo** (`Ctrl+Shift+Z` / `Ctrl+Y`), and **Hold for original** |
| **Right vertical tool rail** | Switch tools via click or number keys (`1`–`5` images, `1`–`6` audio, `1`–`7` video) |
| **Settings panel** | Dedicated controls for the active tool beside the rail |
| **Footer bar** | Filename, exact before/after output summary (dimensions, megapixels, duration), removable **change chips** (click a chip to jump to its tool, or `×` to clear it), and **Apply** (`Ctrl+Enter`) |

Supported formats per quick editor (see the full [format matrix](../reference/formats-and-files.md#supported-formats)):

| Media | Editable formats | Tools |
| --- | --- | --- |
| **Images** | `.jpg`, `.jpeg`, `.png`, `.webp` (still), `.bmp` | Crop and size, Color, Effects, Masks, Fill |
| **Videos** | `.mp4`, `.mov`, `.m4v` playable in the browser | Trim, Crop and size, Color, Effects, Masks, Speed, Audio |
| **Audio** | `.wav`, `.mp3`, `.flac`, `.aac`, `.m4a`, `.ogg`, `.opus` | Trim, Fades, Volume, Speed, EQ, Clean |

> [!TIP]
> All values beside sliders can be typed directly or [dragged sideways](gallery.md#quick-actions-and-scrubbable-numbers) (`Shift` for 10× faster, `Alt` for 10× finer, `Escape` to cancel). In **Color**, double-click a slider's **label** to reset it to zero.

## Image and video tools

### Crop and size

Combines framing, rotation/flips, and saved output resolution in one tool:

- **Aspect & framing.** Starts locked to **Original** so dragging maintains the source shape until you pick a preset or **Free**. You can also enter exact source-pixel **W** and **H** (with aspect locked, the paired side updates automatically). When rotated 90° or 270°, named aspect ratios and horizontal/vertical flips operate along the visible upright axes.
- **Saved size.** Choose **Keep**, **Scale**, **Long side** (includes common `512`–`1536` trainer bucket presets, disabling presets that would not shrink the frame), or **MP** (megapixels aligned to a pixel grid), or enter exact **Output** pixels directly. Video outputs always land on even pixel dimensions.

### Color and Auto

- **Live Levels / Curves graph.** Switch between combined **Light** and individual **R**, **G**, **B** channels over the live histogram. Live GPU color preview requires WebGL 2; saving works even without it.
- **Auto** (wand button). Analyzes the original inside the current crop (and trimmed range for video, ignoring masks) in a background worker process. Balances exposure, contrast, saturation, and white balance toward a natural look—anchoring exposure and natural skin tones on detected faces while preserving intentional warm or neon light. Adjust strength with the **Auto amount** slider.
- **15 manual sliders.** Grouped under **Light** (Exposure, Brilliance, Highlights, Shadows, Contrast, Brightness, Black point, White point), **Color** (Saturation, Vibrance, Warmth, Tint, Hue), and **Detail** (Definition, Noise reduction).

### Effects and Masks

- **Effects.** Displays live graded thumbnail previews of every built-in look applied to your own picture, with a **Strength** slider blending the look with your color adjustments.
- **Masks.** Drag directly on the stage to draw a region (or click **Add region**), resize with 8 handles, nudge with arrow keys (`Shift` for larger steps), remove with `Delete` or `Backspace`, and choose **Blur**, **Pixelate**, or **Black** per region.

### Video Trim, Speed, and Audio

- **Trim.** Drag handles across the stacked video filmstrip and audio waveform timeline (showing fade ramps and muted state when the clip has sound), click **Start here** / **End here**, nudge one frame with `←`/`→` (one second with `Shift`), jump with `Home`/`End`, or pick trainer frame-count presets (**Keep this many frames**, such as `49f`, `81f`, `121f`). Also includes **Save frame as JPG** (`C`).
- **Speed.** Adjust playback speed (`0.25×`–`4×`), optionally set **Frame rate** (`Keep`, `16`, `24`, `25`, or `30` fps), and shift audio **Pitch** (`-12` to `+12` semitones, preserving duration) when the clip has an audio track.
- **Audio.** Shape a video's sound with live Web Audio and server-proxy preview (matching the audio quick editor): toggle **Mute** to save the clip without an audio stream, adjust **Volume** (`0%`–`200%`) and **Level** (**As is**, **Limit peaks** at `-1 dB`, or **Normalize** to `-14 LUFS`), add **Fade in** / **Fade out** with **Equal power** or **Linear** curves, dial the 5-band **Equalizer** (**Low cut**, **High cut**, **Bass**, **Mid**, **Treble**) with a live response curve, and apply **Noise reduction**. Silent videos disable the **Audio** tab and preview mute. Holding **Hold for original** compares both the untouched picture and untouched sound.

## Generative fill

The image editor's **Fill** tool removes or replaces painted regions using **Qwen-Image 2.1** running on your local ComfyUI server. If any node or model file is missing, the Fill panel tells you exactly what is needed—see [Generative fill setup](../integrations/comfyui-presets.md#generative-fill-setup).

1. **Paint** over the target object (`B` paint, `E` erase, `[` / `]` or `Alt`+wheel to size the brush, middle-drag to pan, `Clear` to reset strokes). Cover the full object, including its edge and cast shadow (at least 4 painted pixels).
2. **Instruction.** Leave blank to remove the painted region and seamlessly continue the background, or type what should replace it (up to 1,000 characters).
3. **Generate.** Pick **Fast** (Turbo LoRA, 8 steps) or **Quality** (base model; steps and CFG configurable in Settings), then click **Generate** (`Enter` from the instruction field). The panel displays live step progress (`Step X of Y`), a progress bar, and an estimated time remaining; click **Cancel** to interrupt only this generation.
4. **Compare and decide.** Hold **Before** (or press and hold on the picture) to compare against the prior state, click **Regenerate** to try a new seed without losing the current candidate, or click **Keep fill** / **Discard**.

- **Stacking.** Kept fills become part of the non-destructive edit chain—up to **16 fills** per image—and Crop, Color, Effects, and Masks operate on top of them. **Undo last fill** removes the newest fill; earlier fills cannot be removed out of order.
- **Quality & blending.** Each fill runs on a ~1 MP context crop (at least 384 px wide, up to 2× upscale on a 32 px grid) taken from the original image before other edits, then blends back through a feathered mask so untouched pixels stay bit-exact. Transparent images preserve generated alpha; opaque images stay opaque.
- **Concurrency & cleanup.** Up to 4 fill operations can run concurrently across different images (1 per image), sharing ComfyUI's execution queue behind queued workflow jobs. Unkept results are cleaned up after 24 hours when a subsequent fill starts (or immediately on Discard).

> [!NOTE]
> Navigating away with an unkept fill asks for confirmation first. Restarting DataForge interrupts any fill in progress.

## Audio editor

The audio quick editor plays directly from the original file while you adjust six tools:

| Tool | Controls & behavior |
| --- | --- |
| **Trim** | Drag handles on the waveform, snap to playhead, or use length presets |
| **Fades** | Fade-in and fade-out duration; **Equal power** maintains even perceived loudness, **Linear** dips slightly in the middle |
| **Volume** | Gain from `25%` to `200%`; **Limit peaks** caps true peaks at `-1 dB`, **Normalize** targets `-14 LUFS` then limits peaks |
| **Speed** | Type or scrub any rate from `0.25×` to `4×` (changes duration, preserves pitch); also holds **Pitch** (`-12` to `+12` semitones, preserves duration) |
| **EQ** | **Low cut** (`20`–`500 Hz`), **High cut** (`2,000`–`20,000 Hz`), and **Bass** (`120 Hz`), **Mid** (`1 kHz`), **Treble** (`6 kHz`) bands (`±12 dB`) |
| **Clean** | Noise reduction samples the quietest half-second and attenuates noise by up to `30 dB` |

- **Server preview.** Noise reduction and pitch shifting render on the server first (cached under the thumbnail cache limit) and the final save reuses that exact render. Normalize preview plays at the measured gain without applying the true-peak limiter.
- **Single re-encode.** Lossy formats always re-encode once from `<name>.bak`. Format metadata preservation:

| Format | Preserved on save |
| --- | --- |
| **WAV** | Sample format |
| **FLAC** | Bit depth, tags, and cover art |
| **MP3**, **M4A** | Bitrate (or ALAC), tags, and cover art |
| **AAC**, **OGG**, **Opus** | Codec, bitrate, and tags (embedded cover art is dropped) |

## Frame capture and animation conversion

- **Save frame as JPG (`C`).** Available on videos, GIFs, and animated WebPs in the viewer/inspector and video quick editor; writes the exact frame beside the source named with its timestamp or frame index.
- **Convert to MP4.** Converts GIFs and animated WebPs into 24 fps `.mp4` files (asking before overwriting an existing `.mp4` of the same stem). Animated WebPs are detected when opened; the quick editors, **Resize**, **Auto-adjust**, and **Fill** skip animated WebPs rather than flattening them to frame 1.

## Batch media jobs

Launch all batch media tools from **Run job** (see [Scope](automation.md#scope) and [Heavy-job concurrency](automation.md#heavy-job-concurrency)):

### Auto-adjust a batch

Applies the **Auto** color wand across every eligible image and video in scope, preserving originals (`.bak`) and all existing crops, masks, trims, and manual color values (replacing any earlier Auto pass rather than stacking). Cancelling keeps already-finished files. Two per-run reset options start off every run:

- **Replace earlier adjustments:** resets all manual Color sliders before applying Auto.
- **Reset all color adjustments to zero:** clears both manual and Auto color without running Auto (other edits stay).

### Resize

Fits eligible images and videos to a target binary megapixel budget (`> 0` to `64.0` MP, default `2.0`, where `1 MP = 1024 × 1024 = 1,048,576` px) aligned to a pixel multiple (`1`–`256`, default `32`), keeping originals:

- **Mode:** **Only larger** (default—shrinks larger files), **Only smaller** (enlarges smaller files), or **Both**. Files skipped by the mode are still snapped to the pixel multiple.
- **Video frame rate:** optionally converts videos to a target frame rate.
- **Edited files:** always resized from `<name>.bak` (the **What will happen** preview counts from the original too).

> [!NOTE]
> **Reset size to the original** (starts off each run) clears stored fit and scale sizing, but leaves any stored video **Frame rate** intact.

### Split videos into clips

Cuts videos in scope—including `.mkv`, `.avi`, `.wmv`, and `.flv`—into frame-accurate `.mp4` clips inside a `clips/` subfolder (`<stem>_001.mp4`, `<stem>_002.mp4`, or `<stem>_<ext>_001.mp4` when two videos share a stem). Sources and their captions stay untouched; output clips start uncaptioned. Cuts are measured strictly on video frames so trailing audio never creates stray clips.

| Option | Range / choices | Behavior |
| --- | --- | --- |
| **Cut** | **At scene changes** / **Evenly** | Detect visual cuts or split at fixed intervals (`0.5`–`600 s`, default `5 s`) |
| **Scene sensitivity** | **Low** / **Medium** / **High** | **Low**: only hard cuts; **Medium**: cuts and large changes; **High**: also catches quick camera moves (flashes and smooth dissolves are avoided) |
| **Longest clip** | `0.5`–`600 s` (default `5 s`) | Scene mode only: subdivides longer scenes into equal parts at or under this length |
| **Shortest clip** | `0`–`600 s` (default `1 s`) | Discards shorter fragments (`0` keeps all) |
| **Frame rate** | Keep / `16` / `24` / `25` / `30` fps | Converts clip frame rate or preserves the source rate |

> [!WARNING]
> Running **Split into clips** again on the same video replaces its earlier clips in `clips/` **along with any captions and related sidecars on those clips** (sent to Trash where supported). If a run yields no piece meeting **Shortest clip**, earlier clips are kept and a warning is reported. Cannot be run inside a `clips/` folder.

### Trim videos to a length

Shortens `.mp4`, `.mov`, and `.m4v` files in scope whose **played duration** exceeds **Longest length** (`0.5`–`3,600 s`, default `5 s`), keeping the **Start**, **Middle**, or **End**.

- Measured on played length (a `2×`-sped clip retains twice as much source footage) and narrows inside any existing trim.
- Stored as a standard non-destructive edit on `<name>.bak`, editable or revertible in the quick editor.
- Enable **Clear the trim** (starts off each run) to restore full lengths while preserving all other edits.

### Watermark

Writes watermarked copies into a `watermarked/` subfolder (sources and captions stay untouched; captions are not copied). Supports still images, videos, GIFs, and animated WebPs (preserving frame timing, loop count, transparency, and optionally stripping metadata):

- Place text (up to 120 characters, single line), a PNG logo (up to 20 MB / 40 MP, remembered in `backend/data/watermark.png` across runs), or both, in any of 9 positions or **Tiled** across the frame, with independent size (**Small**, **Medium**, **Large**) and opacity (`25%`, `50%`, `75%`, `100%`) plus a real-scale preview.

> [!IMPORTANT]
> Running **Watermark** overwrites existing copies in `watermarked/`. Cannot be run inside a `watermarked/` folder.
