# Acceptance checklist

Derived from `docs/user-guide.md` and `docs/video-editor.md` for final verification (T5.6) against the running app with throwaway data and stand-in services.

> Verified by `reviewer` (T5.6, commit `274fadac`) against the running app (live HTTP + Chromium Playwright on throwaway data and 4 local stand-in services, 0 console/page/5xx errors) together with the full Windows and Linux test, golden, crash-recovery, and E2E suites (OS-specific trash and hardware-sensor paths covered by unit/component suites while the live harness runs with `DATAFORGE_DISABLE_TRASH=1`).

## Browse and organize

### Layout and navigation
- [x] Top bar shows folder breadcrumbs, drive/volume switcher, folder menu (copy path, open in file manager, import files, edit folder note, rename/delete empty folder), folder tabs (Files, Review, Statistics, Instructions), Quick actions (`Ctrl+P`), Activity, and Run job split button.
- [x] Sidebar (`Ctrl+B`) holds Starred, Video editor, Favorites (drag to reorder), Recent folders with caption-coverage rings, New folder (`Alt+N`), and Settings (`Ctrl+,`).
- [x] Below 1200 px wide, the sidebar starts collapsed and opens over the workspace.
- [x] Middle-clicking a folder in the sidebar, breadcrumbs, or gallery shelf opens it in a new browser tab.
- [x] Status bar shows file/caption counts, live progress strip for active jobs (clicking opens Activity), Vision model and ComfyUI connection status, and live CPU/RAM/GPU readings.
- [x] Gallery shelf displays subfolders, video editor drafts, and `.safetensors` models in a collapsible area above the media grid (or fills a folder overview when a folder holds only subfolders).
- [x] Clicking a file docks the Inspector beside the gallery (left edge is draggable to resize); pressing `F` expands to full-bleed Focus view with a filmstrip and toggles back.
- [x] Quick actions (`Ctrl+P`) finds jobs, workflows, review queues, folders, filters, views, sorts, and Settings pages; word-start matching works (e.g. `acap` finds Auto-caption), pasting a folder path navigates there, and the last row hands typed text to gallery search.
- [x] Pressing `?` outside text fields opens the keyboard shortcut reference; global navigation shortcuts (`Alt+↑`, `Alt+Home`, `Alt+N`, `Alt+H`) work.
- [x] Hidden folders (`.backup/`, VCS/env/cache folders, and dot/hidden folders unless Show hidden folders is on) stay hidden from listings.

### Find, filter, sort, and display
- [x] Search (`Ctrl+F` or `/`) matches captions and file names; regex toggle works and stops overly slow patterns (>1s) with "Pattern too slow".
- [x] Filter panel provides 3 columns (media type, caption state, file state with inversion for file filters) plus inline Range histograms (megapixels, duration, caption length; inclusive min, exclusive max, omitting files lacking the value).
- [x] Sort supports name, date modified, date created, date starred, file size, caption length, megapixels, and duration; unsorted folders default to newest first.
- [x] Picture size slider continuously resizes gallery cards and thumbnails.
- [x] Display switches between Cards (`Ctrl+1`), Pictures only (`Ctrl+2`), and List (`Ctrl+3`); badge visibility switches between picture labels (`Ctrl+Shift+1`), name symbols (`Ctrl+Shift+2`), and hidden (`Ctrl+Shift+3`).
- [x] Strip minimap above the grid renders every visible file in gallery order; clicking or dragging jumps to that position.
- [x] View, sort, and filters (including ranges) are remembered per folder; search text persists across folder switches.
- [x] Cards show missing/empty/unreadable caption states and badges for stars, findings, ComfyUI candidates, edits, and watermarks; Settings > Appearance > Gallery controls visible fields and hover actions in catalog order.
- [x] Folder note (`.note`) displays above the gallery when present, does not inherit to subfolders, and is removed when saved empty.

### Statistics and Review workspaces
- [x] Statistics tab covers the whole folder ignoring filters (caption coverage and strip, caption length/duration histograms, resolution size map, aspect ratio/format charts, creation timeline, frequent words).
- [x] Clicking any chart bar, word, dot, aspect ratio, or format in Statistics filters Files by it (replacing active filters and search).
- [x] Review tab unites Caption issues, Duplicates, Quality, and Candidates with a queue sidebar, centered comparison or media stage, and bottom decision bar, scoped like jobs (duplicate groups always open with all members).
- [x] Editing a file from Review switches to Files, opens the editor there, and returns to the same finding (or next one if resolved) when closed, with Browser Back working along the way.

