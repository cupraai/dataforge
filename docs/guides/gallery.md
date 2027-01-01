# Gallery & organization

[Documentation](../README.md)

Every dataset in DataForge is a plain folder on disk: `scene.jpg` is captioned by `scene.txt` beside it (or `scene.json` when there is no `.txt`). DataForge watches the open folder live, so edits made in external tools show up immediately without re-importing.

![DataForge gallery showing sample media, projects on the shelf, and one image open in the docked inspector with a caption issue.](../assets/images/gallery.webp)

- [Workspace layout](#workspace-layout)
  - [Quick actions and scrubbable numbers](#quick-actions-and-scrubbable-numbers)
- [Find, filter, and sort files](#find-filter-and-sort-files)
- [Statistics](#statistics)
- [Select, copy, move, rename, and delete](#select-copy-move-rename-and-delete)
- [Starred files](#starred-files)
- [Video playback](#video-playback)
- [Model files](#model-files)

For caption editing and folder instructions, see [Captions & instructions](captions.md). For dedicated workspaces, see the [Review workspace](review.md), [Video editor](../video-editor/index.md), and [Studio](../studio/index.md).

## Workspace layout

- **Top bar.** Displays folder breadcrumbs (with a drive/volume switcher and a folder menu to copy the path, open in your OS file manager, add/remove favorites, browse sibling or child folders, import files, add or edit the folder note, or rename/delete an empty folder), workspace tabs (**Files**, **Review**, **Statistics**, **Instructions**), **Quick actions** (`Ctrl+P`), **Activity** (Jobs, Training, Notifications), and the **Run job** split button.
- **Sidebar** (`Ctrl+B`). Lists **Starred**, **Video editor**, **Studio**, **Favorites** (drag to reorder), **Recent** folders with caption-coverage rings and file counts, **New folder**, and **Settings** (`Ctrl+,`). Below 1200 px wide it starts collapsed and slides over the workspace. Middle-click any folder in the sidebar, breadcrumbs, or gallery shelf to open it in a new browser tab.
- **Gallery shelf.** Subfolders, [Studio](../studio/index.md) projects, [video editor](../video-editor/index.md) drafts, and `.safetensors` [model files](#model-files) sit in a collapsible shelf above the media grid—or expand into a picture-first overview when a folder holds only subfolders.
- **Inspector and Focus view.** Clicking a card docks the **Inspector** on the right (drag its left edge to resize). Press `F` to expand into full-bleed **Focus** view with a filmstrip and image zoom (`+`/`=`, `-`, `1`, `0`, scroll wheel, drag pan). Videos with sound display an interactive playhead-synced audio waveform strip beneath the player in both views (click, drag, or use arrow keys to scrub), and videos report their **Frame rate** and audio stream summary (codec, channels, sample rate, bitrate, or **None**) inside **Details**. Inside **Details**, still images offer **Open in image preview**, videos offer **Open in video editor**, and **Related files** lists every sidecar beside the file and its role. Collapsible sections (**Details**, **Training metadata**, **ComfyUI workflow**, and **Related files**) remember their open state.
- **Status bar.** Runs along the bottom with file and caption counts, a live progress strip for running jobs, video exports, and external training runs (showing live `Step X / Y` counts for single-item ComfyUI jobs; click to open **Activity**), live-synced connection indicators for your Vision server (**Vision offline**, **No model loaded**, **Vision error**, or the active served model) and ComfyUI, and hardware load (click for the live CPU, RAM, and GPU popover).

### Quick actions and scrubbable numbers

> [!TIP]
> Press `Ctrl+P` to open **Quick actions** from anywhere. It matches word starts—typing `acap` finds **Auto-caption**—and lists recently used actions first. You can jump to any Settings page, toggle filters (`Filter: With issues`) or views (`View: List`), paste any folder path to navigate straight there, or press `Enter` on the bottom row to hand your text to gallery search.

- **Sidecar sweeps in Quick actions.** Clean up findings or stray files across the open folder with **Delete all `.issue.json` files**, **Delete all `.duplicate.json` files**, **Delete all `.quality.json` files**, or **Delete empty caption files**.
- **Scrubbable number fields.** Across the quick editors, video editor, Studio, and ComfyUI inputs, drag any numeric value sideways to adjust it quickly (right increases, left decreases). Hold `Shift` for 10× speed or `Alt` for 10× precision, and press `Escape` mid-drag to revert; one drag records as one undo step. Click a number to type instead (`↑`/`↓` step, `Shift+↑`/`Shift+↓` step 10×, and decimal commas are accepted). Seeds and fields in **Settings** are typed only.

## Find, filter, and sort files

| Control | What it does |
| --- | --- |
| **Search** (`Ctrl+F` or `/`) | Always-open search matching both captions and file names, with a regex toggle (`*`) |
| **Filter** | Three-column panel for media type, caption state, and file state (issues, stars, edits, watermarks, duplicates, quality findings, or candidates; file filters can be inverted) plus inline **Range** histograms |
| **Sort** | Sort by name, date modified, date created, date starred, file size, caption length, megapixels, or duration |
| **Picture size** | Continuous slider sizing gallery cards and thumbnails (double-click the slider to reset) |
| **Display** | Switch between **Cards** (`Ctrl+1`), **Pictures only** (`Ctrl+2`), and **List** (`Ctrl+3`). The eye button beside them cycles badges: labels on the picture, symbols beside the name, or hidden |

- **Regex search.** Regular expressions that take longer than 1 second are stopped and reported as **Pattern too slow**.
- **Range histograms.** Inside **Filter**, inline histograms plot megapixels, video duration, and caption length across files kept by the other filters. Drag the handles to narrow the gallery—ranges include the minimum, exclude the maximum, and omit files without that metric (such as stills for duration).
- **Strip minimap.** Directly above the media grid, a thin overview strip renders one tick per visible file in gallery order: height reflects caption length, color indicates state, and clicking or dragging jumps straight to that spot.
- **Per-folder memory.** Each folder remembers its own display mode, sort order, filters, and ranges (a brand-new folder defaults to **Modified newest**). The search query stays active when you switch folders.

Configure card caption lines, megapixels/aspect-ratio labels, hover actions, list caption previews, hidden folders, folder mosaic order, and the subtle background snowfall under [Settings > Appearance > Gallery](../reference/settings.md#appearance).

## Statistics

![DataForge Statistics tab showing caption coverage, Every file strip, caption length and duration histograms, Picture sizes map, and frequent words.](../assets/images/statistics.webp)

The **Statistics** tab summarizes the entire open folder regardless of active search or filters:

- **Caption coverage hero.** Breaks down **Full captions** vs **Short drafts** (using your [draft threshold](../integrations/vision-models.md#vision-model-settings), excluding audio), with direct buttons to filter **Without a caption** or **With findings**, plus a clickable **Every file** strip.
- **Distributions and charts.** Caption length and video duration histograms, a resolution size map (each dot represents an exact `width × height`), aspect ratio and format breakdowns, a **Created** timeline (switchable across Day, Month, and Year), and the most frequent caption words.

> [!TIP]
> Click any bar, frequent word, resolution dot, aspect ratio, or format segment in **Statistics** to jump back to **Files** filtered to that exact slice (replacing any current search and filters).

## Select, copy, move, rename, and delete

- **Selection.** Use `Ctrl+click` to toggle files and enter selection mode, `Shift+click` for ranges, `Ctrl+A` to select every visible file, or `X` inside the inspector. A selected file hidden by a filter stays selected, but actions and jobs never touch hidden files until they are visible again.
- **Copy and move.** Both share one two-pane folder browser with **Favorites**, **Recent**, and **Locations** (home and drives) alongside clickable breadcrumbs, arrow-key navigation, live file counts, and **New folder**. Click into any destination folder and confirm; overwrites always ask first, and if an overwrite fails mid-write, DataForge restores the previous destination file.
- **Import.** Drag media, `.txt`/`.json` captions, or `.sysprompt` files onto the gallery, or choose **Import files** from the folder menu. Imports copy only the dropped files (model files, `.captionrules`, and `.note` are not imported by drag-and-drop).
- **Rename.** Click a file's name in the inspector or press `F2` to rename one file (its extension stays fixed). Empty folders can be renamed from the folder menu, empty-folder screen, or Quick actions. For sequential bulk renaming, see [Rename](automation.md#files) in **Run job**.
- **Undo in the gallery.** Press `Ctrl+Z` to undo the newest delete or move from this session, even after its toast disappears; each undoable action also retains an **Undo** button in **Activity > Notifications** until run.
- **Busy files.** A file currently being modified by an edit render or ComfyUI acceptance is locked until finished; bulk jobs report busy files and continue.

> [!IMPORTANT]
> **Related files travel together.** Copying, moving, renaming, and deleting a media file automatically brings along its caption, review findings, edit original and settings (`.bak`, `.edit.json`, `.fills`), video project export snapshot, caption backup, Studio take record (`.take.json`), and staged ComfyUI candidate. Only `watermarked/` copies, folder instructions (`.sysprompt`, `.captionrules`), and folder notes (`.note`) stay put. See [Files DataForge creates](../reference/formats-and-files.md#files-dataforge-creates) for the full table.

Deleting sends files to the OS Recycle Bin or Trash with **Undo** wherever the drive supports one. If a related file cannot be removed, DataForge names it and offers **Retry**.

> [!WARNING]
> On drives without a Recycle Bin or Trash—such as network shares or USB drives on Windows—deletion is **permanent and cannot be undone**, and the confirmation dialog warns you before proceeding. Bulk **Rename** in **Run job** also has **no undo**.

## Starred files

Star files to build a cross-folder shortlist: click **Star** on a card's hover actions bar, click the star in the inspector, or press `S` while inspecting a file.

- **In any folder.** Filter by **Starred** (or invert to **Not starred**) and sort by **Date starred** (unstarred files sort at the end). Selecting multiple files offers **Star** (or **Unstar** when all selected files are starred) with **Undo**.
- **Starred gallery.** Open **Starred** in the sidebar to view starred items from every folder, newest star first. Per-file actions work normally, **Show in folder** opens the item in its parent folder, and clicking **Review** or **Compare** on a finding jumps directly to that parent folder's **Review** tab focused on the file. Folder-wide tools (jobs, workflows, instructions, import) are omitted here.
- **Persistence.** Stars live in DataForge's SQLite database rather than beside your files. Moving, renaming, or undoing a delete preserves a file's star; copying creates an unstarred copy, and overwriting a file clears its star. Starred items on an unplugged drive or unreadable folder are temporarily skipped and counted until the folder returns.

## Video playback

If your browser lacks a codec for a video container (for example, MPEG-4 Part 2 inside an `.mp4`), DataForge displays a notice over the player with **Convert to H.264**. Converting re-encodes the clip in place non-destructively—the original stays in `<name>.bak` so **Revert** can restore it at any time. Single-file video editing and frame capture wait until the browser can play the clip.

## Model files

`.safetensors` files—such as trained LoRAs, checkpoints, VAEs, or text encoders—appear in a dedicated **Models** group on the gallery shelf. The group follows gallery search (by filename) and sort order, while media filters apply to media files only.

DataForge reads only the file's SafeTensors header (never loading weights into RAM or VRAM) to identify:

- **Kind:** Checkpoint, diffusion model, LoRA, LoKr, LoHa, ControlNet, embedding, text encoder, vision encoder, VAE, upscaler, or **Weights** when unrecognized.
- **Details:** Architecture, adapter rank, LoKr factor, alpha, training step and epoch, parameter count, precision (including `FP8 scaled`, `INT8 ConvRot`, `NVFP4`, `MXFP8`, and mixed/AWQ builds), and every header metadata key.

Open a model in the inspector to click-to-copy its **Trigger words**, copy **Training metadata** as JSON, or launch a **[Showcase...](../integrations/comfyui.md#lora-showcases)** directly for LoRA/LoKr/LoHa adapters. Models take no captions or dataset jobs, and can be copied, moved, renamed, and deleted normally.
