# Review workspace

[Documentation](../README.md)

The **Review** tab brings every dataset check into one keyboard-driven workspace: **Caption issues**, **Duplicates**, **Quality**, and staged ComfyUI **Candidates**.

![DataForge Review workspace comparing a staged ComfyUI upscale candidate against the current image using the interactive Slider mode.](../assets/images/review.webp)

- [Layout and scope](#layout-and-scope)
- [Caption issues](#caption-issues)
- [Duplicates](#duplicates)
- [Quality](#quality)
- [Candidates](#candidates)
  - [Bulk candidate actions](#bulk-candidate-actions)

## Layout and scope

All four queues share the same layout: a queue selector and item list on the left, a centered media or comparison stage in the middle (supporting image zoom with `+`/`=`, `-`, `1`, `0`, scroll wheel, and drag pan), a context/controls panel on the right, and a bottom decision bar with shared shortcuts:

| Action | Key |
| --- | --- |
| Primary decision (Resolve / Keep / Accept) | `Ctrl+Enter` |
| Reject ComfyUI candidate | `Ctrl+Backspace` |
| Previous / next queue item | `←` / `→` (`Home` / `End` for first / last) |
| Pick duplicate keeper | `1`–`9` |
| Flip between Now and Result (Candidates) | Hold `Space` |
| Fix in the editor (Quality) | `E` |

Review queues follow the same [scope rules](automation.md#scope) as jobs (selection if active, else filtered view, else whole folder), with one exception: a **Duplicate** group always opens with all of its members so you can compare every copy.

## Caption issues

Populated by **Verify captions** (AI visual verification) and **Lint captions** (local [`.captionrules`](captions.md#caption-rules)). Both write `.issue.json` sidecars without altering your captions, and their findings are stored separately so rerunning one check never wipes findings from the other.

- Flagged phrases are highlighted directly inside the caption editor beside each finding card.
- Edit the caption and press `Ctrl+Enter` (**Resolve**) to save your caption and clear the file's findings.
- You can also resolve issues without leaving the gallery: inside the **Inspector**, press `I` / `Shift+I` to jump between files with findings and press `R` to save and resolve.

> [!IMPORTANT]
> Unlike the gallery **Inspector** (which autosaves as you type), the **Review > Caption issues** editor holds edits in memory until you resolve (`Ctrl+Enter`). If a caption was edited elsewhere after a check ran, Review notes the change—rerun the check to refresh findings.

To clear all findings across a folder without reviewing them one by one, run **Delete all `.issue.json` files** from **Quick actions** (`Ctrl+P`).

## Duplicates

Populated by **Find duplicates**, which groups visually similar images and videos using perceptual hashing (**Exact**, **Near**, or **Loose** sensitivity) into `.duplicate.json` sidecars.

- Each group displays every member side by side with its dimensions, file size, and caption, pre-selecting a suggested keeper (typically the largest file).
- Click a card or press `1`–`9` to choose the keeper, then press `Ctrl+Enter` to keep it and delete the remaining copies—or click **Keep all** to clear the group without deleting any copies.
- Run **Delete all `.duplicate.json` files** in **Quick actions** (`Ctrl+P`) to clear findings without deleting any media.

> [!WARNING]
> Resolving a duplicate group deletes the unkept copies (to the Recycle Bin or Trash where available, or **permanently with no undo** on network shares and USB drives without a Trash).

## Quality

Populated by **Check quality**, which flags images and videos that are poorly suited for your target training resolution (`128`–`4096` px, default `1024` for images / `512` for videos), frame rate (`16`, `24`, `25`, `30` fps), or clip duration (`min`/`max` seconds), as well as non-trainer image formats (outside `.jpg`, `.jpeg`, `.png`, `.webp`) and animated formats that should be converted to MP4. Findings are written to `.quality.json` (video checks require FFmpeg).

For each flagged item, choose one of three actions:

- **Keep file** (`Ctrl+Enter`): clears the quality finding immediately (also available as **Keep** on the finding card in the gallery inspector).
- **Fix in the editor** (`E`): opens the quick editor directly from Review; closing the editor returns to Review, and applying an edit automatically re-checks the file on the spot.
- **Delete** (`Delete` / `Backspace`): deletes the file after confirmation.

Any edit or file modification made outside Review also clears outdated quality findings automatically. Use **Delete all `.quality.json` files** in **Quick actions** to clear findings folder-wide.

## Candidates

Populated by **[Run ComfyUI workflow](../integrations/comfyui.md#edit-media-in-a-folder)** in **Edit files** mode, which stages outputs into `staging/` alongside `.comfy.json` run records without touching your originals.

For images, switch between three comparison views in the right panel (your choice is remembered across files and sessions):

- **Slider** (default): drag the vertical divider—or nudge it 5% with `←`/`→` when focused—to sweep between **Now** and **Result**.
- **Side by side**: inspect both full images next to each other with synchronized zoom and pan.
- **Flip**: view the full-width result and hold `Space` (or press and hold on the picture) to toggle back to **Now** (holding `Space` also works in **Slider** mode).

For videos, playback and scrubbing stay synchronized across **Now** and **Result**. The right panel lists dimensions, megapixels, file size, resolution gain, perceptual difference score, and **Keep original metadata** (on by default—transfers EXIF, XMP, and embedded workflows from image sources to PNG results, and from video sources to MP4/MOV results).

> [!CAUTION]
> **Accepting a candidate (`Ctrl+Enter`) has no undo and keeps no source backup.** It replaces the source file in place (adopting the candidate's format while preserving its stem, caption, and Studio take record, and updating issue/duplicate filenames). If the source already has an unreverted quick edit, accepting discards its `.bak` original, `.edit.json`, and `.fills` after asking—making the candidate the new original.

- **Reject (`Ctrl+Backspace`)** removes the staged candidate and its `.comfy.json` record while leaving the source untouched.
- **Videos.** Review warns if duration changed or audio was dropped. The perceptual difference score compares only the first frame, so watch video playback before accepting.
- **Orphans.** If a source file was moved or deleted outside DataForge, its staged candidate is marked as an orphan and can only be rejected.

### Bulk candidate actions

Open **Quick actions** (`Ctrl+P`) to settle staged candidates in bulk:

- **Accept all staged candidates** (or **Accept selected candidates** when files are selected)
- **Delete all staged candidates** (or **Delete selected candidates** when files are selected)

> [!CAUTION]
> Bulk acceptance skips individual comparisons, discards any unreverted source edits and `.bak` originals without per-file prompts, and cannot be undone. Filters alone do not restrict bulk commands—only an active file selection limits them.

For pairing rules, filename collision handling, and ComfyUI workflow setup, see [ComfyUI](../integrations/comfyui.md#review-candidates-and-pairing-rules).
