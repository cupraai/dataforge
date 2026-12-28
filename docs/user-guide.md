# User guide

[Documentation](README.md)

A dataset is a folder: `scene.jpg` is captioned by `scene.txt` beside it, or by `scene.json` when there is no `.txt`. DataForge reads and writes those files directly, and the gallery updates when files change outside the app.

- [Browse and organize](#browse-and-organize)
  - [Layout](#layout) · [Find files](#find-files) · [Select, copy, move, rename, delete](#select-copy-move-rename-delete) · [Starred files](#starred-files) · [Video playback](#video-playback)
- [Captions](#captions)
  - [Edit a caption](#edit-a-caption) · [Folder instructions](#folder-instructions) · [Caption issues](#caption-issues) · [Caption rules](#caption-rules) · [Duplicates](#duplicates) · [Caption backups](#caption-backups)
- [Edit media](#edit-media)
  - [Color](#color-in-the-editor) · [Effects](#effects-in-the-editor) · [Generative fill](#generative-fill) · [Edit audio](#edit-audio) · [Auto-adjust a batch](#auto-adjust-a-batch) · [Split videos into clips](#split-videos-into-clips) · [Trim videos to a length](#trim-videos-to-a-length)
- [Jobs](#jobs)
  - [Scope](#scope) · [Running and history](#running-and-history) · [Workflows](#workflows) · [Job reference](#job-reference)
- [Supported formats](#supported-formats)
  - [Model files](#model-files)
- [Files DataForge creates](#files-dataforge-creates)
- [Keyboard shortcuts](#keyboard-shortcuts)

For **Settings** (`Ctrl+,`), see [Configuration](configuration.md). For multi-track editing, see the [Video editor guide](video-editor.md); for stories of many prompts, see [Studio](studio.md).

## Browse and organize

### Layout

- **Top bar.** Shows folder breadcrumbs (with a drive/volume switcher and a folder menu to copy the path, open in your file manager, import files, edit the folder note, or rename/delete an empty folder), folder tabs (**Files**, **Review**, **Statistics**, **Instructions**), **Quick actions** (`Ctrl+P`), **Activity** (Jobs, Training, Notifications), and the **Run job** split button (opens the Job sheet, or its menu runs and edits Workflows).
- **Sidebar** (`Ctrl+B`). Holds **Starred**, **Video editor**, **Studio**, **Favorites** (drag to reorder), **Recent** folders with caption-coverage rings, **New folder**, and **Settings**. Below 1200 px wide it starts collapsed and opens over the workspace. Middle-click any folder in the sidebar, breadcrumbs, or gallery shelf to open it in a new browser tab.
- **Status bar.** Runs along the bottom with file and caption counts, a live progress strip for active jobs (click to open **Activity**), Vision model and ComfyUI connection status, and live CPU, RAM, and GPU readings.
- **Gallery shelf and inspector.** Subfolders, Studio projects, video editor drafts, and `.safetensors` models sit in a collapsible shelf above the media grid (or fill a folder overview when a folder holds only subfolders). Clicking a file docks the **Inspector** beside the gallery (drag its left edge to resize, or press `F` for full-bleed **Focus** view with a filmstrip).
- **Numbers** in the editors, Studio, and job dialogs can be dragged sideways: right is more, left is less. Hold `Shift` to go ten times faster or `Alt` ten times slower, and press `Escape` to take the drag back. Click a number to type instead; `↑` and `↓` then step it. An empty field starts from the value it shows. Seeds and the fields in **Settings** are only typed.
- **Quick actions** (`Ctrl+P`) finds jobs, workflows, review queues, folders, filters (**Filter: With issues**), views and sorts (**View: List**), and every Settings page. The starts of words match too: `acap` finds **Auto-caption**. The last row hands what you typed to the gallery search. Paste a folder path to go there. Press `?` for the [shortcut list](#keyboard-shortcuts).

### Find files

| Control | What it does |
| --- | --- |
| **Search** (`Ctrl+F` or `/`) | Always-open search matching captions and file names (with a regex toggle) |
| **Filter** | 3-column panel for media type, caption state, and file state (issues, stars, edits, watermarks, duplicates, quality findings, or ComfyUI results; file filters can be inverted) plus inline **Range** histograms |
| **Sort** | By name, date modified, date created, date starred, file size, caption length, megapixels, or duration |
| **Picture size** | Continuous slider sizing gallery cards and thumbnails |
| **Display** | Switch between **Cards**, **Pictures only**, and **List**. The eye beside them sets the badges: labels on the picture, symbols by the name, or hidden |

- **Regex search.** A pattern that takes more than a second is stopped and reported as **Pattern too slow**.
- **Ranges.** Inside the **Filter** panel, each range histogram charts megapixels, video duration, or caption length across the files the other filters keep. Drag its handles to narrow the gallery; a range includes its minimum but not its maximum and leaves out files without that value, such as stills for duration. Clicking a bar in **Statistics** sets the same filter.
- **Strip minimap.** Above the media grid, a thin strip shows every visible file in gallery order: tick height reflects caption length, color marks state, and clicking or dragging jumps straight to that spot.
- **Remembered per folder.** Each folder remembers its own view, sort, and filters, ranges included. A folder you have not sorted yet starts newest first. The search stays as it is when you open another folder.

**Cards** mark missing, empty, and unreadable captions, and show badges for stars, findings, ComfyUI candidates, edits, and watermarks. **Settings > Appearance > Gallery** chooses what cards show and which card actions appear on hover.

**Statistics.** The **Statistics** tab covers the whole folder, ignoring filters: caption coverage and strip, caption length and duration histograms, resolution size map, aspect ratio and format charts, creation timeline, and frequent caption words. Click any bar, word, size, aspect ratio, or format to filter **Files** by it, in place of the filters and search in use; a dot in the size map keeps the files of exactly that width and height.

**Review.** The **Review** tab brings **Caption issues**, **Duplicates**, **Quality**, and **Candidates** into one workspace with a queue sidebar, centered comparison or media stage, and bottom decision bar, scoped like [jobs](#scope). A duplicate group always opens with all its members.

### Select, copy, move, rename, delete

- **Selection.** A selected file hidden by a filter stays selected, but no action touches it until it is visible again. Jobs default to the selection when one is active.
- **Copy and move** share one dialog, with **New folder here** for a destination that does not exist yet. They ask before overwriting. If an overwrite fails, DataForge tries to restore the previous destination file.
- **Rename** (in **Run job**) gives files sequential numbered names and has **no undo**. To rename one file, click its name in the inspector or press `F2`; the extension stays. Rename an empty folder from the folder menu, empty view, or Quick actions.
- **Import.** Drag media, `.txt` or `.json` captions, and `.sysprompt` files into the app, or choose **Import files** from the folder menu. An import takes only the files you drop.

**Related files move too.** Copy, move, rename, and delete take a file's [related files](#files-dataforge-creates) along: caption, findings, edit original and settings (including fills), video project export snapshot, caption backup, and staged ComfyUI result. Folder instructions and folder notes stay with the folder.

**Deleting** moves files to the Recycle Bin or Trash, and the notice offers **Undo**. On a drive that has none, such as a network share or a USB stick on Windows, deleting is permanent, and the question before it says so. If a related file cannot be removed, the notice names it and offers **Retry**.

**Ctrl+Z** in the gallery undoes the newest delete or move of the session, newest first, after its notice has gone. Each one's **Undo** also stays on its row in the notification history until it has run. Error notices stay until you dismiss them.

**Busy files.** A file that another operation is changing, such as an edit render or a ComfyUI acceptance, is refused until that operation finishes. Bulk jobs report such files as busy and continue.

### Starred files

Star a file with **Star** on its card's actions bar, the star in the inspector, or `S` while viewing it; its card then wears a **Starred** badge. **Star** is a card action like the others, on by default: untick it under **Settings > Appearance > Gallery** to leave it off the bar. **Starred** in the sidebar gathers starred files from every folder.

- **Filter and sort.** The **Starred** file filter (inverted: **Not starred**) and the **Date starred** sort work in every folder. Unstarred files sort after the starred ones.
- **Starred gallery.** It lists the newest star first until you pick another sort. Per-file actions work as in a folder, **Show in folder** in the inspector opens the file in its own folder, and clicking **Review** or **Compare** on a finding opens the file's parent folder directly on the **Review** tab focused on that file. Folder tools, such as jobs, workflows, folder instructions, and import, are not offered there. Starred files in a folder that cannot be read, such as one on an unplugged drive, are left out and counted until the folder is back.
- **Selection.** **Star** in selection mode stars the selected files, or reads **Unstar** when they all are. Starring or unstarring a selection, and unstarring in the Starred gallery, offers **Undo**.
- **Stars follow the file.** A move or rename keeps the star; a copy starts unstarred, and a file replaced by an overwrite loses its star. Undoing a delete restores the star. Stars live in DataForge's database, not beside the file.

### Video playback

A video the browser cannot play, such as an MPEG-4 Part 2 `.mp4`, says so over the player. **Convert to H.264** re-encodes it in place like any edit: the original is kept, and **Revert original** restores it. Editing and frame capture wait until the video plays.

## Captions

### Edit a caption

Click a file to edit its caption in the inspector; the review-pass keys (next uncaptioned, next issue, save and next) are listed under [Keyboard shortcuts](#inspector-and-review). The media view and issue resolver show the modified date, dimensions, megapixels, aspect ratio, and any embedded ComfyUI workflow.

**Autosave.** Captions save as you type, with surrounding whitespace trimmed. Changing files, closing, and navigating wait for the save.

| Situation | What you can do |
| --- | --- |
| The save failed | Retry, discard the draft and continue, or keep editing |
| The caption changed on disk since you opened it (**Changed elsewhere**) | Compare the word diff of yours against the file, then **Reload** the file's text or **Overwrite** it with yours |
| The caption could not be opened, for example while another program has it locked | The editor stays read-only; **Retry** once it is free |
| The caption is not UTF-8 text | The editor stays read-only; **Replace caption** writes new text over it |
| The folder has a [backup](#caption-backups) of this caption | **Compare** or **Restore** it |

**Completion.** Type two characters or press `Ctrl+Space` for word completions from the folder's captions. The token count marked `~` is an estimate from text length, not a model tokenizer.

**JSON captions.** Structured captions, such as Ideogram 4 or MOSS-Image JSON prompts, open in a JSON editor. A caption is JSON when it is a `<stem>.json` file, or when its text starts with `{`. It is an **Ideogram caption** when it is a JSON object with a `high_level_description`, even while other required fields are missing; a note names those.

- **Which file.** When `scene.txt` and `scene.json` both exist, the `.txt` is the caption. A new caption is a `.txt`, except one a job writes in an [Ideogram format](#job-reference), which is a `.json`; caption jobs write into whichever file is the caption.
- **Edit beside the text.** In an Ideogram caption, a small picture beside each `bbox` opens the box on the image, a swatch beside each palette color opens a picker with the colors of the picture itself, and `type` and `medium` open a list of Ideogram's values. Dragging a number of a `bbox` sideways changes it. Folded parts say what they hold.
- **Invalid JSON** still autosaves; a note says where it breaks.
- **Cards and list rows** show only the `high_level_description` (or an edit instruction's `high_level_instruction`).
- **Bounding boxes.** An image whose Ideogram caption has `bbox` elements shows each box over the picture, numbered in the order of `elements`. In **Focus** view (`F`), click a numbered tag to select its element, drag the box to move it, drag any of its eight handles to resize it, or use arrow keys (`Shift` for larger steps) to nudge it — the JSON caption updates live. **Settings > Appearance > Editor > Show bounding boxes** turns them off for every image.
- **Ideogram checks.** A note names what Ideogram would read differently: a missing `compositional_deconstruction` (without it Ideogram reads the JSON as plain text), an empty description, top-level keys out of order, `photo` beside `art_style`, a palette over 16 colors (5 for an element) or with values that are not `#RRGGBB`, an element without a valid `type`, `desc`, `text` or `bbox`, or a prompt over Ideogram's 10,000 characters as compact JSON, past which the last elements are lost.
- **Key completion.** Type a quote where a key goes, or press `Ctrl+Space`, for the keys that belong there; after `"type":` or `"medium":` it offers Ideogram's values.
- **Edit instructions.** An Ideogram 4.6 [edit instruction](https://github.com/ideogram-oss/ideogram4.6/blob/main/docs/prompting.md) (`instruction_caption`) is checked and completed the same way, against its own format.

### Folder instructions

Open the **Instructions** tab in the top bar (or click **Edit prompt** / **Edit rules** inside the Job sheet). It holds two tabs, alongside a side rail showing which jobs read the file, its folder inheritance chain, and live rule match counts against the folder's captions:

| Tab | File | Used by | Holds |
| --- | --- | --- | --- |
| **System prompt** | `.sysprompt` | **Auto-caption**; **Verify captions** and **Edit captions** when asked | Instructions for the model: voice, required details, or format |
| **Caption rules** | `.captionrules` | **Lint captions** | [Caption rules](#caption-rules) |

- **Auto-caption needs a system prompt** in this folder or a parent.
- **Verify captions and Edit captions** add it **Before** or **After** your instruction with the **System prompt** menu beside **Saved**. A folder without a valid system prompt adds nothing, and the button shows a warning.
- **A system prompt is Markdown** that must start with a `#` heading, such as `# Caption instructions`. A prompt without one is marked invalid, and Auto-caption cannot use it until it is fixed. The buttons above the text format the selection, or the word or line at the cursor, and take a format off again; **Link** also removes a link.
- **Running jobs lock the file they read.** While Auto-caption, or Verify captions or Edit captions with the system prompt on, runs on a folder, its system prompt cannot be edited. Caption rules are locked only by Lint captions.

**Inheritance.** Each file also applies to subfolders that have none of their own.

- The nearest file wins whole. The two files are never merged, and each inherits on its own.
- An empty file made outside the app still blocks inheritance.
- Invalid inherited rules are reported, not skipped.
- Inherited content is read-only until you choose **Customize for this folder**, which copies it into a local draft. **Use inherited instructions** removes the local file when you save, and so does saving a tab empty.
- Tabs do not autosave.

### Caption issues

1. Run **Verify captions** for a model check against the media, or **Lint captions** for a local rule check.
2. Open the **Review** tab (**Caption issues**) to step through findings, correct each caption, and mark it resolved (`Ctrl+Enter`). Or work through them in the inspector: `I` jumps to the next file with findings, which show in a card above the caption label with the flagged phrases marked in the caption. **Resolve** (`R`) saves the caption and clears them; **Review** opens the **Review** tab on that file.

- Both checks write `.issue.json` findings and leave captions unchanged.
- Model and rule findings are kept apart, and rerunning one check replaces only its own.
- Findings stay when a caption is edited outside the resolver; the resolver notes the change, and rerunning the check brings them up to date.
- **Delete all .issue.json files** in Quick actions clears findings.

### Caption rules

Linting needs no model. Edit the rules in [folder instructions](#folder-instructions), run **Lint captions**, then filter by **With issues** or open the resolver. [`sample_media/`](../sample_media/) has an example.

```yaml
trigger: sample_style
words:
  min: 8
  max: 120
repeated_phrases: 4
flag:
  - match: [float*, hover*, suspended]
    note: check the subject is really off the ground
  - match: in the background
```

Every setting is optional, but at least one rule must be active. Unknown keys are rejected, including inside `words` and `flag` entries.

| Setting | Value | Effect |
| --- | --- | --- |
| `trigger` | Text | Flags captions that do not start with this term |
| `words.min` / `words.max` | Integers ≥ 1 | Flags captions with fewer or more whitespace-separated words |
| `repeated_phrases` | Integer ≥ 2 | Flags captions that repeat a phrase of at least this many words |
| `flag[].match` | A term or a list of terms | Flags captions that contain any term as a whole word or phrase |
| `flag[].note` | Text, optional | Shown with that rule's findings |

- **Trigger** matching is case-sensitive, at a word boundary.
- **Word limits** are inclusive. Set at least one of `min` and `max`; `min` must not exceed `max`.
- **Repeated phrases** and **flag** terms ignore case; repeated phrases also ignore punctuation.
- **Terms** are literal text, not regular expressions. A trailing `*` matches word endings: `float*` catches `floating`. A term needs text besides the `*`.
- **Phrases** match across line breaks. Repeats are counted without overlap, and contractions count as words.
- **Missing caption files** are skipped; an empty caption is checked.
- **Each file** keeps at most five rule findings; the fifth summarizes any further hits.

### Duplicates

**Find duplicates** groups visually similar files by perceptual hash, with exact, near, or loose matching. The resolver suggests a keeper, usually the largest file; keep one and delete the rest, or dismiss the group to keep all. Each copy shows its caption, and its number key picks it as the keeper. **Delete all .duplicate.json files** clears findings without deleting media.

### Caption backups

**Undo a job.** **Auto-caption**, **Set captions**, **Edit captions**, **Find & replace**, and **Restore captions** can be undone once with **Undo** on the job's notification or on its card in the **Activity** panel.

- Each caption is recorded before it is rewritten, so a job that failed, was cancelled, or was cut off by a crash or restart can be undone up to where it stopped.
- Undo restores the exact previous captions and leaves alone any caption edited since the job.
- A caption that could not be restored, for example because another program held it, keeps its undo, so **Retry** can try again.
- Undo lasts until the job is deleted from the history.

**Back up before a bulk rewrite.** Undo covers one job's writes. To get back to a state from before several jobs or hand edits, use a backup:

- **Backup captions** copies caption files (`.txt` and `.json`) into `.backup/`, overwriting older copies.
- **Edit captions** and **Find & replace** start with **Back up captions first** on, so the backup holds each caption from just before the latest edit.
- **Restore captions** reviews every caption that differs from its backup, word by word. Filters narrow the review, but the restore still covers everything under **All**. It skips files whose media is gone and keeps the backups.

Neither backup nor restore changes issue findings.

## Edit media

Open a file's editor (`E`), switch tools down the left vertical rail (`1`–`7`), make changes, then **Apply** (`Ctrl+Enter`). A control bar under the stage holds playback or frame controls, **Undo** / **Redo**, and **Hold for original**.

- **The original is kept.** The first edit keeps the original beside the file as `<name>.bak`, with the edit settings in `<name>.edit.json`. Every later edit renders from that original again.
- **Revert** restores the original and removes both files.
- **Replaced outside DataForge?** The next edit or revert treats the replacement as the new original and discards the old original and settings (to the Recycle Bin or Trash).
- **Metadata stays.** An image edit keeps the file's EXIF, XMP, comment, and PNG text, including a ComfyUI workflow. Only Orientation is dropped, since the saved image is upright. After **Strip metadata**, later edits keep the file stripped.

| Media | Formats | Tools |
| --- | --- | --- |
| Images | JPG/JPEG, PNG, WebP, BMP | Crop & size, Color, Effects, Masks, [Fill](#generative-fill) |
| Videos | MP4, MOV, M4V the browser can play | Trim, Crop & size, Color, Effects, Masks, Speed, Volume |
| Audio | WAV, MP3, FLAC, AAC, M4A, OGG, Opus | Trim, Fades, Volume, Speed, EQ, Clean; see [Edit audio](#edit-audio) |

- **Crop & size** holds the frame, orientation, and saved size together. The aspect starts at **Original**, so the frame keeps the file's shape until you pick another; **Free** unlocks it. **Crop** also takes exact **W** and **H** in source pixels, and under a locked aspect the other side follows. **Saved size** switches between **Keep**, **Scale**, **Long side**, and **MP** (megapixels on a pixel grid), or enter exact **Output** pixels.
- **The footer** shows the file name, what **Apply** writes (dimensions with megapixels and, for videos and audio, duration — crossed-out original before the changed value), and removable change chips for every active edit. Click a chip to jump to its tool, or click its `×` to clear that change.
- **Masks.** Drag directly on the picture or video to draw a new region (or click **Add region**), resize with eight handles, and set Blur, Pixelate, or Black per region.
- **Undo before Apply.** `Ctrl+Z` / `Ctrl+Shift+Z` step through the changes since the editor opened or last applied; one drag is one step.
- **Save frame as JPG** writes a frame of a video, GIF, or animated WebP beside the source, named with its timestamp or frame number.
- **Convert to MP4** turns a GIF or animated WebP into an MP4 at 24 fps and asks before overwriting an MP4 of the same name.

### Color in the editor

Color has a live **Levels / Curves** graph (toggle RGB, Red, Green, or Blue channels), the **Auto** wand, and 15 grouped sliders under **Light** (Exposure, Brilliance, Highlights, Shadows, Contrast, Brightness, Black Point, White Point), **Color** (Saturation, Vibrance, Warmth, Tint, Hue), and **Detail** (Definition, Noise Reduction). Double-click a slider to reset it.

**Auto** (the wand) analyzes the original inside the crop, ignoring masks; for videos, it samples the trimmed range. It corrects exposure, contrast, color intensity, and casts toward a natural look. A detected face sets the exposure and keeps skin natural, while vivid colors and strong warm or colored light, such as candlelight or neon, are kept. Its slider sets the amount.

Live preview needs WebGL 2; saving works without it.

### Effects in the editor

**Effects**, in the left rail below **Color**, shows live graded thumbnails for every built-in look; **Strength** blends the chosen look with your adjustments.

### Generative fill

**Fill** removes or replaces part of an image with Qwen-Image 2.1 running in your own ComfyUI. It needs the models described in [Generative fill setup](comfyui.md#generative-fill); the tool says what is missing.

1. **Paint** over what to change. Cover the whole object, including its edge and shadow. See [Editors](#editors) for brush and zoom keys.
2. **Instruction.** Leave it blank to remove what you painted and continue the background, or describe what should appear, such as "a wooden bench".
3. **Generate** with **Fast** (Turbo LoRA, 8 steps) or **Quality** (base model). **Cancel** stops only this generation in ComfyUI.
4. **Keep fill** or **Discard**. **Regenerate** tries a new seed; the previous result stays until the new one arrives.

- **Kept fills** join the edit like any other change, so crop, masks, turns, size, and Color work on the filled picture, and **Apply** writes it without generating again.
- **Fills stack**, each generated on top of the ones before it. **Undo last fill** removes the newest; an earlier fill cannot be removed without the ones built on it.
- **Made from the original.** Fills are always made from the original, before any other edit, and only the painted area and a feathered border change.
- **Detail.** The model sees a crop around the selection scaled to about one megapixel, so a fill on a very large image has less detail than the image itself.
- **Transparency.** A transparent image keeps any transparency the model generates in the filled area; an opaque one stays opaque.
- **Queue.** Generations run one at a time on ComfyUI, after any queued **Run ComfyUI workflow** file.
- **Unsaved results.** Leaving the file with an unkept result asks first. Restarting DataForge interrupts a generation in progress, and unkept results are deleted after a day.

### Edit audio

The audio editor plays the original while you work.

| Tool | What it does |
| --- | --- |
| **Trim** | Drag the waveform handles or set them at the playhead; length presets keep that many seconds |
| **Fades** | Fade in and out over the chosen seconds. **Equal power** sounds even; **Linear** dips in the middle |
| **Volume** | Gain from 25% to 200%. **Limit peaks** holds peaks under -1 dB; **Normalize** brings the sound to -14 LUFS, then limits peaks |
| **Speed** | Any rate from 0.25x to 4x, typed; changes the length and keeps the pitch. Also holds **Pitch** (up to 12 semitones either way, keeping the length) |
| **EQ** | **Low cut** removes rumble, **High cut** hiss; **Bass**, **Mid**, and **Treble** move their range by up to 12 dB |
| **Clean** | Noise reduction learns the noise from the quietest half second and lowers it by up to 30 dB |

- **Preview.** Noise reduction and pitch render on the server before you hear them, and the saved file uses that same render. The normalize preview plays at its measured gain but does not limit.
- **Re-encoding.** A lossy file is re-encoded once per edit, always from the original.

A file keeps its format:

| Format | Keeps |
| --- | --- |
| WAV | Sample format |
| FLAC | Bit depth, tags, and cover |
| MP3, M4A | Bitrate (or ALAC), tags, and cover |
| AAC, OGG, Opus | Codec, bitrate, and tags; an embedded cover is lost |

### Auto-adjust a batch

**Auto-adjust** applies the Auto wand to each eligible image and video and saves it. Crops, masks, trims, other edits, and manual Color values stay; an earlier Auto result is replaced, not stacked; originals are kept; unchanged files are skipped; and cancelling keeps the finished files.

Two options start off every run:

| Option | Effect |
| --- | --- |
| **Replace earlier adjustments** | Resets every Color tool before applying Auto, discarding manual values |
| **Reset all color adjustments to zero** | Clears manual and Auto color without applying Auto. Other edits stay |

### Split videos into clips

**Split into clips** (in **Run job**) cuts each video in the [job scope](#scope) into MP4 clips in a `clips/` subfolder. Any listed video can be split, including MKV, AVI, WMV, and FLV.

- **Names.** Clips are named `<stem>_001.mp4`, `<stem>_002.mp4`, and so on. When two videos share a stem, such as `walk.mp4` and `walk.mkv`, the extension joins it (`walk_mkv_001.mp4`).
- **Cuts** fall on frame boundaries and are measured on the picture, so audio that runs past the picture's end never makes an extra clip.
- **Sources stay.** The videos and their captions stay as they are, and the clips start without captions.

| Option | What it does |
| --- | --- |
| **Cut** | **At scene changes** cuts where the picture changes; **Evenly** cuts every **Clip length** seconds |
| **Scene sensitivity** | How clearly a cut must stand out. **Low** keeps only the plainest cuts; **High** also takes cuts between similar-looking shots. Camera moves, flashes, and dissolves are never cuts |
| **Longest clip** | Scenes only: a longer scene is divided into equal parts no longer than this |
| **Shortest clip** | Shorter pieces, such as the end of a video cut evenly, are left out; 0 keeps them all |
| **Frame rate** | Converts the clips to 16, 24, 25, or 30 fps, or keeps each video's rate |

**Splitting again** replaces a video's earlier clips, together with their captions and other related files (to the Recycle Bin or Trash). A video with no piece as long as **Shortest clip** keeps its earlier clips and is reported as a warning.

### Trim videos to a length

**Trim to length** (in **Run job**) shortens each MP4, MOV, or M4V in the [job scope](#scope) that plays longer than **Longest length**, keeping the **Start**, **Middle**, or **End**.

- **Played length.** The length is measured as the video plays, so a video sped up to 2x keeps twice as many seconds of footage.
- **Existing trims.** A video that already has a trim is shortened within it, and shorter videos are left alone.
- **Stored as an edit** on the original, cut on frame boundaries, so the video editor can change or revert it.
- **Clear the trim** instead restores each video's full length and keeps all its other edits.

## Jobs

Click **Run job** in the top bar (or pick a job in **Quick actions**) to open the **Job sheet**. Its left list searches and groups jobs under **Captions**, **Check**, **Media**, **Files**, and **Integrations**, the center column configures the job and its scope, and the right column previews **What will happen** before you start. The [Job reference](#job-reference) lists what each one does.

### Scope

By default, the Job sheet picks the narrowest scope available, and lets you switch freely between them:

1. **Selected** — the selected files that are visible.
2. **In view** — the files the current search and filters show.
3. **Whole folder** — every eligible file in the open folder.

The **What will happen** column shows the exact count of affected files and a live preview (such as caption diffs, before/after sizes or filenames, or a dry run). An empty scope cannot start a job.

Once a job has run a few times, the sheet adds a rough time estimate, such as "about 12 min", from its last runs (for **Run ComfyUI workflow**, runs of the same preset), including jobs it would queue behind.

**Exception.** **Run ComfyUI workflow** set to **Generate** and **LoRA showcase** read no files from the scope; a start file is chosen in the sheet. They write to the open folder and run even when it is empty.

### Running and history

Jobs run in the background, one per folder at a time; different folders run side by side. Open the **Activity** panel from the top bar or by clicking the live job strip in the status bar to view **Jobs**, external **Training** runs, and **Notifications**. The button's badge counts job and export results you have not looked at yet, not your own edits, moves, or deletes. Cancelling keeps what was already written.

**Queue.** Starting a job while another runs in the same folder queues it.

- Each queued job starts as soon as the job before it finishes cleanly.
- If a job fails, is cancelled, is interrupted by a restart, or finishes with failed files, every job queued after it is cancelled, marked "Not run" in the **Activity** panel, and one notification says why. Cancelling a queued job from **Activity** removes only that one.
- A queued job is checked again when it starts, so a folder an earlier step emptied fails it then.
- Jobs that use [folder instructions](#folder-instructions) read the saved text when they start and lock the file while they run.
- Restarting DataForge drops the queue. A job the restart cut off is put right at the next start: an edit it was saving is finished, so the file keeps its original, and **Rename** gives every file its old name back.

**Heavy jobs take turns.** **Auto-adjust**, **Resize**, **Trim to length**, **Split into clips**, **Watermark**, **Check quality**, and **Find duplicates** share a limit across all folders: two at once, or one per eight processor threads on a larger machine. The rest wait as **Queued** and start in order. Other jobs never wait for them.

**After a run.** Finished jobs stay in **Activity > Jobs**, where **Show files** lists every file and any errors, and **Retry N failed** reopens the Job sheet for just those files. Finished runs are kept for the [job history](configuration.md#server-storage-and-logging) period, 30 days by default.

- A job's row names the settings it ran with. **Run again** on a finished job of the open folder reopens the Job sheet with those settings, on the current scope. **Retry N failed** uses them too.
- A job's notification offers the next step: the review it filled (**Review N issues** and the like), **Retry N failed**, or **Show job**, which opens **Activity** on its card. **Undo** comes first where a job offers it.

### Workflows

A workflow is a saved chain of jobs, each with its own settings, such as Resize, then Auto-caption, then Lint captions. Workflows are shared by every folder.

**Create and edit** from the menu beside **Run job** (**Manage workflows** / **New workflow**) or **Quick actions**. The three-column editor lists saved workflows on the left, the step chain in the middle, and the selected step's inline settings on the right. Drag steps or press `Alt+↑` / `Alt+↓` to reorder, and click the connector between steps to toggle whether a step stops or continues on file errors.

**Run** from the **Run job** split menu or Quick actions. The dialog says how many files each step would take from the folder as it is now.

- The scope is the selection, else the files in view, fixed when you click **Run workflow**.
- The steps join the folder's [queue](#running-and-history) back to back and follow its rules: each starts when the one before it finishes cleanly, and a failure cancels the rest.
- **If files fail** on a step card can be set to **Continue**, so the next step runs even when some files failed. A step that fails outright or is cancelled still stops the run.
- **Resume from step N** on the card of the step that stopped a run queues that step again, then the steps it stopped, on the run's original files.
- The first step is checked when you run the workflow; later steps are checked when they start, since an earlier step may create what they need (for example, Backup captions before Restore captions).
- **Settings are the workflow's own.** Running a workflow does not change what a job's dialog remembers for the folder, and one-run choices, such as **Overwrite existing captions** or **Reset size**, are kept with the step.

**Limits.**

- LoRA showcase cannot be a step, and **Run ComfyUI workflow** only to edit files.
- **Rename** can only be the last step, because the steps after it would look for the old file names.
- A workflow holds up to 12 steps, and up to 50 workflows can be saved.

### Job reference

Jobs are grouped as in the **Job sheet**.

**Captions**

| Job | Writes | Notes |
| --- | --- | --- |
| **Set captions** | `.txt` or `.json` captions | One caption for every file; overwriting existing captions needs permission. An empty caption with that permission clears them |
| **Auto-caption** | `.txt` or `.json` captions | Writes missing captions and expands short drafts using the media and [system prompt](#folder-instructions) |
| **Find & replace** | `.txt` or `.json` captions | Text or regex replace, or add a prefix or suffix. Previews counts and examples first; backs up first by default |
| **Edit captions** | `.txt` or `.json` captions | A model rewrites captions to your instruction. Backs up first by default. **Dry run** previews it |

- **Auto-caption.** **Caption audio** also sends the video's audio to a compatible model. The dialog previews how many captions the job will write or skip based on the [draft threshold](configuration.md#vision-model-settings).
- **Format.** **Set captions** and **Auto-caption** write a **Prose** caption or an **Ideogram 4** style [Ideogram JSON caption](https://docs.ideogram.ai/prompting/json-prompting) (Ideogram 4.0, 4.5 and 4.6). An Ideogram 4 caption is a new `<stem>.json` file, or is written into an existing `.txt` caption in place. A caption that starts with `{` but is not valid JSON is never overwritten: it is reported as **Invalid JSON**.
- **Ideogram 4 in Set captions.** The text goes into `high_level_description` and the rest of the JSON is kept; a missing `compositional_deconstruction` is added with an empty `background` and `elements`. A caption with an empty description counts as missing.
- **Ideogram 4 in Auto-caption.** The model writes every field from the image, most important first: `high_level_description`, the elements (each with a `bbox`, the most important first), the `background`, then `style_description`. Only photographs are supported so far: the style is always `aesthetics`, `lighting`, `photo` and `medium` `photograph`, with no `color_palette`. Only empty fields are filled. A description longer than the [draft threshold](configuration.md#vision-model-settings) is kept; a shorter one, or a short prose caption, is expanded as a draft, and a long prose caption becomes the description. A caption with every field filled is left alone (**Caption complete**), and so are videos (**Video skipped**), so **Caption audio** is off.
- **Ideogram captions in other jobs.** A caption that already is Ideogram JSON keeps its JSON in every caption job. **Edit captions** gives the model its text fields (the description, style, background and each element's text) and writes the answers back in place, so keys, boxes and palettes stay as written; a reply that changes the fields is rejected. **Find & replace** replaces only inside text, and a prefix or suffix goes on the description. **Verify captions** checks the text fields, labelled, against the media. **Lint captions** checks the trigger and word count on the description and flags terms anywhere in the text. **Auto-caption** and **Set captions** in **Prose** format fill the description, unless the text set is itself JSON.
- **Find & replace.** Regex `^` and `$` match at each line.
- **Edit captions.** The model sees the media only with **Send media**. See [Saved instructions and dry run](#edit-captions-saved-instructions-and-dry-run).
- **One run per caption.** Jobs that change captions run once per caption, so `scene.jpg` and `scene.png` sharing `scene.txt` are changed once, and the result names both.

**Check**

| Job | Writes | Notes |
| --- | --- | --- |
| **Lint captions** | `.issue.json` findings | Local [caption rules](#caption-rules); no model |
| **Verify captions** | `.issue.json` findings | A model checks each caption against its media; captions stay unchanged |
| **Find duplicates** | `.duplicate.json` groups | Deletes media only when you confirm in the resolver; see [Duplicates](#duplicates) |
| **Check quality** | `.quality.json` findings | Flags images and videos that would train badly at your training resolution, frame rate, and clip lengths |

**Check quality** findings show a **Quality** badge and filter, and a card above the caption in the inspector with **Review** and **Keep**. **Review > Quality** explains each one: **Keep** the file to clear them, **Delete** it, or **Edit** it in the editor, which returns to Review when it closes; an applied edit is checked again at once. Findings clear themselves once the file changes.

**Media**

| Job | Writes | Notes |
| --- | --- | --- |
| **Auto-adjust** | Files in place, originals kept | See [Auto-adjust a batch](#auto-adjust-a-batch) |
| **Resize** | Files in place, originals kept | Fits images and videos to a megapixel size on a pixel grid: only larger files, only smaller ones, or both. Can also set the videos' frame rate |
| **Trim to length** | Videos in place, originals kept | See [Trim videos to a length](#trim-videos-to-a-length) |
| **Split into clips** | MP4 clips in `clips/` | See [Split videos into clips](#split-videos-into-clips) |
| **Watermark** | Copies in `watermarked/` | Text, a PNG such as a logo, or both, each with its own size, opacity, and one of nine places. **Tiled** repeats them across the whole picture |

- **Resize.** **Only larger media** (the default) shrinks files above the size, **Only smaller media** enlarges files below it, and **Both larger and smaller media** does both. Files the choice skips are only trimmed to the grid, and a file an earlier run shrank or enlarged keeps that size. An edited file is always resized from its original, and **What will happen** counts it from there.
- **Watermark.** The PNG is kept for later runs. A run overwrites earlier copies, and captions are not copied. It can strip metadata from the copies.

**Files**

| Job | Writes | Notes |
| --- | --- | --- |
| **Rename** | New file names | Sequential, with related files; **no undo** |
| **Strip metadata** | Files in place | Removes EXIF, XMP, text and workflow metadata, video tags, and chapters; **no undo**. Keeps image color and density data and every stream; video is remuxed, not re-encoded |
| **Backup captions** | `.backup/` copies | See [Caption backups](#caption-backups) |
| **Restore captions** | `.txt` or `.json` captions | See [Caption backups](#caption-backups) |

**Integrations**

| Job | Writes | Notes |
| --- | --- | --- |
| **Run ComfyUI workflow**, **Edit** | Results in `staging/` | Accepting a result replaces the source with **no backup**; see [ComfyUI](comfyui.md#review-candidates) |
| **Run ComfyUI workflow**, **Generate** | New files in the folder | Never replaces a file; see [ComfyUI](comfyui.md#generate-media) |
| **LoRA showcase** | New files in the folder | Renders several prompts with one LoRA, or compares LoRAs; see [Showcases](comfyui.md#showcases) |

#### Edit captions: saved instructions and dry run

**Saved instructions.** **Saved**, next to the instruction, lists instructions you saved; picking one fills an empty field or goes after a blank line, so several can be combined. Saved instructions are shared by every folder and kept in `backend/data/`. **Verify captions** has its own list.

**Dry run** rewrites up to three readable captions from the dialog's scope, in filename order, with the job's model settings, and highlights the changes. Nothing is written, and the full job generates fresh text, so its wording can differ. With **Send media** on, the model also sees each file's image or video keyframes.

## Supported formats

Every format below shows in the gallery and takes a `.txt` or `.json` caption. AI caption jobs and ComfyUI accept images and videos; jobs skip audio, which you caption by hand.

| Format | Gallery | Editor | Strip metadata | Watermark | ComfyUI workflow shown |
| --- | --- | --- | --- | --- | --- |
| JPG/JPEG, WebP | Image | Image | Yes | Yes | — |
| PNG | Image | Image | Yes | Yes | Yes |
| BMP | Image | Image | Nothing to strip | Yes | — |
| AVIF | Image | — | — | — | — |
| HEIC, TIFF/TIF | Image, shown as a converted copy | — | — | — | — |
| GIF | Animation, frame capture | Convert to MP4 first | — | Yes | — |
| Animated WebP | Animation, frame capture | Convert to MP4 first | Yes | Yes | — |
| MP4, MOV, M4V | Playback and frame capture if the browser has the codec | Video | Yes | Yes | Yes |
| WebM | Playback and frame capture if the browser has the codec | — | — | — | — |
| AVI, MKV, WMV, FLV | Thumbnail only | — | — | — | — |
| WAV, MP3, FLAC, AAC, M4A, OGG, Opus | Waveform and playback | Audio | — | — | — |

- **HEIC and TIFF.** The viewer shows a WebP copy kept in the thumbnail cache. The file itself is never changed, and caption jobs read the original.
- **Auto-adjust** covers the image and video editor formats.
- **Caption jobs** use a GIF's or animated WebP's first frame and sample frames across a video's first 15 seconds, including containers the browser cannot play.
- **Watermarked GIFs and animated WebPs** stay animated, with their frame timing, loop count, and transparency.
- **Animated WebP** is told apart from a still WebP when the viewer opens it. **Resize**, **Auto-adjust**, and the editor skip it rather than keep only its first frame.

### Model files

`.safetensors` model files, such as LoRAs from a training run, are listed in their own **Models** section above the media. It follows the toolbar's search (by name) and sort; filters apply to media only.

Each card says what the file is, read from its tensor names: checkpoint, diffusion model, LoRA (or LoKr, LoHa), ControlNet, embedding, text encoder, vision encoder, VAE, or upscaler. A file whose layout is not recognized shows as **Weights**.

Opening a model shows what its header records, without loading the weights: kind, architecture, adapter rank, LoKr factor, and alpha; training step, epoch, and trigger words; parameter count and precision, including ComfyUI quantizations such as FP8 scaled, INT8 ConvRot, and NVFP4; and every metadata key.

Models take no caption and no job. They can be copied, moved, renamed, and deleted, but not dropped into a folder to import.

## Files DataForge creates

`<stem>` is the name without its extension (`scene`); `<name>` includes it (`scene.jpg`). Related files travel with their media but are not gallery items. Media in `watermarked/`, `staging/`, and `clips/` can be browsed like any folder.

Files with the same stem, such as `scene.jpg` and `scene.png`, share one caption, but each keeps its own edit original and settings. Use different stems when files need different captions.

**Beside your media**

| File | Holds | Made by | Removed when |
| --- | --- | --- | --- |
| `<stem>.txt` | The caption | You or a caption job | You delete it or its media |
| `<stem>.json` | A JSON caption, used when there is no `.txt` | You, another tool, or an Ideogram-format caption job | You delete it or its media |
| `<name>.issue.json` | Caption findings | Verify or Lint captions | Findings are resolved or cleared |
| `<name>.duplicate.json` | A duplicate group | Find duplicates | The group is resolved, dismissed, or cleared |
| `<name>.quality.json` | Quality findings | Check quality | The file is kept, changed, or deleted |
| `<name>.bak` | The original | The editor, Convert to H.264, Auto-adjust, Resize, or Trim to length | **Revert original**, or accepting a ComfyUI result |
| `<name>.edit.json` | The edit settings | The editor, Convert to H.264, Auto-adjust, Resize, or Trim to length | **Revert original**, or accepting a ComfyUI result |
| `<name>.fills` | The pixels of [generative fills](#generative-fill) | Applying an edit with fills | **Revert original**, or accepting a ComfyUI result |
| `<stem>-edit.video-project.json` | A video editor draft, beside its first video | The video editor | **Delete project**; its media and exports stay |
| `<name>.video-project.json` | The edit an export came from, beside the exported video | Exporting from the video editor | It moves, copies, and deletes with the video |
| `<name>.studio-project.json` | A [Studio](studio.md) project | Studio | **Delete project**; its references and takes stay |
| `<name>.take.json` | What a [take](studio.md#takes) was made with, beside it in the folder named like its project | Rendering in Studio | It moves, copies, and deletes with the take |

**In the dataset folder**

| Path | Holds | Made by | Removed when |
| --- | --- | --- | --- |
| `.sysprompt`, `.captionrules` | Folder instructions, in the dataset or a parent folder | **Instructions** tab | You save that tab empty |
| `.note` | Folder note shown above the gallery (not inherited) | **Add note** / **Edit note** in the folder menu | You delete it or save it empty |
| `.backup/<stem>.txt`, `.backup/<stem>.json` | A caption backup | Backup captions | You delete it; restoring keeps it |
| `watermarked/` | Watermarked media | Watermark | You delete it |
| `clips/<stem>_001.mp4`, ... | Video clips | Split into clips | You delete it, or split the same video again |
| `staging/` | Results and their `<result-name>.comfy.json` records | Run ComfyUI workflow, Edit | It is accepted, rejected, or deleted |
| `<project>/` | [Takes](studio.md#takes) of the Studio project of that name, and the video projects made of them | Rendering in Studio | You delete it |
| `<prefix>_0001.png`, ... | Generated media, in the folder itself | Run ComfyUI workflow, Generate; LoRA showcase | You delete it |

**App data in `backend/data/`**

| Path | Holds | Made by | Removed when |
| --- | --- | --- | --- |
| Database, thumbnails | Settings, jobs, and notifications | The app | Pruned by [retention](configuration.md#server-storage-and-logging) |
| `fill_results/` | Generative fill results until you keep or discard them | Generative fill | Discard, or a day later |
| `watermark.png` | The PNG chosen in the Watermark dialog | Watermark | Choosing another PNG replaces it |

**Hidden folders.** The gallery hides `.backup/` and common repository, environment, system, trash, and cache folders, such as `.git`, `node_modules`, `.venv`, `__pycache__`, `_latent_cache`, and `_t_e_cache`. Unless **Show hidden folders** is on, it also hides dot folders, folders Windows or Finder marks hidden, and folders a Linux `.hidden` file lists.

## Keyboard shortcuts

Press `?` outside a text field to see the shortcut list in the app. On macOS, use `⌘` for `Ctrl` and `⌥` for `Alt`; caption completion stays `Ctrl+Space`. Plain-key shortcuts are ignored while typing, and `Escape` closes a menu or overlay before the dialog around it.

### Global and folders

| Shortcut | Action |
| --- | --- |
| `Ctrl+P` | Open or close **Quick actions** |
| `Ctrl+F` or `/` | Focus search |
| `Ctrl+B` | Show or hide the sidebar |
| `Ctrl+,` | Open Settings |
| `Ctrl+Enter` | Start the open job |
| `?` | Show keyboard shortcuts |
| `Alt+↑` | Go to the parent folder |
| `Alt+Home` | Go to the home folder |
| `Alt+N` | Create a folder |
| `Alt+H` | Show or hide hidden folders |

### Gallery and selection

| Shortcut | Action |
| --- | --- |
| `Ctrl+1` / `Ctrl+2` / `Ctrl+3` | Show Cards / Pictures only / List |
| `Ctrl+Shift+1` / `Ctrl+Shift+2` / `Ctrl+Shift+3` | Badges as labels on the picture / as symbols by the name / hidden |
| `Ctrl+click` | Toggle a file and enter selection mode |
| `Shift+click` | Select the range from the anchor to the clicked file |
| `Ctrl+A` | Select every file shown |
| `Delete` or `Backspace` | Delete the selected files, after confirmation |
| `Escape` | Clear the selection |

### Inspector and review

| Shortcut | Action |
| --- | --- |
| `←` / `→`, `Home` / `End` | Previous / next, first / last file |
| `U` / `Shift+U` | Inspector: next / previous uncaptioned file |
| `I` / `Shift+I` | Inspector: next / previous file with an issue |
| `M` | Inspector: move the file to another folder |
| `X` | Inspector: select or deselect the file |
| `R` | Inspector: mark the file's caption issue resolved |
| `E` / `F2` | Inspector: edit / rename the file. Quality review: `E` opens the editor |
| `S` | Inspector: star or unstar the file |
| `C` | Inspector: save a frame from a video, GIF, or animated WebP |
| `F` | Inspector: expand to Focus view, or dock beside the gallery again |
| Wheel, `+` / `-` | Focus view and Fill: zoom an image in / out around the pointer (click toggles zoom and drag pans in Focus view; in Fill, left-drag paints and middle-drag pans) |
| `1` / `0` | Focus view and Fill: zoom an image to 100% / fit it |
| `Ctrl+Enter` | Inspector: save and go to the next file. Review: resolve issue / resolve duplicate / accept candidate / keep quality file |
| `1`–`9` | Review (Duplicates): keep the file with that number |
| `Ctrl+Shift+Enter` | Inspector: save and go to the next uncaptioned file |
| `Ctrl+Backspace` | Review (Candidates): reject |
| `Delete` or `Backspace` | Inspector and Quality review: delete the file, after confirmation |

### Editors

| Shortcut | Action |
| --- | --- |
| `1`–`7` | Switch tools in the editor's left rail |
| `Ctrl+F` | Find and replace in the focused text; `Enter` / `Shift+Enter` go to the next / previous match |
| `Ctrl+Space` | Show caption word completions, or open the box, color, or value at the cursor of an Ideogram caption |
| Arrow keys | Nudge a focused crop, mask, Ideogram bounding box, or trim handle, or slider; `Shift` for larger steps |
| `Delete` | Remove the focused mask |
| `B` / `E` | Fill: paint or erase the selection |
| `[` / `]` | Fill: smaller or bigger brush |
| `Ctrl+Z` | Gallery: undo the last delete or move. Editing: undo the last change before Apply. Fill: undo the last stroke |
| `Ctrl+Shift+Z`, `Ctrl+Y` | Editing: redo a change |
| `Ctrl+Enter` | Apply the edit |
| `Enter` | Fill: generate, from the instruction field |
| Middle-drag / `Alt` + wheel | Fill: pan / size the brush |
| Hold the picture | Fill: show a result's picture before it |
| `Home` / `End` | Move a video trim handle to the start / end |

A video trim handle moves one frame per arrow press, or one second with `Shift`. The [video editor](video-editor.md#keyboard-shortcuts) and [Studio](studio.md#keyboard-shortcuts) have shortcuts of their own.
