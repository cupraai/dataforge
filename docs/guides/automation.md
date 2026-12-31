# Jobs & workflows

[Documentation](../README.md)

Run bulk operations across folders with live dry-run previews, monitor queues and external training runs in **Activity**, and chain repeatable multi-step pipelines with saved **Workflows**.

- [The Job sheet](#the-job-sheet)
  - [Scope](#scope)
- [Queues, concurrency, and Activity](#queues-concurrency-and-activity)
  - [Heavy-job concurrency](#heavy-job-concurrency) · [After a run](#after-a-run)
- [Workflows](#workflows)
- [Job reference](#job-reference)
  - [Captions](#captions) · [Check](#check) · [Media](#media) · [Files](#files) · [Integrations](#integrations)

## The Job sheet

![DataForge Job sheet showing searchable job groups on the left, Resize scope and options in the center, and a live What will happen preview on the right.](../assets/images/job-sheet.webp)

Click **Run job** in the top bar (or pick any job in **Quick actions**, `Ctrl+P`) to open the **Job sheet**. It opens on the job you ran last and uses a three-column layout:

1. **Left column:** Searchable list of all 19 jobs grouped under **Captions**, **Check**, **Media**, **Files**, and **Integrations**.
2. **Center column:** Scope selector and job options (most choices are remembered per folder; see [Job dialog options](../reference/settings.md#job-dialog-options)).
3. **Right column (**What will happen**):** Server-computed live preview showing exact affected counts, skips, diffs, or before/after sizes and filenames before you click **Run** (`Ctrl+Enter`). After a few runs, it also displays a rough time estimate (for **Run ComfyUI workflow**, scoped to the selected preset), including jobs queued ahead of it.

### Scope

The Job sheet defaults to the narrowest available scope and lets you switch freely:

| Scope | Files included |
| --- | --- |
| **Selected** | Currently selected files that are visible under the active search and filters |
| **In view** | Every file currently shown by the active search and filters |
| **Whole folder** | Every eligible file in the open folder |

An empty scope cannot launch a job.

> [!NOTE]
> **Two exceptions ignore file scope:** **Run ComfyUI workflow** in **Generate new files** mode and **LoRA showcase** write new outputs into the open folder (even an empty folder) using inputs and optional start files chosen inside the sheet.

## Queues, concurrency, and Activity

Jobs execute in the background—**one active job per folder**, while jobs in different folders run side by side. Open **Activity** from the top bar (or click the live progress strip in the status bar) to inspect **Jobs**, **Video exports**, external **Training** runs, and **Notifications**. ComfyUI jobs (**Run ComfyUI workflow** and **LoRA showcase**) stream live combined sampling step counts (`Step X of Y`, including multi-pass workflows) and remaining-time estimates inside the active progress bar from the first item. The Activity badge counts unread job and export outcomes (never your own manual edits, moves, or deletes).

- **Folder queue.** Starting a job while another runs in the same folder queues it behind the active job. Each queued job re-validates when its turn arrives (so if an earlier step empties the folder or removes files, it catches that cleanly) and reads folder instructions (`.sysprompt`, `.captionrules`) at start time.
- **Crash recovery.** Restarting DataForge drops pending queues and settles any interrupted file change cleanly on startup or next folder open—finishing in-flight edits with originals intact, and rolling back an interrupted **Rename** to original filenames.

> [!WARNING]
> Cancelling a **queued** job removes only that job. However, if the **running** job fails, is cancelled, finishes with failed files, or is interrupted by a restart, **every job queued behind it in that folder is automatically cancelled** and marked **Not run** (one notification explains why). Cancelling a running job always preserves files already written.

### Heavy-job concurrency

Seven CPU-intensive jobs share a global concurrency pool across all folders (`max(2, CPU threads ÷ 8)` simultaneous runs, FIFO):

- **Auto-adjust**, **Resize**, **Trim to length**, **Split into clips**, **Watermark**, **Check quality**, and **Find duplicates**

Additional heavy jobs wait as **Queued** and start in order. Lightweight jobs (linting, renaming, stripping metadata) never wait behind CPU-heavy jobs. Vision LLM jobs (**Auto-caption**, **Edit captions**, and **Verify captions**) share a single vision queue across folders so each job can saturate the vision server's parallel slots without oversubscribing it; ComfyUI jobs, Studio renders, and Generative fill share a separate ComfyUI execution queue.

### After a run

- Finished jobs remain in **Activity > Jobs** (filterable by status, job type, and **This folder**) for your configured retention window (30 days by default; see [Server, storage, and logging](../reference/environment.md#server-storage-and-logging)).
- Expand **Show files** on any job card to inspect per-file results and errors.
- **Retry N failed** reopens the Job sheet targeted solely at the failed files with the original settings; **Run again** reopens the sheet with those settings on the current scope.
- Completion notifications offer direct follow-ups: **Undo** (first whenever supported), **Review N issues / duplicates / quality / candidates**, **Retry N failed**, **Open in Studio**, or **Show job**.

## Workflows

A **Workflow** saves a reusable chain of jobs with dedicated per-step settings (for example: **Resize** → **Auto-caption** → **Lint captions**). Workflows are shared across all folders.

- **Create and edit.** Choose **Manage workflows** or **New workflow** from the **Run job** split menu (or **Quick actions**). The three-column editor lists saved workflows on the left, the step pipeline in the middle, and the selected step's settings inline on the right. Drag steps or press `Alt+↑` / `Alt+↓` to reorder them.
- **Error policy per step.** Click the connector between two steps (or set **If files fail** on a step card) to switch between stopping on file errors (default) and **Continue**, which runs the next step even if individual files failed. Hard job failures or cancellations still halt the pipeline.
- **Run and resume.** Launch from the **Run job** menu or **Quick actions**; the confirmation dialog previews how many files each step will receive. Scope locks at launch (selection if active, else files in view). If a step halts the pipeline, click **Resume from step N** on that step's card in **Activity** to re-queue from there on the original files.
- **Isolated settings.** Running a workflow never overwrites per-folder remembered Job sheet choices, and one-run toggles (such as **Overwrite existing captions** or **Reset size**) are saved inside the step.

**Workflow limits:**

- Up to **12 steps** per workflow and **50 saved workflows**.
- **LoRA showcase** and **Run ComfyUI workflow (Generate new files)** cannot be workflow steps (step scope is fixed before new files exist). **Run ComfyUI workflow** in **Edit files** mode is supported (without reference slots).
- **Rename** can only appear as the **final step**, because subsequent steps would reference the old filenames.

## Job reference

All 19 menu jobs are listed below in the exact groups shown in the **Job sheet**.

### Captions

Caption-writing jobs execute **once per caption file**—if `scene.jpg` and `scene.png` share `scene.txt`, the caption is processed once and both media files are listed in the result.

| Job | Writes | Undo | Summary |
| --- | --- | --- | --- |
| **Set captions** | `.txt` or `.json` | Yes | Sets one caption across scope; overwriting existing captions requires ticking permission each run. An empty caption with overwrite clears captions |
| **Auto-caption** | `.txt` or `.json` | Yes | Generates missing captions and expands drafts up to the [draft threshold](../integrations/vision-models.md#vision-model-settings) using your vision model and `.sysprompt` |
| **Find & replace** | `.txt` or `.json` | Yes | Plain text or regex replace, or prepend/append prefix/suffix; backs up to `.backup/` first by default |
| **Edit captions** | `.txt` or `.json` | Yes | Vision/LLM rewrite to your instruction (optional **Send media**, **System prompt**, and **Dry run**); backs up first by default |

- **Prose vs. Ideogram 4 format (**Set captions** and **Auto-caption**).** **Ideogram 4** writes structured JSON to a new `<stem>.json` file (or into an existing `.txt` caption in place); malformed captions starting with `{` are never overwritten (**Invalid JSON**).
  - In **Set captions**, entered text updates `high_level_description` while preserving existing JSON fields (adding an empty `compositional_deconstruction` if absent).
  - In **Auto-caption**, Ideogram 4 fills only missing fields for **photographs only** (skipping videos and turning **Caption audio** off). Existing complete JSON captions are skipped regardless of description length; incomplete captions use the draft threshold to decide whether to keep or expand `high_level_description`.
  - All other caption jobs preserve Ideogram JSON structure: **Edit captions** rewrites only text fields in place (rejecting structural changes), **Find & replace** edits inside text values (prefix/suffix apply to `high_level_description`), **Verify captions** checks labeled text fields against the media, and **Lint captions** applies trigger/word-count rules to `high_level_description` and flags terms across all text fields.
- **Auto-caption audio.** Enabling **Caption audio** sends the first 15 seconds of a video's primary audio track alongside keyframes to a compatible model; see [Audio input](../integrations/vision-models.md#audio).
- **Find & replace details.** Supports `$1`–`$99` and `$$` (as well as `\1`) in regex replacements, matches `^`/`$` per line, enforces a 1-second timeout per caption (10-second preview budget), and skips prepend/append on captions that already start/end with that text.
- **Edit captions guardrails, Dry run, and Saved instructions.**
  - **Dry run** previews up to 3 readable captions (in `mtime` order, oldest first) with highlighted diffs without writing to disk.
  - **Saved** beside the instruction stores up to 100 reusable instructions (max 80-char name, 8,000-char text) in `backend/data/`, shared across folders (picking one appends after a blank line if the box isn't empty; **Verify captions** and **ComfyUI Prompt** maintain separate lists).
  - Guardrails reject obviously broken model replies (empty, under 25% of original length *and* under 40 chars, or over 4× original length—ceiling raised to at least 1,500 chars with **Send media** on), flagging the file as a warning without modifying its caption.

### Check

| Job | Writes | Undo | Summary |
| --- | --- | --- | --- |
| **Lint captions** | `.issue.json` | — | Checks [`.captionrules`](captions.md#caption-rules) locally with no AI model (up to 5 findings per file) |
| **Verify captions** | `.issue.json` | — | Vision model checks each caption against its media (up to 3 findings per file); captions are never modified |
| **Find duplicates** | `.duplicate.json` | — | Perceptual-hash duplicate grouping (**Exact**, **Near**, **Loose**); review in [Review > Duplicates](review.md#duplicates) |
| **Check quality** | `.quality.json` | — | Flags resolution, frame rate, clip duration, and non-trainer format issues; review in [Review > Quality](review.md#quality) |

### Media

All five media jobs share the [heavy-job concurrency pool](#heavy-job-concurrency) and are detailed in [Batch media jobs](media-editing.md#batch-media-jobs):

| Job | Writes | Originals kept | Summary |
| --- | --- | --- | --- |
| **Auto-adjust** | In place | Yes (`.bak`) | Runs the Auto color wand across images and videos |
| **Resize** | In place | Yes (`.bak`) | Fits images and videos to a megapixel target and grid, plus optional video FPS |
| **Trim to length** | In place | Yes (`.bak`) | Trims `.mp4`/`.mov`/`.m4v` clips to a maximum played duration |
| **Split into clips** | `clips/` | Sources untouched | Splits videos by scene detection or fixed intervals into `.mp4` clips |
| **Watermark** | `watermarked/` | Sources untouched | Adds text and/or PNG watermarks (9 positions or tiled) |

### Files

| Job | Writes | Undo | Summary |
| --- | --- | --- | --- |
| **Rename** | New filenames | **None** | Sequentially renames media (in `mtime` order, zero-padded to ≥ 3 digits, moving all related sidecars; skips audio and models) |
| **Strip metadata** | In place | **None** | Removes EXIF, XMP, text/ComfyUI workflows, video tags, and chapters while preserving color profiles, DPI, and EXIF Orientation on rotated JPEGs/WebPs (remuxes video without re-encoding) |
| **Backup captions** | `.backup/` | — | Copies `.txt` and `.json` captions into `.backup/`, preserving existing backups unless **Overwrite existing backups** is checked |
| **Restore captions** | `.txt` or `.json` | Yes | Restores captions from `.backup/` in bulk, selectively, or one by one from a full-width diff view |

> [!CAUTION]
> **Rename** and **Strip metadata** cannot be undone. **Strip metadata** permanently removes embedded ComfyUI workflows from PNG, MP4, MOV, and M4V files.

### Integrations

| Job | Writes | Undo | Summary |
| --- | --- | --- | --- |
| **Run ComfyUI workflow** (**Edit files**) | `staging/` | Reject candidate; **Accept has no undo** | Stages outputs for comparison in [Review > Candidates](review.md#candidates) |
| **Run ComfyUI workflow** (**Generate new files**) | New files in folder | — | Generates 1–100 new files without replacing existing ones; see [ComfyUI](../integrations/comfyui.md#generate-media) |
| **LoRA showcase** | New files (+ sheet) in folder | — | Renders prompts across 1–8 LoRAs and optional comparison sheet; see [LoRA showcases](../integrations/comfyui.md#lora-showcases) |