### Selection, transfer, rename, import, and delete
- [x] Selection (`Ctrl+click`, `Shift+click`, `Ctrl+A`, `Escape`) persists when hidden by filters, returns when filters widen, and no action touches hidden selected files.
- [x] Copy and move share one dialog with "New folder here", prompt before overwriting, and restore the previous destination file if an overwrite fails.
- [x] Copy, move, rename, and delete take all related files along (`.txt`/`.json` caption, `.issue.json`, `.duplicate.json`, `.quality.json`, `.bak`, `.edit.json`, `.fills`, export `.video-project.json`, `.backup/` caption, staged ComfyUI result) while keeping folder instructions and `.note` with the folder.
- [x] Shared stems (`scene.jpg` and `scene.png`) share `.txt`/`.json` and its backup until the last sibling leaves, while keeping `.bak`, `.edit.json`, and findings per full filename.
- [x] Single-file rename (clicking filename or `F2`) preserves extension; empty folders can be renamed or deleted from the folder menu, empty view, or Quick actions.
- [x] Drag-and-drop import and "Import files" import only the dropped media, `.txt`/`.json` captions, and `.sysprompt` files.
- [x] Deleting moves files to Recycle Bin/Trash with an Undo notice (and warns before permanent deletion on drives without Trash); failed related-file deletions offer Retry.
- [x] `Ctrl+Z` in the gallery undoes the newest delete or move of the session, and Undo also remains available on the notification history row until used.
- [x] Busy files under active modification refuse concurrent changes cleanly (`media_busy`), and bulk jobs report them as busy and continue.

### Starred files
- [x] Files can be starred/unstarred from card actions, inspector, or `S` in the viewer; Starred badge displays on cards and Starred filter/sort work in every folder.
- [x] Starred sidebar view gathers starred files across folders (newest first by default), offers Show in folder and direct navigation to Review, hides folder-only tools (jobs, workflows, instructions, import), and counts unreadable-folder stars without failing.
- [x] Bulk star/unstar and unstarring in Starred offer Undo; stars follow move/rename, clear on copy/overwrite, and return on delete undo.

### Supported formats and models
- [x] Images (JPG, PNG, WebP, BMP, AVIF, HEIC, TIFF), animations (GIF, animated WebP with frame capture and Convert to MP4), videos (MP4, MOV, M4V, WebM, AVI, MKV, WMV, FLV), and audio (WAV, MP3, FLAC, AAC, M4A, OGG, Opus) list and preview according to their format table.
- [x] Unplayable videos (e.g. MPEG-4 Part 2 `.mp4`) show a notice and offer Convert to H.264 in place with `.bak` original kept and Revert original supported.
- [x] `.safetensors` model files list in the shelf Models section, follow search/sort (not media filters), display detected model type, open header inspection (architecture, adapter rank/alpha, training step/epoch, trigger words, precision/quantization, metadata), and support copy/move/rename/delete without captions or jobs.

## Captions

### Editing, autosave, and conflicts
- [x] Captions autosave as typed (trimmed); switching files, closing, or navigating waits for the pending save.
- [x] Save failure offers retry, discard draft, or keep editing; external disk modification ("Changed elsewhere") shows a word diff with Reload and Overwrite choices.
- [x] Locked/unreadable captions stay read-only with Retry; non-UTF-8 captions stay read-only with Replace caption.
- [x] Caption word completion triggers after two characters or `Ctrl+Space`; approximate token count (`~`) displays.
- [x] Review-pass shortcuts work in Inspector (`←`/`→`, `Home`/`End`, `U`/`Shift+U`, `I`/`Shift+I`, `M`, `X`, `R`, `E`, `F2`, `S`, `C`, `F`, `Ctrl+Enter`, `Ctrl+Shift+Enter`, `Delete`/`Backspace`).

### JSON and Ideogram captions
- [x] `<stem>.json` (when no `<stem>.txt` exists) and captions starting with `{` open in the JSON editor; invalid JSON still autosaves with a syntax note.
- [x] Ideogram JSON captions (`high_level_description`) display only the description on cards/list rows, show inline bbox previews, palette color pickers, `type`/`medium` pickers, draggable bbox numbers, key/value completions (`Ctrl+Space`), and Ideogram validation notes (including 10,000-char limit and `instruction_caption` support).
- [x] In Focus view (`F`), Ideogram `bbox` overlays render numbered boxes that can be selected, dragged, resized with 8 handles, and nudged with arrow keys (`Shift` for larger steps) updating JSON live; Settings > Appearance > Editor toggles visibility.

