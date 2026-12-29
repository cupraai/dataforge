# Video editor: Settings, export & reference

[Documentation](../README.md) · [Video editor](index.md)

Detailed reference for project settings, exact timecodes, supported sources, copy/paste settings, versioning, unsettled files, MP4 export, limits, and keyboard shortcuts.

- [Project settings](#project-settings)
- [Supported sources](#supported-sources)
- [Exact timecode input](#exact-timecode-input)
- [Copy, paste, and Paste settings](#copy-paste-and-paste-settings)
- [Save, drafts, conflicts, and versions](#save-drafts-conflicts-and-versions)
  - [Missing or changed files](#missing-or-changed-files)
- [Export video](#export-video)
- [Limits](#limits)
- [Keyboard shortcuts](#keyboard-shortcuts)

## Project settings

Click the frame size readout in the bottom-right corner or choose **Project settings...** in the project menu:

| Setting | Choices & bounds |
| --- | --- |
| **Like a video in the project** | Copies exact frame size and frame rate from any video source in the project |
| **Shape** | `16:9`, `4:3`, `3:2`, `5:4`, `1:1`, `1.85:1 Flat`, `1.90:1 DCI`, `2:1`, or `2.39:1 Scope` (preserves current short side) |
| **Size** | Short-side preset: `480p`, `720p`, `1080p`, `1440p`, or `2160p` (preserves current shape) |
| **Width** / **Height** | `16`–`7680` px with a **Swap width and height** button between them (odd values round down to even pixels for encoding) |
| **Frame rate** / **Frames per second** | `23.976`, `24`, `25`, `29.97`, `30`, `48`, `50`, `59.94`, `60`, or `120` fps, or any custom rate `> 0` to `120` fps (NTSC fractional rates stored exactly) |
| **Background** | Color shown in timeline gaps, letterboxed margins, and aspect-ratio export padding (black by default) |

Export offers independent size and shape overrides without altering project settings.

## Supported sources

Keep source files in the project's folder:

| Media | Supported filename suffixes |
| --- | --- |
| Video | `.mp4`, `.mov`, `.m4v` |
| Still image | `.jpg`, `.jpeg`, `.png`, `.webp` (still), `.bmp` |
| Audio | `.wav`, `.mp3`, `.flac`, `.aac`, `.m4a`, `.ogg`, `.opus` |

GIF, animated WebP, and other gallery containers (`.mkv`, `.avi`, `.webm`, `.wmv`, `.flv`) are not direct editor sources (convert GIFs and animated WebPs to MP4 in the gallery first). If a `.mp4`/`.mov`/`.m4v` uses a codec your browser cannot preview, use **Make an H.264 copy** under **Files** to generate `<stem>-h264.mp4` beside the original.

## Exact timecode input

The **Clip** tab's **Start**, **From**, and **Length** fields—and the playhead readout—all snap to the project's frame grid and accept:

| Syntax | Example | Meaning |
| --- | --- | --- |
| Timecode | `01:24:12`, `05:18` | `HH:MM:SS:FF` or `MM:SS:FF` / `SS:FF` (`FF` is frames, not decimal seconds) |
| Frame count | `36f` | Exact number of frames |
| Seconds | `1.5s` | Duration in seconds (decimal comma accepted) |
| Relative nudge | `+12`, `-3` | Shift forward or back by N frames |

**Start**, **From**, and **Length** can also be [dragged sideways](../guides/gallery.md#quick-actions-and-scrubbable-numbers) frame by frame.

## Copy, paste, and Paste settings

- **Copy / Cut / Paste (`Ctrl+C` / `Ctrl+X` / `Ctrl+V`).** Copies clips along with linked audio and dissolves, pasting at the playhead—even across projects opened in the same session (pasting into a project in another folder checks that referenced files exist there).
- **Paste settings (`Ctrl+Shift+V`).** Applies chosen attributes from the first copied clip onto all selected clips: **Color**, **Look**, **Place, fit and keyframes**, **Crop**, **Fades**, **Volume and its keyframes**, **Equalizer and noise**, and **Title style** (preserves the target title's own text).

## Save, drafts, conflicts, and versions

Projects autosave after the first edit; an untouched new project is not written to disk.

| File | Purpose | Location |
| --- | --- | --- |
| `<stem>-edit.video-project.json` | Editable project draft | Project folder |
| `<export-name>.mp4.video-project.json` | Immutable snapshot of the edit that created a whole-timeline export | Beside the exported MP4 |

- **Naming.** Drafts derive their stem from the initial video or project name (numbered if taken). Exports default to the project name: starting from `scene.mp4` creates `scene-edit.video-project.json` ("scene edit"), exports `scene edit.mp4`, and writes `scene edit.mp4.video-project.json`.
- **Keep drafts with sources.** Drafts reference filenames in the same folder—move the draft together with its source media.
- **Duplicate and Delete.** **Duplicate project** creates a copy and switches to it. **Delete project...** removes only the draft file; source media and exported videos stay untouched. Both **Versions...** and **Delete project...** stay disabled until the project has been saved once.
- **Versions...** Open from the project menu to save named snapshots or restore any version as one undoable edit. DataForge also records automatic checkpoints (**Saved by itself**) every 10 minutes, keeping the newest 30 in the app's database.

> [!CAUTION]
> Clicking the delete icon on a **named version** in **Versions...** removes it **immediately with no confirmation dialog and no undo**. Automatic **Saved by itself** checkpoints cannot be deleted individually.

If saving fails (**Not saved**), click **Try again**; if another browser tab modified the file (**Changed in another window**), click **Save as a new draft**.

> [!WARNING]
> Leaving the video editor while changes are unsaved or conflicted opens a prompt offering **Retry save** / **Save as new**, **Cancel**, or **Exit**—choosing **Exit** permanently discards every change since the last successful save.

### Missing or changed files

Whenever a source file on the timeline disappears or changes size or modification time, the top bar shows an amber **`N files to settle`** button that opens the **Files** dialog. DataForge never silently swaps sources, and **Export** waits until every entry is resolved via **Replace with...** (pick a same-type file from the folder) or **Use it as it is now** (accept an intentional edit).

## Export video

Click **Export** in the top right (and press `Ctrl+Enter` inside the dialog to start). The dialog shows a live frame preview at the playhead (noting `"The whole picture, with bars"` when exporting to a different aspect ratio) and a **Find** shortcut if unsettled files are blocking export.

Exports always write a new `.mp4` in the project folder and add a numeric suffix if the filename or any sidecar is taken—never overwriting existing files.

| Setting | Choices |
| --- | --- |
| **File name** | Output stem before `.mp4` (defaults to project name; partial exports append `-range`) |
| **Part** | **Everything**, **Marked range**, or **Selected clips** |
| **Size** | **Like the project**, or `480p`–`2160p` short side keeping project shape (capped at `7680` px) |
| **Shape** | **Wide**, **Tall**, or **Square** (fitted without stretching, padded with Background color) |
| **Quality** | **Standard**, **High**, or **Small file**, each with an estimated file size |
| **Sound** | **Limit peaks**, **Normalize**, or **As mixed** (see below) |
| **Take over the caption** | Copies the caption from the video the project started from (off by default; whole-timeline exports only) |

| Sound option | Audio processing |
| --- | --- |
| **Limit peaks** (default) | Limits true peaks to `-1 dB` so summed tracks never clip |
| **Normalize** | Applies uniform gain to reach `-14 LUFS`, then limits true peaks at `-1 dB` |
| **As mixed** | Raw mix with no limiting; loud multi-track mixes can clip |

> [!IMPORTANT]
> **Selected clips** exports the continuous span from the earliest selected clip start to the latest selected clip end—including any unselected clips overlapping that interval. Use **Marked range** for exact time boundaries. Partial exports (`Marked range` and `Selected clips`) do not copy captions or write a `.video-project.json` snapshot.

Progress and **Stop** appear in the bottom status bar (and in **Activity > Jobs > Video exports**). Exports continue in the background if you return to the gallery; stopped or failed exports leave no partial files behind. Finished export notifications report measured integrated loudness and true peak, warn if audio clipped, and link directly to the exported MP4.

## Limits

| Item | Limit |
| --- | --- |
| Tracks per project | 16 |
| Keyframes per property | 200 |
| Project / export resolution | `16`–`7680` px |
| Frame rate | `> 0` to `120` fps |
| Replace > Fill the clip exactly speed | `0.25×`–`4×` |
| Overlapping audio crossfade clips per track | 2 |
| Speech ducking ramp | `0.3 s` |
| Automatic version checkpoints | Newest 30 (every 10 min) |

## Keyboard shortcuts

On macOS, use `⌘` for `Ctrl`. Gallery shortcuts are suspended while the video editor is open, and dialogs/menus suspend editor shortcuts. Focused handles on the picture or selected clips accept arrow keys (`Shift` for 5× move, 10× scale, 15° rotate); `Ctrl+Z` / `Ctrl+Shift+Z` / `Ctrl+Y` also work while a slider is focused.

### Playback and navigation

| Shortcut | Action |
| --- | --- |
| `Space` | Play or pause |
| `J` / `K` / `L` | Shuttle backward / stop / forward (press repeatedly for faster speeds) |
| `←` / `→` | Step one frame back / forward |
| `↑` / `↓` | Jump to previous / next cut |
| `Home` / `End` | Go to project start / end |
| `I` / `O` | Mark in / out at playhead |
| `M` | Add marker at playhead |
| `Shift+↑` / `Shift+↓` | Jump to previous / next marker |
| `F` | Toggle fullscreen monitor |
| `Escape` | Unwind one layer at a time: fullscreen → crop mode → Export's frame → Source tab → active tool → selection & range |

### Tools, selection, and view

| Shortcut | Action |
| --- | --- |
| `V` / `B` / `R` | Select / Blade / Range tool |
| `T` / `N` | Edges: Ripple / Roll (press again for Trim) |
| `S` | Toggle snapping |
| `1`–`4` | Switch inspector tabs of the selected clip |
| `+` or `=` / `-` | Zoom timeline in / out (`Ctrl`+wheel zooms around pointer) |
| `Shift+Z` | Fit entire project in timeline |
| `Ctrl+A` | Select every clip |
| `A` / `Shift+A` | Select clips at or after playhead (all tracks / selected clips' tracks) |
| `Enter` / `Shift+Enter` | On a timeline clip: select / toggle selection. On a focused title handle: `Enter` edits text. In Media: `Shift+Enter` adds to timeline |
| `?` | Show shortcut sheet |

### Editing, clipboard, and export

| Shortcut | Action |
| --- | --- |
| `Ctrl+B` | Split at playhead |
| `Delete` or `Backspace` | Delete selected clips, dissolve, or gap |
| `Shift+Delete` or `Shift+Backspace` | Remove range, selected clips, or gap and close gap |
| `Ctrl+D` | Duplicate selected clips |
| `,` / `.` | Nudge selected clips one frame earlier / later |
| `Q` / `W` | Trim clip start / end to playhead |
| `Shift+Q` / `Shift+W` | Ripple trim start / end to playhead |
| `Ctrl+C` / `Ctrl+X` / `Ctrl+V` | Copy / cut / paste clips at playhead |
| `Ctrl+Shift+V` | Paste settings onto selected clips |
| `Ctrl+Z` | Undo |
| `Ctrl+Shift+Z` or `Ctrl+Y` | Redo |
| `Ctrl+Enter` | Start export (inside the Export dialog) |
