# Supported formats & files

[Documentation](../README.md)

Complete capability matrix for every image, animation, video, audio, and model format, plus every sidecar, folder, and app-data file DataForge creates and how each reacts to file operations.

- [Supported formats](#supported-formats)
- [Files DataForge creates](#files-dataforge-creates)
  - [Beside your media](#beside-your-media) · [In the dataset folder](#in-the-dataset-folder) · [In `backend/data/`](#in-backenddata) · [Hidden folders](#hidden-folders)

## Supported formats

Every media format below appears in the gallery and accepts a `.txt` or `.json` caption. AI caption jobs and ComfyUI operate on images and videos; folder jobs skip audio (edit audio captions manually or in the audio/video editors).

| Format | Gallery | Quick editor | Video editor | Strip metadata | Watermark | Embedded ComfyUI workflow |
| --- | --- | --- | --- | --- | --- | --- |
| `.jpg`, `.jpeg`, `.webp` (still) | Image | Image | Still | Yes | Yes | — |
| `.png` | Image | Image | Still | Yes | Yes | Yes |
| `.bmp` | Image | Image | Still | No-op | Yes | — |
| `.avif` | Image | — | — | — | — | — |
| `.heic`, `.tif`, `.tiff` | Cached WebP copy | — | — | — | — | — |
| `.gif` | Animation + frame capture | Convert to MP4 first | Convert to MP4 first | — | Yes (animated) | — |
| Animated `.webp` | Animation + frame capture | Convert to MP4 first | Convert to MP4 first | Yes | Yes (animated) | — |
| `.mp4`, `.mov`, `.m4v` | Playback + frame capture (if browser has codec) | Video | Video | Yes | Yes | Yes |
| `.webm` | Playback + frame capture (if browser has codec) | — | — | — | — | — |
| `.avi`, `.mkv`, `.wmv`, `.flv` | Thumbnail only | — | — | — | — | — |
| `.wav`, `.mp3`, `.flac`, `.aac`, `.m4a`, `.ogg`, `.opus` | Waveform + playback | Audio | Audio | — | — | — |

- **HEIC and TIFF.** Displayed via WebP renditions in DataForge's thumbnail cache without modifying the originals (uncompressed rotated TIFFs display and save upright). AI caption jobs read the original files.
- **Animated WebP.** Detected when opened; quick editors, **Resize**, **Auto-adjust**, and **Fill** skip animated WebPs so they never collapse to frame 1. **Watermark** keeps frame timing, loop count, transparency, and metadata on both GIFs and animated WebPs.
- **Caption jobs on motion media.** GIFs and animated WebPs send frame 1; videos (including thumbnail-only containers like `.mkv` and `.avi`) sample keyframes across the first 15 seconds.
- **Auto-adjust & Resize.** Operate on the same native image and video formats as the Image and Video quick editors (`.jpg`, `.jpeg`, `.png`, still `.webp`, `.bmp`, `.mp4`, `.mov`, `.m4v`).
- **Binary megapixels.** All megapixel displays and budgets use binary megapixels (`1 MP = 1024 × 1024 = 1,048,576` px).
- **Model files (`.safetensors`).** Listed in the **Models** shelf section (header-only inspection up to 100 MB; no captions or batch jobs). See [Model files](../guides/gallery.md#model-files).

## Files DataForge creates

`<stem>` is the filename without its extension (`scene`); `<name>` includes its extension (`scene.jpg`). Companion sidecars are hidden from the gallery grid, listed under **Details > Related files** in the inspector, and handled atomically through DataForge's crash-safe change journal.

### Beside your media

| File | Purpose | Created by | Moves/deletes with media | On ComfyUI accept / overwrite |
| --- | --- | --- | --- | --- |
| `<stem>.txt` | Plain-text caption (takes precedence over `.json`) | Manual edit or caption job | Yes | Kept |
| `<stem>.json` | JSON / Ideogram caption (used when no `.txt` exists) | Manual edit, external tool, or Ideogram caption job | Yes | Kept |
| `<name>.issue.json` | Caption verification / lint findings | Verify captions, Lint captions | Yes | Carried (renamed to new extension) |
| `<name>.duplicate.json` | Perceptual duplicate group | Find duplicates | Yes | Carried (renamed to new extension) |
| `<name>.quality.json` | Training-quality findings | Check quality | Yes | Dropped |
| `<name>.bak` | Untouched original before non-destructive edits | Quick editors, Convert to H.264, Auto-adjust, Resize, Trim to length | Yes | Dropped |
| `<name>.edit.json` | Non-destructive edit parameters | Quick editors, Convert to H.264, Auto-adjust, Resize, Trim to length | Yes | Dropped |
| `<name>.fills` | Lossless pixel payloads for kept generative fills | Image editor > Fill | Yes | Dropped |
| `<stem>-h264.mp4` | Browser-playable H.264 copy of an unplayable video | Video editor > Make an H.264 copy | Separate media file | — |
| `<stem>-edit.video-project.json` | Editable video editor draft | Video editor | Separate project | — |
| `<name>.video-project.json` | Immutable edit snapshot beside a whole-timeline export | Video editor > Export | Yes | Dropped |
| `<project>.studio-project.json` | Studio storyboard project | Studio | Separate project | — |
| `<name>.take.json` | Studio take seed, recipe, and prompt snapshot | Studio > Render (in takes folder) | Yes | Kept |

### In the dataset folder

| Path | Purpose | Created by | Travels with media / cleanup |
| --- | --- | --- | --- |
| `.sysprompt`, `.captionrules` | Folder system prompt (max 512 KB) and YAML caption rules (max 256 KB); inherited by subfolders | **Instructions** tab | Stays with folder; deleted when saved empty |
| `.note` | Folder note displayed above gallery (max 512 KB; not inherited) | Folder menu > **Add note** / **Edit note** | Stays with folder; deleted when saved empty |
| `.backup/<stem>.txt`, `.backup/<stem>.json` | Caption backup snapshots | Backup captions, Edit captions, Find & replace | Moves/deletes with media; kept across Restores |
| `staging/<stem>.<ext>`, `staging/<result>.comfy.json` | Staged ComfyUI candidate and run record | Run ComfyUI workflow (**Edit files**) | Moves/deletes with source; removed on accept/reject |
| `watermarked/<name>` | Watermarked output copies | Watermark | **Does NOT move or delete** with source media |
| `clips/<stem>_001.mp4`, ... | Split video clips | Split into clips | Replaced (to Trash) if same video is split again |
| `<project>/` (or `<project>-takes/`) | Rendered Studio takes and video projects generated from them | Studio | Uses `<project>-takes/` if named `staging`, `watermarked`, or `.backup` |
| `<prefix>_0001.<ext>`, ... | Generated media and showcase outputs/sheets | Run ComfyUI workflow (**Generate new files**), LoRA showcase | Standard media files in folder |

### In `backend/data/`

Default location is `backend/data/` (configurable via [Environment, server & sensors](environment.md#storage-and-history)):

| Path | Purpose | Cleanup |
| --- | --- | --- |
| `app.db` | SQLite database (Settings, job/notification history, stars, favorites, saved workflows/sets/instructions, video editor checkpoints) | Pruned by retention settings |
| `thumbnails/` | Image/video thumbnails, HEIC/TIFF WebP renditions, audio `.flac` preview renders, `.m4a` AAC seek proxies | LRU-evicted above `DATAFORGE_THUMBNAIL_CACHE_MAX_MB` |
| `logs/backend.log`, `logs/crash.log` | Mirrored console logs (2 × 5 MB rotated backups) and native crash tracebacks | Rotated automatically |
| `fill_results/` | Unkept generative fill results | Removed on Discard, or swept after 24 h when another fill starts |
| `watermark.png` | Uploaded logo PNG remembered for **Watermark** (stored beside `app.db`) | Overwritten when a new PNG is chosen |

### Hidden folders

DataForge always hides `.backup/` and common VCS, package, environment, OS trash, and trainer cache directories: `.git`, `node_modules`, `.venv`, `venv`, `__pycache__`, `_latent_cache`, `_t_e_cache`, `$RECYCLE.BIN`, `.Trash`, `.Trashes`, `.Trash-*`, `$WINDOWS.~BT`, `$Windows.~WS`, and `System Volume Information`. Unless **Settings > Appearance > Gallery > Show hidden folders** (`Alt+H`) is enabled, dot-folders, Windows/Finder hidden folders, and folders listed in a Linux `.hidden` file are also hidden.