### Folder instructions, issues, rules, duplicates, and backups
- [x] Instructions tab edits `.sysprompt` and `.captionrules` (no autosave) with a side rail showing dependent jobs, inheritance chain, and live rule match counts.
- [x] `.sysprompt` requires a leading `#` Markdown heading (formatting toolbar works); invalid prompts block Auto-caption and warn in Verify/Edit captions.
- [x] Inheritance uses the nearest parent file whole per file type; empty local files block inheritance, invalid inherited rules are reported, "Customize for this folder" copies locally, and "Use inherited instructions" / saving empty deletes the local file.
- [x] Running jobs lock exactly the instruction file they read (`.sysprompt` or `.captionrules`).
- [x] Verify captions and Lint captions write separate source keys in `.issue.json` without modifying captions; only Resolve clears `.issue.json`, while other caption saves preserve findings and note the edit; "Delete all .issue.json files" clears all findings.
- [x] Caption rules support `trigger`, `words.min`/`max`, `repeated_phrases`, and `flag[].match` (literal with trailing `*` wildcard, optional `note`), reject unknown keys, skip missing captions, check empty captions, and cap findings at 5 per file.
- [x] Find duplicates writes `.duplicate.json` groups (exact, near, loose); Review > Duplicates suggests a keeper, supports number keys `1`–`9` to pick keeper, keep-one/delete-rest, dismiss group, and "Delete all .duplicate.json files".
- [x] Caption-writing jobs (`Auto-caption`, `Set captions`, `Edit captions`, `Find & replace`, `Restore captions`) support one-time Undo (even after cancel/crash/failure), leave manually edited captions untouched, and allow Retry on locked files.
- [x] Backup captions copies `.txt`/`.json` to `.backup/`; Restore captions shows word-by-word diff review, covers all backed-up captions with existing media, and preserves `.backup/`.

## Edit media

### Image, video, and audio editors
- [x] Opening the editor (`E`), switching tools (`1`–`7`), Undo/Redo (`Ctrl+Z`/`Ctrl+Shift+Z`/`Ctrl+Y`), Hold for original, removable change chips, footer before/after readout, and Apply (`Ctrl+Enter`) work across image, video, and audio editors.
- [x] First edit writes `<name>.bak` and `<name>.edit.json`; subsequent edits re-render from `.bak`; Revert restores `.bak` and deletes sidecars; external replacement is adopted as the new original (sending old `.bak`/`.edit.json` to Trash).
- [x] Image edits preserve EXIF, XMP, comment, and PNG text (including ComfyUI workflows) while dropping Orientation from EXIF and XMP; files stripped via Strip metadata remain stripped on subsequent edits.
- [x] Image and video Crop & size supports Original/Free/preset aspects, exact W/H, orientation, Keep/Scale/Long side/MP/exact output sizing; Masks supports drawing/8-handle resizing/Blur/Pixelate/Black and Delete key removal.
- [x] Color provides live Levels/Curves histogram, 15 Light/Color/Detail sliders (double-click to reset), and Auto wand (inside crop / trimmed range, face-aware, strength slider).
- [x] Effects shows live graded thumbnails for built-in looks with a Strength blend slider.
- [x] Generative fill paints/erases (`B`/`E`, `[`/`]`, pan/zoom, undo stroke), generates with Fast or Quality on ComfyUI (respecting queue and Cancel), supports Keep/Discard/Regenerate, stacks kept fills from original, preserves alpha, prompts before discarding unkept results, and stores fills in `<name>.fills`.
- [x] Video editor (single-file) supports Trim (frame/second arrow nudging, `Home`/`End`), Crop & size, Color, Effects, Masks, Speed, Volume, and Save frame as JPG (`C`).
- [x] Audio editor supports Trim (waveform handles & presets), Fades (Equal power / Linear), Volume (25%–200%, Limit peaks, Normalize to -14 LUFS), Speed (0.25x–4x, pitch-preserving) & Pitch (±12 semitones), EQ (Low cut, High cut, Bass, Mid, Treble), and Clean (noise reduction up to 30 dB), preserving original format and metadata per format table.

## Jobs and workflows

