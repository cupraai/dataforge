# Captions & instructions

[Documentation](../README.md)

Write and refine plain-text or Ideogram JSON captions, guide AI captioning models with folder-level system prompts, lint datasets locally with caption rules, and protect bulk edits with backups and undo.

- [How captions are stored](#how-captions-are-stored)
- [Edit a caption](#edit-a-caption)
  - [JSON and Ideogram captions](#json-and-ideogram-captions)
- [Folder instructions](#folder-instructions)
  - [Inheritance](#inheritance)
- [Caption rules](#caption-rules)
- [Caption backups and undo](#caption-backups-and-undo)

For bulk AI captioning (**Auto-caption**, **Edit captions**, **Find & replace**, **Set captions**), see [Jobs & workflows](automation.md#captions). For resolving flagged captions, see [Review > Caption issues](review.md#caption-issues).

## How captions are stored

DataForge stores each caption directly beside its media file as `<stem>.txt`, or `<stem>.json` when no `.txt` exists.

> [!IMPORTANT]
> - **`.txt` takes precedence over `.json`.** If both `scene.txt` and `scene.json` exist, DataForge edits and runs caption jobs on `scene.txt`.
> - **Same-stem files share one caption.** If a folder holds both `scene.jpg` and `scene.png`, both read and write `scene.txt`, and caption jobs process that caption once. Give files distinct stems whenever they need separate captions.

New hand-typed captions create `<stem>.txt`. Only caption jobs run in **Ideogram 4** format create a new `<stem>.json` file (or write into an existing `.txt` caption in place).

## Edit a caption

Click any file in the gallery to edit its caption in the docked **Inspector** (or press `F` for full-size **Focus** view). The caption toolbar provides **Auto-caption this file**, **Copy caption**, and backup controls; the footer provides **Next** (`Ctrl+Enter`) and **Next without caption** (`Ctrl+Shift+Enter`, or `U` / `Shift+U` outside text fields).

- **Autosave.** Captions save automatically as you type (trimming surrounding whitespace). Switching files, closing the inspector, or navigating away waits for the save to finish.
- **Word completion.** Type two characters or press `Ctrl+Space` for completions drawn from the current folder's captions.
- **Find & replace inside a caption.** Press `Ctrl+F` inside any caption, system prompt, or caption-rules editor (`Enter` / `Shift+Enter` or `F3` step through matches; `Escape` closes the bar without closing the inspector).
- **Token estimate.** The `~N tokens` readout is a fast character-based estimate, not a model-specific tokenizer count.

| Situation | What you can do |
| --- | --- |
| Save failed | **Retry**, discard your unsaved draft, or stay and keep editing |
| Caption changed on disk while open (**Changed elsewhere**) | Inspect the word diff, then **Reload** from disk or **Overwrite** with your draft |
| File locked or unreadable | Editor stays read-only; click **Retry** once the other program releases it |
| Non-UTF-8 file | Editor stays read-only; click **Replace caption** to overwrite with clean UTF-8 text |
| Folder has a `.backup/` copy | Click **Compare** or **Restore** directly from the inspector |

### JSON and Ideogram captions

A caption opens in the structured JSON editor whenever its file is `<stem>.json` or its text begins with `{`. Invalid JSON still autosaves, with an inline note pointing to the syntax error and a **Show** button that jumps the cursor straight to it.

DataForge recognizes **Ideogram 4** prompts (JSON objects with `high_level_description`, covering Ideogram 4.0, 4.5, and 4.6) and **Ideogram 4.6 [edit instructions](https://github.com/ideogram-oss/ideogram4.6/blob/main/docs/prompting.md)** (`instruction_caption`):

- **Gallery display.** Cards and list rows display `high_level_description` (or `high_level_instruction`) rather than raw JSON.
- **Inline visual editing.** Inside the JSON text, inline controls let you click a thumbnail beside any `bbox` to focus it on the image, drag any `bbox` coordinate sideways to adjust it, click a color swatch to pick colors directly from the image (or from your screen with the eyedropper where supported), choose `type` or `medium` from Ideogram's allowed lists, and click `+` widgets to insert elements, boxes, or colors.
- **Key completion.** Type `"` where a key belongs or press `Ctrl+Space` for schema-aware keys and allowed values (also opens the inline box, color, or choice popover when the cursor sits on one).
- **Interactive bounding boxes.** Images with `bbox` elements display numbered overlays matching `elements` order. In **Focus** view (`F`), click a tag to select its element, drag the box to move, drag any of its 8 handles to resize, or nudge with arrow keys (`Shift` for larger steps)—the JSON updates live. Toggle overlays globally under **Settings > Appearance > Editor > Show bounding boxes**.

> [!IMPORTANT]
> DataForge validates Ideogram JSON live and warns about issues that change how Ideogram reads the prompt: a missing `compositional_deconstruction` (causes Ideogram to fall back to plain text), empty descriptions, out-of-order top-level keys, `photo` paired with `art_style`, palettes over 16 colors (5 per element) or non-`#RRGGBB` hex values, incomplete elements, and **compact JSON exceeding Ideogram's 10,000-character limit** (past which trailing elements are dropped).

## Folder instructions

Open the **Instructions** tab in the top bar (or click **Open** / **Edit rules** inside the Job sheet) to manage folder-scoped rules and prompts. A side rail displays which jobs consume each file (click any job name to launch it), the folder inheritance chain, and live rule match counts across the open folder.

| Tab | File | Read by | Purpose |
| --- | --- | --- | --- |
| **System prompt** | `.sysprompt` | **Auto-caption** (required); **Verify captions** and **Edit captions** when enabled | Markdown guidance for the vision model: voice, required details, exclusions, and format |
| **Caption rules** | `.captionrules` | **Lint captions** | YAML rules checked locally without an AI model |

> [!IMPORTANT]
> - **Tabs do not autosave.** Save your edits explicitly before leaving. Saving a tab empty deletes that folder's local `.sysprompt` or `.captionrules` file.
> - **System prompts must begin with a `#` Markdown heading** (for example `# Caption instructions`). A prompt without a leading heading is flagged invalid and cannot be used by Auto-caption.
> - **Running jobs lock the file they read.** While Auto-caption—or Verify/Edit captions with the system prompt attached—is running, `.sysprompt` is read-only. `.captionrules` locks while **Lint captions** runs.

The **System prompt** toolbar toggles Markdown formatting on the selection or current word/line (**Link** also strips an existing link). In **Verify captions** and **Edit captions**, choose **Before** or **After** in the **System prompt** menu beside **Saved** to prepend or append the folder's `.sysprompt` to your job instruction.

### Inheritance

Subfolders inherit `.sysprompt` and `.captionrules` automatically from the nearest parent folder that defines one:

- Each file inherits independently and **whole**—parent and child files are never merged.
- Inherited files open read-only until you click **Customize for this folder**, which copies the inherited text into a local draft. Click **Use inherited instructions** to remove the local file on save.
- An empty file created outside DataForge still stops inheritance from parents.
- Invalid inherited `.captionrules` are reported as errors rather than silently skipped.

## Caption rules

**Lint captions** checks every caption in scope against `.captionrules` completely offline, writing `.issue.json` findings without modifying any caption. Click **Use template** on an empty tab (or inspect [`sample_media/.captionrules`](../../sample_media/.captionrules)) for a starter file:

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

Every top-level key is optional, but at least one rule must be active. Unknown keys (including inside `words` or `flag` items) and YAML anchors/aliases are rejected.

| Key | Type | Effect |
| --- | --- | --- |
| `trigger` | String | Flags captions that do not begin with this exact term (case-sensitive, word boundary) |
| `words.min` / `words.max` | Integers ≥ 1 | Inclusive whitespace-word-count bounds (`min` cannot exceed `max`) |
| `repeated_phrases` | Integer ≥ 2 | Flags non-overlapping repeated phrases of at least this many words (case- and punctuation-insensitive) |
| `flag[].match` | String or list of strings | Flags whole words or phrases (case-insensitive, literal text—not regex) |
| `flag[].note` | String (optional) | Explanatory message attached to findings from this rule |

- **Wildcards.** A trailing `*` matches word endings (`float*` catches `floating`); a bare `*` is invalid.
- **Multi-line matching.** Phrases match across line breaks, and contractions count as words.
- **Limits.** Up to 5 findings are stored per file (the 5th summarizes additional hits). File size limit is 256 KB, with up to 200 `flag` rules and 500 terms per rule.

> [!NOTE]
> Both missing caption files **and empty caption files** are skipped by **Lint captions** (and any previous rule findings on an emptied caption are cleared).

## Caption backups and undo

DataForge protects bulk caption edits at two layers:

### 1. Single-job Undo

**Auto-caption**, **Set captions**, **Edit captions**, **Find & replace**, and **Restore captions** record every caption's previous content before writing. Click **Undo** on the completion toast or on the job's card in **Activity > Jobs**:

- Works even if the job failed, was cancelled, or was interrupted by a restart—undoing every file written up to that point.
- Restores exact previous captions while leaving untouched any caption you subsequently edited by hand.
- If a file cannot be restored (for example, locked by another program), its undo record stays available so **Retry** can finish later.

> [!WARNING]
> Job undo history lives in the job record. Clicking **Delete all** under **Settings > Data > History** (or letting job retention expire) removes that undo history permanently.

### 2. `.backup/` Snapshots

Use backups whenever you want a checkpoint that survives multiple bulk rewrites or manual edits:

- **Backup captions** copies `.txt` and `.json` captions in scope into `.backup/` inside the dataset folder, keeping existing backups unless **Overwrite existing backups** is checked (asked every time, never remembered).
- **Edit captions** and **Find & replace** enable **Back up captions first** by default on every run, refreshing `.backup/` right before modifying captions.
- **Restore captions** shows the backup date and how many captions in scope differ, with a **Compare diffs...** button that opens a full-width comparison dialog (virtualized file list with search and **All** / **Changed** / **New** / **Unreadable** filters, media previews, **Split** and **Inline** word diffs, a **Full JSON** toggle for JSON captions, per-file **Restore this caption**, and checkboxes for **Restore N selected**). Running the bulk job restores every differing caption in scope (or the checked subset), skips deleted media, and keeps `.backup/` intact.

Neither backing up nor restoring captions alters `.issue.json` findings.