### Job sheet, scope, queue, and Activity
- [x] Job sheet groups all 19 jobs under Captions, Check, Media, Files, and Integrations, defaults to narrowest scope (Selected > In view > Whole folder), previews What will happen with exact counts/diffs/dry run/time estimates, and allows Generate/LoRA showcase on empty folders.
- [x] One active job runs per folder with queuing; different folders run concurrently; heavy CPU jobs share the global concurrency limit and show as Queued while waiting.
- [x] A failed, cancelled, or error-ending job cancels downstream queued jobs in that folder ("Not run" + notification) unless a workflow step is set to Continue on file errors; queued jobs re-validate when starting.
- [x] Activity panel shows Jobs, Training, and Notifications with unread badge for job/export completions, Show files, Retry N failed, Run again (current scope), Resume from step N (original scope), and one-time notifications including crash-interrupted runs.
- [x] Workflows editor creates/reorders (`Alt+↑`/`Alt+↓`)/saves up to 50 workflows (up to 12 steps each), enforces step rules (no LoRA showcase, ComfyUI edit-only, Rename last-only), leaves folder-remembered dialog settings unchanged when run, and only pre-checks step 1.

### All 19 jobs
- [x] Set captions: writes Prose or Ideogram 4 caption across scope; requires permission to overwrite; refuses invalid JSON starting with `{`; `overwrite` is never remembered.
- [x] Auto-caption: writes missing/draft captions in Prose or Ideogram 4 using `.sysprompt` (optional audio captioning on Prose videos), skips complete captions / videos in Ideogram mode, runs once per shared caption.
- [x] Find & replace: literal/regex/prefix/suffix with live preview, line-anchored regex, optional backup first, Ideogram text-field preservation.
- [x] Edit captions: model rewrite with saved instructions, optional system prompt placement, optional Send media, optional backup first, Dry run preview (up to 3 files), Ideogram text-field preservation.
- [x] Verify captions: model check writing only its own `.issue.json` key, with saved instructions and optional system prompt.
- [x] Lint captions: local `.captionrules` check writing only its own `.issue.json` key.
- [x] Backup captions and Restore captions: write `.backup/` and review/restore differing captions.
- [x] Find duplicates and Check quality: write `.duplicate.json` and `.quality.json`; quality findings hide when file changes and re-check after applying an edit.
- [x] Auto-adjust: applies Auto wand in place with originals kept; supports Replace earlier adjustments and Reset all color adjustments to zero.
- [x] Resize: resizes from originals to megapixel grid (only larger / only smaller / both) and optional video frame rate, skipping animated WebP.
- [x] Trim to length: trims MP4/MOV/M4V on frame boundaries (Start / Middle / End) by played duration, respects existing trims, supports Clear the trim.
- [x] Split into clips: cuts videos (including MKV/AVI/WMV/FLV) into `clips/` by scene changes or even length, respects longest/shortest/fps, disambiguates shared stems, and trashes prior clips on re-split.
- [x] Watermark: writes copies to `watermarked/` with text and/or stored PNG, 9 positions or Tiled, optional metadata strip, keeping animated GIF/WebP animation.
- [x] Rename: sequential numbered batch rename with all related files, two-pass safe against colliding names, no undo.
- [x] Strip metadata: strips EXIF/XMP/text/workflow/tags/chapters in place with no undo while keeping color/density/streams and keeping `.edit.json` valid.
- [x] Run ComfyUI workflow (Edit and Generate) and LoRA showcase: stage Edit candidates in `staging/` with Review > Candidates (Accept replaces source after `.bak` check/trash, carries caption & duplicate findings, drops quality findings; Reject discards; no Accept-all inside Review), generate new files in folder, and run LoRA showcase sets.

## Video editor (timeline)

### Projects, frame settings, and media management
- [x] Start a project from a video viewer's clapperboard (V1 + linked A1), empty from sidebar (1920×1080 24 fps, adopting first added video's size/rate/name, or "Add all videos in order"), from the gallery shelf / Open a project..., or from an export's `.mp4.video-project.json` snapshot.
- [x] Resizable side panels (double-click to reset) and responsive overlays below 1100 px wide work; bottom status bar shows pointer hint, refusal reasons, and export progress.
- [x] Project settings configure matching a source video, Shape presets, Size presets (480p–2160p), exact even Width/Height, Frame rate (exact NTSC rates up to 120 fps), and Background color.
- [x] Supported sources (video `.mp4`/`.mov`/`.m4v`, image `.jpg`/`.jpeg`/`.png`/`.webp`/`.bmp`, audio `.wav`/`.mp3`/`.flac`/`.aac`/`.m4a`/`.ogg`/`.opus`) preview in source monitor with `I`/`O` trim, multi-select Add/drag, scrubbing tiles, "hide used" toggle, 5-second default stills, Insert (respecting sync lock and locked tracks), and Replace (Keep speed / Fill clip 0.25×–4×, refusing dissolve loss).
- [x] Projects autosave to `<stem>-edit.video-project.json` after first edit; save conflicts offer Try again or Save as a new draft; Versions... saves/restores named versions and automatic 10-minute checkpoints (up to 30); Duplicate project and Delete project preserve source media and exports.
- [x] Missing or changed source files trigger the amber Files button, block export until resolved via "Replace with..." or "Use it as it is now", and unplayable videos offer "Make an H.264 copy" (`<stem>-h264.mp4`).

### Timeline editing, picture, animation, audio, and preview
- [x] Timeline supports drag/snap (`S`), marquee select, context menu, clip fade/volume/keyframe/dissolve handles, Slip (`Alt`+drag), Blade (`B` / `Ctrl+B`), linked video+audio Unlink/Link, and overview zoom strip.
- [x] Tracks support fold, hide, mute (overrides solo), solo, gain, reorder by dragging headers, rename, lock, remove when empty, speech marking, Sync lock, and 3 track heights.
- [x] Trim, Ripple (`T` / `Shift`+drag / `Shift+Q`/`W`), Roll (`N`), Delete, Close gap (`Shift+Delete`), gap selection, Range (`R` / `I`/`O` / `Shift`+ruler drag) with Repeat playback, and exact timecode/frames/seconds/relative time inputs (`MM:SS:FF`, `36f`, `1.5s`, `+12`/`-3`) obey sync lock, lock, and dissolve boundaries.
- [x] Copy/Cut/Paste (`Ctrl+C`/`X`/`V`) preserves linked sound and dissolves across projects in the session; Paste settings (`Ctrl+Shift+V`) selectively pastes chosen attributes; Markers (`M`, ruler click/drag, inspector Markers tab, `Shift+↑`/`↓`) snap without moving.
- [x] Clip inspector tabs (`1`–`4` with dirty dots) adjust Frame (position, scale, rotation, opacity, Fit/Fill, direct stage handles), Crop (on-picture drag), Color (manual, Auto, saved grades), Effects, Clip (times, speed, fades, Dissolve/Cut), multi-clip shared edits, and Titles (text, installed fonts with fallback, size, align, colors, outline, double-click to edit).
- [x] Keyframes work on Position, Scale, Rotation, Opacity, Volume, Bass, Mid, and Treble with Linear, Ease in, Ease out, Ease in and out, and Hold easing, and stay aligned across split/trim/retime.
- [x] Audio mixing supports overlapping same-track crossfades (Equal power / Linear), Sound EQ (Low cut, Bass, Mid, Treble, High cut) and server-rendered Noise reduction, Mix track/Master levels, Speech ducking, and live channel meters with peak/Clip reset.
- [x] Preview controls support Export's frame render, Scopes (luma waveform, RGB histogram, black/white clipping), Compare divider, Safe areas, Fit/100%/200%/Fullscreen (`F`), audio-first playback, scrubbing audio, and timeline shortcuts (`Space`, `J`/`K`/`L`, `←`/`→`, `↑`/`↓`, `Home`/`End`, `V`/`B`/`R`/`T`/`N`/`S`, `+`/`-`, `Shift+Z`, `Ctrl+A`/`A`/`Shift+A`, `Ctrl+D`, `,`/`.`, `Ctrl+Z`/`Ctrl+Shift+Z`, `Escape`).

### Timeline export
- [x] Export renders a non-overwriting MP4 with configurable filename, Part (Everything / Marked range / Selected clips), Size (Like project or 480p–2160p, long side capped at 7680 px with matching size estimate), Shape (Wide / Tall / Square), Quality (Standard / High / Small file), Sound (Limit peaks / Normalize -14 LUFS / As mixed), and optional Take over the caption (whole timeline only).
- [x] Export shows progress and Stop in the bottom bar and Activity (not notifications while running), continues after returning to the gallery, leaves no partial files when stopped/failed, announces completion with LUFS/true-peak and clipping warning (none on cancel), and writes `<export-name>.mp4.video-project.json` for whole-timeline exports.
