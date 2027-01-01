# Changelog

Notable user-facing changes to DataForge. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

Every commit bumps the patch version, so entries collect under **Unreleased** and move under a
version heading when a minor or major version is cut.

## Unreleased

### Added

- Videos can now have their audio track inspected and edited directly in the gallery without opening the multi-track video editor: the docked **Inspector** and **Focus** view display a playhead-synced interactive audio waveform scrubber under videos with sound and report **Frame rate** and audio stream details (codec, channels, sample rate, bitrate, or **None**) in **Details**, while the video quick editor stacks an audio waveform lane with fade ramps and muted state beneath the trim filmstrip and expands **Volume** into a full **Audio** tool (**Mute**, **Volume**, **Level** peak limiting / `-14 LUFS` normalization, **Fade in** / **Fade out** curves, 5-band **Equalizer** with a live response curve, and **Noise reduction**, plus **Pitch** under **Speed**) with live preview and **Hold for original** comparison.
- Studio's **Paste a story** dialog (replacing **Paste a list** / **Paste prompts...**) can now import a pasted or opened Markdown file (`.md` / `.txt`, also via drag-and-drop) with chapters (`##`), scenes (`###`), and fenced prompt blocks into Studio parts and titled prompts in a single undoable step, with a live storyboard preview and automatic `<Picture N>` / `<Video N>` / `<Audio N>` to `@mention` reference linking while continuing to accept plain paragraph lists.

### Changed

- All file-iterating jobs (including caption, check, edit, and ComfyUI jobs, as well as **Edit captions > Dry run** and **Find & replace** previews) now process files consistently in `mtime` order (oldest first, breaking ties by filename).
- **Auto-caption**, **Edit captions**, and **Verify captions** now run substantially faster without changing caption quality: jobs automatically match the vision server's parallel slots and context budget (`OPENAI_CONCURRENCY` / `OPENAI_VIDEO_CONCURRENCY`, configurable under **Settings > Vision model > Server > Concurrency**, with automatic context-limit backoff and cross-folder queuing), group files by system prompt to keep prefix caches warm, prefetch media decoding ahead of inference, and stream responses to cancel immediately and abort runaway repetition loops or oversized **Edit captions** replies early.
- Redesigned the **Restore captions** workflow: the job sheet now opens instantaneously with backup metadata, the file strip, and a **Compare diffs...** button instead of rendering every caption diff inside the narrow preview rail; **Compare diffs...** opens a wide master-detail dialog with a virtualized file list, media previews, readable **Split** and **Inline** word diffs (with a **Full JSON** toggle for JSON captions), server-backed search and status filters, single-file restore (including repairing unreadable captions and `.json` sidecar restores), and checkboxes to restore a selected subset in one undoable job.
- **Backup captions** now preserves existing files in `.backup/` by default instead of overwriting them, adding an unchecked-by-default **Overwrite existing backups** option (never remembered across runs) to replace older copies when intended.
- Standardized switches and checkboxes across the app: **Caption audio**, **Send media**, **Watermark**'s **Text** and **Image** sections, and **Review > Candidates**'s **Keep original metadata** now use checkboxes (matching options applied on submit), while Gallery **Filter**'s **Invert** and Studio's **Use in every prompt** and **Save the prompt as caption** now use switches (matching live settings that take effect immediately).
- Vision model names in the status bar and job dialogs now drop leading namespace/path segments and trailing `-GGUF` / `.gguf` markers (for example, `huihui-ai/Huihui-Muse-Glimmer-1.5-30B-abliterated-GGUF` displays as `Huihui-Muse-Glimmer-1.5-30B-abliterated`), while **Settings** continues to show the full model ID.
- Studio's reference previews now use `1:1` square thumbnails with upper-third portrait framing (keeping character heads in view across the shelf, plugged chips, slot picker, `@` autocomplete, inline mention badges, and ComfyUI reference slots) and adapt the Reference detail popover to each image's aspect ratio instead of forcing a `16:9` crop.
- Studio's prompt editors (in Prompts, Focus, empty projects, and **Added to every prompt**) now run on the CodeMirror editor without line numbers or folding gutters, adding inline syntax highlighting for `@mentions`, dialogue blocks (`<d>[English] Hello!</d>`), angle-bracket tags (`<Picture 1>`, `<Subject 1>`, `<scenetrans>`, `<First frame>`, `<lora:...>`), speaker and `[cue]` markers, structured section headers, and JSON/Ideogram prompts, inline reference thumbnail badges (with quick swap/unplug popovers), one-click **+ Plug** buttons on unplugged mentions, Ideogram color/box/choice widgets, and `Ctrl+F` find/replace while keeping Studio's unified undo and keyboard shortcuts.
- The status bar now reports **Vision offline**, **No model loaded**, or **Vision error** instead of showing the configured settings/environment model name whenever the vision server is unreachable, errors, or has no model loaded (including unloaded router/catalog servers), and Vision server, ComfyUI, and training integration status now syncs globally over server events with immediate refreshes when saving settings or testing connections.
- **Run ComfyUI workflow**, **LoRA showcase**, **Generative fill**, and **Studio** now follow ComfyUI's live sampling step count over WebSocket—including multi-pass workflows—to show combined step progress (`Step X of Y` inside the active progress bar) and accurate remaining-time estimates from the first item without resetting between passes or creeping upward mid-item. The collapsible **ComfyUI output** log panel on Activity job cards has been removed now that live step progress is shown directly.
- Reworked the **Move** and **Copy** dialog into a two-pane folder browser with **Favorites**, **Recent**, and **Locations** (home and drives) on the left, clickable breadcrumbs and subfolders on the right, an inline **New folder** bar, and a live destination summary beside **Move here** / **Copy here**—open the folder you want and confirm, without separate selection vs. navigation rows.
- Redesigned the status bar's hardware usage popover to match **Settings > About > Performance**, grouping GPU/VRAM and CPU/RAM into live metric tiles with device names, temperature and power readings, working warning and danger highlights, and a full-width **All details** link.
- Improved gallery, inspector, overlay, and training status ergonomics: overflowing gallery shelves now show directional fade masks and scroll chevrons without capturing vertical page scrolling; the docked inspector scrolls long captions and Ideogram JSON inside the editor so save status, word counts, and **Next** stay in view; narrow-window overlays for the library inspector and video editor **Media** / **Inspector** drawers dim the background cleanly (with in-panel close buttons in the video editor); and **Activity > Training** now reports unreachable trainers instead of saying no training is running.

### Removed

- Removed the **Preserve thinking** switch from **Auto-caption**, **Verify captions**, and **Edit captions**; all vision jobs send single-turn prompts, so the toggle had no effect (existing saved workflows continue to work).

### Fixed

- Fixed videos occasionally showing a false **Not loading** warning after 15 seconds while playing normally (when metadata loaded before the stall timer effect ran or after a slow load recovered).
- Eliminated noticeable input lag when clicking gallery items or paging with **Previous** / **Next** by keeping viewer selection out of the folder-wide gallery session and avoiding redundant grid re-renders and caption-vocabulary rebuilds.

### Fixed

- Vision server status no longer flaps to **Vision offline** / **The server did not answer** on transient probe timeouts, idle Windows `localhost` checks, or while vision jobs and dry runs are busy; opening a job dialog while offline now rechecks immediately and includes an inline **Retry** action.
- Refreshing Studio, the video editor, or another non-gallery route (such as **Review**, **Statistics**, or **Instructions**) no longer briefly flashes the gallery before showing the active workspace.
- Studio's live ComfyUI step counter no longer resets back to **Starting...** between slow sampling steps during multi-prompt renders or when a step arrives before the render status poll finishes, and multi-prompt Studio render jobs now also show live step progress and remaining-time estimates in **Activity** and the status bar.
- Fixed several workspace and editor interactions: `Ctrl+Z` inside the quick image, video, and audio editors now undoes only the active media edit instead of an earlier gallery move or delete; `Escape` closes the inspector overlay on narrow windows and reverts refused text or numeric fields in **Settings** without closing the dialog; long caption save errors wrap cleanly inside the caption box so **Retry** stays visible; reversible caption jobs keep their **Undo** button on completion toasts and in **Activity > Notifications**; switching between **System prompt** and **Caption rules** in **Instructions** preserves both drafts without prompting to discard; Studio part headings omit **Render** for prompts whose workflow preset is missing; and collapsed video editor timeline tracks center clip labels cleanly inside their borders.
- Fixed folder-state, review-count, statistics, and instructions validation issues: navigating to a missing folder no longer adds it to **Recent**, shows **Folder unavailable** instead of **Empty folder**, and disables folder-scoped tabs and actions; the **Review** tab badge and **Candidates** queue count include orphaned staged candidates immediately on load; **Statistics > Words used most** counts only prose from Ideogram JSON captions instead of bounding-box coordinates or hex color codes; and **Instructions** no longer displays **Valid Markdown** / **Valid YAML** for invalid unsaved drafts or load errors.
- The **Review** sidebar scope bar now shows selected or filtered files out of the folder's total files instead of dropping to `of 0` when no findings lie outside the current scope.
- Active jobs on the open folder no longer trigger repeated background folder refreshes or briefly flash the top-bar refresh indicator; automatic folder refreshes now pause while a job runs (while manual **Refresh folder** remains available) and run once when it finishes, and background folder syncs stay quiet while explicit or navigation reloads wait briefly before showing the indicator.

## 0.23.0 - 2026-12-29

### Added

- ComfyUI presets can take image, video, and audio references. Title a loader `DataForge Image 1`, `DataForge Video 1`, `DataForge Audio 1`, or any name of your own, and **Run ComfyUI workflow** shows a slot to choose its file; empty slots keep their place and are left out of the run. ComfyUI's own `LoadVideo` now also works as the source loader.
- **Studio** in the sidebar is a new workspace for stories made of many prompts, rendered with ComfyUI. Images, videos, and sounds from the folder stand along the top as references; drag them onto a prompt or name them with `@`. Prompts are sorted into parts, share the settings of a ComfyUI workflow, or of several, and get fields of their own for the settings you choose. **Render** renders only what is new, changed, or failed. Every render adds a take without replacing one, and a prompt says what has changed since its take. **Focus** shows one prompt large, compares two takes side by side, keeps a take's seed, brings its prompt back, or makes it a reference. **Story** shows the takes in order, to rearrange by dragging and to play through. **Make a video project** opens them in the video editor, one after the other, with a marker for each part. Projects save themselves and are listed on the gallery's shelf. See the [Studio guide](docs/studio/index.md), or open `studio_project` in `sample_media/`.

### Changed

- The gallery snowfall is subtler, with smaller snowflakes that build into snowy dunes along the bottom edge before occasional gusts sweep both the falling snow and the dune crests away.
- The anvil buddy is now made of blue-tinted steel, also in the browser tab, and has 38 animations, most of them longer than before. It joins in while jobs run, and plays scenes of its own on the loading screen, in empty folders, empty **Statistics**, empty Studio projects, and Studio prompts that are not rendered yet, in **Activity**, and when you clear a review queue. Press it several times in a row, or rest the pointer on it.
- Opening large folders, syncing live updates, and previewing job plans are substantially faster: folders stay cached in live snapshots synced by revision deltas, job plans run on the server with instant previews on large selections, and **Auto-adjust** analysis runs in background worker processes so the UI stays responsive.
- **Activity** shows active jobs, video exports, and external training runs together in one live list with shared progress updates.
- Numbers can be dragged sideways to change them quickly, wherever a drag makes sense: the inputs of a ComfyUI preset, Studio's settings, and in the video editor and the quick editors every value beside a slider, clip times, speed, position, crop, and size. `Shift` is ten times faster, `Alt` ten times slower, `Escape` takes the drag back, and one drag is one step to undo. The values beside sliders in the quick editors can now be typed too, which replaces the separate **Rate** field. All numbers are aligned right and accept a decimal comma.
- The video editor switches between **Timeline** and **Source** with tabs beside the project's name, like the gallery and Studio. **Source** can be opened before a file is picked.

### Fixed

- File changes across edits, renames, moves, copies, imports, caption saves, candidate staging and acceptance, splits, watermarks, GIF conversions, and video editor exports/saves are now crash-safe: if DataForge stops mid-write, unfinished work settles cleanly on restart or when the folder is opened without damaging originals or leaving stray files behind.
- `Ctrl+Enter` runs a job with the number you are still typing, instead of the one before it.
- Video editor exports now match preview behavior when clip fade-ins and fade-outs overlap (using the lower level for both picture and sound), export size presets and file-size estimates in the export dialog cap at 7680 px to match actual exports, and **Edit captions**, **Backup captions**, and **Restore captions** plans count shared-stem captions once to match what runs.
- **Crop and size** in the image and video editors no longer bounces **Long side** back to **Keep** on frames 1024 px or smaller (it picks the largest smaller preset and disables presets that would not shrink the frame, or disables **Long side** when the frame is already 512 px or smaller), keeps a chosen **Long side** pinned as you change the crop or aspect ratio, stays in **Scale** on bucket-sized frames and **Output** pixel edits, and lands video outputs on exact even dimensions instead of rounding two pixels short.

## 0.22.0 - 2026-12-26

### Added

- Pixel-art snow falls behind the gallery and slowly piles up along its bottom edge. It stays off while your system asks for less motion, and **Settings > Appearance > Gallery > Show snowfall** turns it off for good.

### Changed

- Rebuilt the video editor to match the rest of DataForge. The inspector has tabs and the full height, the picture keeps its size, and hints, refusals, and export progress sit in one bar at the bottom. You can now work right where things are: drag fades, volume, keyframes, and dissolves on the clips, move, size, turn, and crop on the picture, click a gap to close it, right-click for a clip's actions, and add several files at once in the order you pick them. New are a strip that shows the whole project, backward and faster playback (`J` `K` `L`), **Repeat**, 100% and 200% zoom, three track heights, and a level meter beside the tracks. The **Ripple** and **Roll** tools became the **Edges** switch, projects open from the menu beside the project's name, and an export is named like its project.

### Fixed

- Updated the web-server, caption-rule, and system-prompt libraries to close known security holes, including Windows static-file path handling and crafted `.captionrules` or `.sysprompt` files that could stall the server while parsing.
- Replacing a still that has keyframes with a video that has sound no longer leaves a project that cannot be saved, and neither does trimming a clip to its shortest length.
- Changing or removing a dissolve, and duplicating clips, no longer touches locked tracks in the video editor.
- Hardened the local server against cross-site browser access, credential leaks across changed or redirected service URLs, path escapes in presets, projects, rename journals, and external training tools, and malformed media, metadata, YAML, or model template files.
- Fixed video and media editor rendering and recovery bugs: balanced keyframe expressions now support up to 200 keyframes, adjusted image layers preserve transparency and accurate sharpening, animated scale avoids frame-size mismatches, rotated MP4/MOV clips display upright, audio-only projects export and preview cleanly, and failed first-time edits no longer leave orphaned `.bak` files behind.
- Fixed job queue, caption, and batch-operation issues: deleting a running job preserves per-folder serialization, cancelling a queued workflow step cancels later steps in that run, centered edge watermarks align in their exact spots, restoring `.json` caption backups removes shadowing `.txt` files, and unmounted external drives on Linux and macOS keep their starred files.

## 0.21.0 - 2026-12-24

### Added

- The start and dev launchers greet you with the anvil buddy, in color, above their startup steps.
- The loss graph of an external training job marks the lowest loss so far with a green dot.
- ComfyUI workflow maps show Spectrum nodes (MiniMax H3 and MOSS-Image) as a box between the LoRAs and the pass they speed up. Its tooltip lists the blend, degree, window, flex window, warmup steps, and tail steps. A Spectrum node that is switched off is drawn dimmed and marked **Off**.
- Animated WebP files, such as ComfyUI's animated WebP output, can be stepped through frame by frame, have a frame saved, and be converted to MP4 in the viewer, as GIFs can. **Watermark** keeps them animated, with their frame timing, loop count, transparency and metadata. The editor, **Resize**, **Auto-adjust** and generative fill now refuse or skip them instead of saving only the first frame, and **Check quality** points to **Convert to MP4**.
- Paste any folder path into **Quick actions** (`Ctrl+P`) to jump directly to that folder, filter the gallery by exact size, aspect ratio, or file extension by clicking dots, bars, or format segments in **Statistics**, hold `Space` in **Candidates** review to flip between the current picture and the result at full width, and pick `49f` / `81f` / `121f` trainer frame counts in the video trimmer or `512`–`1536` long-side bucket sizes in the image and video editors.
- Boxes, colors, `type`, and `medium` of an Ideogram caption can be changed beside their text: a small picture opens the box on the image, a swatch opens a picker with the colors of the picture itself, and dragging a number of a box changes it.
- **Watermark** places the text and the PNG in any of nine places, and its preview shows them at their real size.
- **Set captions** with an empty caption and permission to overwrite clears the captions in scope.

### Changed

- Rebuilt the image, video, and audio editors around a tool rail (`1`–`7`), a centered stage with **Undo**, **Redo**, and **Hold for original**, one settings panel per tool, and a footer that says what **Apply** (`Ctrl+Enter`) writes, with a chip for every change. **Color** draws its levels and curves over the live histogram, **Effects** shows each look on your picture, and masks are drawn straight on it. In **Focus** view the boxes of an Ideogram caption move and resize the same way.
- **Caption issues**, **Duplicates**, **Quality**, and **Candidates** share one **Review** tab: a queue on the left, the picture or comparison in the middle (**Slider**, **Side by side**, or **Flip** for candidates), and the decisions on the right, with the same keys everywhere (`Ctrl+Enter`, `Ctrl+Backspace`, `1`–`9`, `Space` to flip). A key held or pressed twice no longer decides the next file too.
- One **Job sheet** replaces the 19 job dialogs: find the job on the left, switch between **Selected**, **In view**, and **Whole folder**, and see **What will happen** before you start it with `Ctrl+Enter`. It opens on the job you ran last. The **Workflows** editor sets up each step in place, and starting a workflow first says how many files each step would take.
- Rebuilt the gallery and inspector: a search that is always open, one **Filter** panel with ranges, a picture size slider, a strip that shows the captions and findings of the whole folder at a glance and jumps where you click, one shelf for subfolders, video projects, and models, and a picture-first overview for folders that hold only folders. The inspector and the full-size **Focus** view share one caption box and finding cards.
- Rebuilt the frame around the gallery: a top bar with the folder path, tabs for **Files**, **Review**, **Statistics**, and **Instructions** that have their own addresses, **Quick actions**, **Activity**, and **Run job**; a sidebar you can hide (`Ctrl+B`) that shows how many files each folder holds and how far it is captioned; and a status bar with the running job, the connected services, and the hardware load. **Activity** holds **Jobs**, **Training**, and **Notifications**, and its badge counts the job and export results you have not seen, not your own actions.
- Controls, menus, tooltips, empty screens, and dialogs share one plainer style, and dialogs open from the bottom on narrow screens.
- New neutral grays with an azure accent, new typefaces, icons drawn sharp at every size and display scaling, compact controls with roomier targets on touch screens, and shorter transitions without bounce, glow, or blur. The video editor keeps its colors and layout.
- **Settings** apply at once: there is no **Save** any more, a value DataForge refuses stays in its field with the reason, and a search finds any setting by its name. AI-Toolkit and Fizgig moved to **Integrations > Training**.
- **Copy** and **Move** share one dialog that walks your folders with the arrow keys, counts their files, and can make a new folder on the spot. The delete question shows the files it is about.
- A file's ComfyUI workflow opens with its map beside the details. Pointing at a box or a section lights up everything that feeds it or that it feeds.
- **Quick actions** lists everything on one line each and leads with what you used last; its last row searches the files for what you typed.
- `Ctrl+F` opens the same find and replace bar in every caption, prompt, and rules editor.
- The formatting buttons of the system prompt show what the text at the cursor already is and take it off again, and **Link** no longer asks for the address in a browser dialog.
- DataForge uses FFmpeg 9.0 instead of 7.1. Setup on Windows x64 installs FFmpeg 9.0.2 in place of 7.1.1, which has known flaws that a crafted video file can exploit. On Linux, macOS, and Windows on ARM, the FFmpeg bundled with the backend packages is a 9.0 build, used when no 9.0 build is on PATH. A 7.1 build on PATH is no longer used; run setup or update again to switch.
- Auto-caption, Verify captions, and Edit captions with **Send media** send more detail by default: images at up to 2 MP instead of 1.5 MP, and video frames at up to 1 MP instead of 0.5 MP, falling to 0.25 MP by 15 seconds. They look only at a video's first 15 seconds, the part its audio already covered, instead of spreading frames across the whole clip. Budgets saved in **Settings > Vision model > Media input** are kept.
- DataForge runs on Python 3.14 instead of 3.13, which now gets only security fixes and no new Windows builds. Windows setup installs Python 3.14.11 and rebuilds the backend environment. On Linux and macOS, install any final Python 3.14 release and run setup again.
- The sidebar anvil buddy perks up when you point at it, and blinks briefly every so often between its longer plays.
- Stopping an AI-Toolkit or Fizgig training run from **Activity > Training** now asks for confirmation first and says whether a checkpoint will be saved.
- Faster startup, gallery browsing, and duplicate detection: the video editor and dialogs load on demand, scrolling prioritizes on-screen thumbnails over off-screen overscan rows, paging through the inspector avoids rebuilding unchanged folder listings, and duplicate grouping and review scale smoothly on large folders.

### Removed

- The gallery search no longer matches subfolder names, and its button for searching captions only is gone. It always matches captions and file names.

### Fixed

- Pressing `Escape` twice in the video editor no longer makes the editor vanish while the app still waits for it, and clicking the timeline after typing a time or a title gives `Space`, `Delete`, and the other editor keys back to the timeline. In the image, video, and audio editors, the tool keys `1`–`7` keep working after a slider was used.
- **Resize** and the workflow run dialog count an edited file from its original, as the job does, so they no longer announce the wrong number of files. Picking a bar or a word in **Statistics** replaces the filters and search in use instead of adding to them, and closing the editor opened from **Quality** review returns to that review.
- Deleting on a network share or a USB stick on Windows, which have no Recycle Bin, says beforehand that it cannot be undone. Before, it offered an **Undo** that could not work.
- Clicking **Review** or **Compare** on a finding now focuses the selected file immediately when opening the **Review** tab, including from the **Starred** gallery (which opens the file's parent folder directly on **Review**).
- Opening or closing the inspector keeps the file you inspect where it was in the gallery. Before, closing it far down a folder jumped the gallery to the top, and on small cards opening it scrolled the file out of view.
- Uncompressed TIFFs stored turned a quarter, such as some scans and camera exports, show the right way up in the gallery and viewer. Before, their pixels came out scrambled, and saving an edit of one wrote the scrambled picture back.
- ComfyUI workflow details no longer credit a pass with a model and LoRAs it only takes the text encoder from, such as an upscale subgraph that loads its own model, so the pass, the shared settings and the workflow map list only what it uses. The map also no longer draws lines through a switch's unselected input, such as from the base pass straight to the output when an upscale pass is switched on.
- **Watermark** on videos, GIFs, and animated WebP files keeps apostrophes and punctuation such as commas, brackets, and semicolons in the text instead of dropping them or failing the encode.
- **Settings** connection tests no longer send a saved Vision model API key to a different server address when the URL is changed, and the caption issue resolver no longer lets an unreadable caption be overwritten with an empty one.
- Leaving or switching away from a video editor project no longer lets an in-flight autosave stamp onto another project or write back changes after exiting without saving or deleting the draft, and an unexpected UI render error now shows a recovery screen instead of a blank page.
- Clicking **Keep** in Quality review now immediately clears the file's quality badge and findings in the gallery and inspector, and Quality review supports `E` to edit, `Ctrl+Z` / `Ctrl+Shift+Z` to undo or redo edits, `Ctrl+Enter` to apply edits, and zoom keys (`+`, `-`, `1`, `0`).
- Zoom keys (`+`, `-`, `1`, `0`) in the inspector no longer zoom hidden images behind open dialogs or hijack the video editor's `+`/`-` timeline zoom shortcuts, and pruning training samples while a sample lightbox is open no longer leaves the **Activity** panel unresponsive.
- Turning an image 90° or 270° in the editor now applies named crop aspect ratios and **Flip horizontal** / **Flip vertical** along the visible picture axes instead of the unrotated axes.
- The video editor preview now releases WebGL contexts and cached title images when clips change and resumes suspended browser audio contexts so playback sound and the mix meter recover cleanly.
- Automation dialogs now stay open until the server accepts the run (preserving typed prompts and settings if starting fails), starring files in another tab updates open folder views and starred folder mosaics, navigating from a closing drawer no longer snaps the new folder back to the previous scroll position, and dropping files while busy or in Starred view no longer navigates the browser tab away.
- Transparent PNG and WebP thumbnails keep their alpha channel instead of baking onto a dark gray background, so transparent assets display cleanly in Light theme.
- Improved keyboard access (per-file job results, ComfyUI output disclosures, sidebar folder actions, blur/mask overlays, and Markdown toolbar buttons), strengthened Light-theme syntax and star contrast for WCAG AA legibility, kept recent jobs searchable alongside visited/favorite folders in Quick actions (plus Starred selection commands and settings keywords), and brought documentation and the shortcut list back in sync with the app.
- Additional correctness fixes across the gallery, editors, jobs, and backend: `Delete`/`Backspace` inside the docked inspector no longer triggers bulk selection delete, batch delete/move preserves inspector navigation, combined media-type and caption filters no longer show misleading all-captioned empty states, audio edit previews recover from errors and avoid replaying stale proxies, video editor `rippleDelete` preserves outgoing transitions, speeding up keyframed clips deduplicates colliding timestamps, `Escape` in project/marker name fields discards instead of committing, editing a folder note can clear it to empty, ComfyUI live logs show for running showcases without polling queued jobs, and backend fixes prevent worker crashes on deleted jobs, `.comfy-tmp` leaks, unbalanced-brace JSON verdict parse failures, mojibake in reference-caption prompts, unquoted AI-Toolkit job IDs, and unpruned ADTS `.m4a` playback proxies.

## 0.20.0 - 2026-12-17

### Added

- Middle-clicking a folder in the path bar opens it in a new tab, as it already did in the sidebar and the folder grid. This works on each folder in the path and on the folders and drives its menus list.

### Changed

- DataForge has a new mascot, the pixel-art anvil buddy. In the sidebar it reacts when you click it, and now and then it blinks, hops, dances, winks, hums a tune, has an idea or dozes off. The automation jobs button and drawer show a line-drawn anvil buddy in place of the robot, which looks around and hops from side to side while jobs run. While jobs run, the browser tab's icon turns into a glowing anvil buddy, so a background tab shows that work is in progress.

### Fixed

- Editing an image keeps its metadata: a PNG keeps its ComfyUI prompt and workflow and any other text, and JPEG, PNG and WebP files keep their EXIF, XMP and comments. **Watermark** copies keep them too. Only the orientation tag is dropped, since the edited image is saved upright, and a file you ran **Strip metadata** on stays stripped through later edits.
- Applying an edit to a large PNG no longer takes a long time: cropping a 25-megapixel PNG takes about 2 seconds instead of 15. The same speedup applies to **Watermark** on PNGs. The pixels are identical, and files come out a few percent larger.

## 0.19.0 - 2026-12-16

### Added

- **Set captions** and **Auto-caption** can write Ideogram 4 JSON captions, for Ideogram 4.0, 4.5 and 4.6: set **Format** to **Ideogram 4**. New captions are `.json` files. **Set captions** puts the text into `high_level_description` and keeps the rest of the JSON, adding an empty `compositional_deconstruction` where it is missing. **Auto-caption** has the model fill every empty field of a photograph's caption: the description, the background and elements with bounding boxes, and the photo style (`aesthetics`, `lighting`, `photo`, `medium`), without colour palettes. An existing description, style or layout is kept, and videos are skipped.
- Caption jobs keep Ideogram captions intact. A caption that is a JSON object with `high_level_description` keeps its JSON in every job: **Edit captions** rewrites its text fields and keeps its keys, boxes and palettes as written; **Find & replace** replaces only text and adds a prefix or suffix to the description; **Verify captions** and **Lint captions** check its text by field rather than its JSON; and **Auto-caption** and **Set captions** with **Format** set to **Prose** fill its description.
- The caption editor helps with Ideogram captions and Ideogram 4.6 edit instructions (`instruction_caption`). A note names what Ideogram would read differently: missing required fields, keys out of order, `photo` beside `art_style`, palettes that are too long or not `#RRGGBB`, elements without a valid `type`, `desc`, `text` or `bbox`, instruction entries with a `type` Ideogram does not know in their list, and prompts past Ideogram's 10,000 characters. Each colour shows a swatch, and typing a quote or pressing `Ctrl+Space` completes Ideogram's keys and values. Cards show only the description or instruction, and the JSON editor can fold objects and lists.
- An Ideogram caption's bounding boxes are drawn over its image, each in its own colour and numbered like its elements, with a matching chip in front of each element in the editor. While the cursor is in an element, its box stands out and the others fade. **Show bounding boxes** in **Settings > Appearance > Editor** turns them off.
- The **Prompt** in the ComfyUI dialogs edits JSON prompts like the caption editor, with the same Ideogram help. **Save as caption** keeps a JSON prompt as a `.json` caption, and the workflow map and showcase items name an Ideogram prompt by its description or instruction. The **ComfyUI workflow** dialog shows JSON prompts laid out and highlighted, and each prompt has its own copy button.
- When a caption changed elsewhere while you were editing it, the inspector shows a word diff of your text against the file before you choose **Reload** or **Overwrite**.
- The crop tool takes exact width and height in pixels.
- **Run ComfyUI workflow** in **Edit** mode replaces `{caption}` in the prompt with each file's caption, so one prompt can carry every file's own description.
- In the inspector, `E` opens the editor, `F2` renames the file, `C` saves a frame from a video or GIF, and `F` expands the media view or docks it again.
- Image, video and audio edits can be stepped back and forward with `Ctrl+Z` and `Ctrl+Shift+Z` before you apply them; a slider drag counts as one step.
- Images zoom with the mouse wheel around the pointer and pan by dragging, and in the inspector and the Fill tool with `+`/`-`, `1` for 100% and `0` to fit; a badge shows the zoom level.
- `Ctrl+Z` in the gallery undoes the session's latest delete or move, even after its notice has gone; Undo also stays on the notification history row until used.
- Finished caption jobs offer **Undo** on their card in the Jobs drawer, beside **Delete**.
- When a job's files failed, the progress strip offers **Retry N failed**, without opening the Jobs drawer.
- Folder cards preview four of the folder's images and videos: the oldest created, or with **Folder mosaic** in **Settings > Appearance > Gallery**, the newest created or only the starred ones, latest starred first.
- Quick actions matches a command by the starts of its words (`acap` finds **Auto-caption**) and can switch the view and sort, show statistics, open the Jobs drawer, toggle the folder sidebar, and open any Settings page. When nothing matches, it offers to search the gallery for what you typed.
- Resolving duplicates on a drive with a Recycle Bin offers **Undo**.
- The duplicate resolver shows each copy's caption, and the number keys pick the keeper; `Ctrl+Enter` resolves the group and the arrow keys step between groups, as in the other review queues.
- The issue resolver counts the issues you resolved, and closing it says how many are still open.
- Job cards in the Jobs drawer name the settings the job ran with, and **Run again** reopens its dialog with them on the current scope.
- A workflow step can be set to **Continue** when some of its files fail, and a run that stopped can resume from the step that stopped it with **Resume from step N**.
- Job dialogs estimate how long a run will take from past runs, and **Resize**, **Trim to length**, and **Set captions** say what they would do to the files in scope.
- Job notifications offer the next step: **Review N issues**, **Retry N failed**, or **Show job**, which opens the Jobs drawer on the job's card.
- **Auto-caption** and **Lint captions** open **Folder instructions** from their dialog when no system prompt or caption rules apply.
- Star files to find them again: **Star** on a card's actions bar (on by default; untick it in **Settings > Appearance > Gallery**), the star in the inspector, or `S` stars a file, and its card wears a **Starred** badge. **Starred** in the sidebar gathers starred files from every folder, with **Show in folder** to open one where it lives. A **Starred** filter and a **Date starred** sort work in every folder, and selection mode stars or unstars many files at once.
- The inspector shows a file's caption findings in a card above the caption label, with the phrases they flag marked in the text, so a review pass with `I` needs no extra dialog. **Resolve**, or `R`, saves the caption and clears its findings. The focus view also counts the uncaptioned files and files with issues left in view.

### Changed

- Error notices stay until you dismiss them, instead of fading after a few seconds.
- A file's quality findings show in a card above the caption label in the inspector, with **Review** and **Keep**, instead of a header button. The caption's **Resolve** button, which opens the issue resolver, is now **Review** on the caption-issue card.
- The editor's **Crop** and **Size** tools are one **Crop & size** tool, so the frame and the saved size are set in one place. Its aspect starts at **Original**, listed first, which keeps the frame and the typed crop sides in the file's shape until you pick another aspect.
- The editor's **Aspect** is a dropdown instead of a row of buttons.
- **Speed** in the video and audio edit panels is typed, any rate from 0.25x to 4x in hundredths, as in the video editor, instead of picked from presets.
- The edit footer shows what Apply writes as one row of pills: the size (with megapixels) and length, with the original crossed out before a changed value and the pill tinted, then a pill for each other change, led by the icon of the tool that made it.
- **Run ComfyUI workflow** remembers a generation's seed and its start file, so the next run of the same preset starts where the last one left off. A start file is offered again only while it is still in the open folder.
- The **Jobs** robot turns red when a job failed and amber when a job finished with warnings since you last opened the drawer, like the notifications bell.
- While notifications are unread, the bell sways gently every few seconds, its clapper swinging after it, until you open the list. Hovering the DataForge name winds the hammer up and strikes sparks.
- **Hide hidden folders** in **Settings** is now **Show hidden folders**, ticked to list them. In selection mode, **Star**, **Copy**, **Move** and **Delete** are icon buttons, as is **Clear filters** beside the active filters, and **Settings** sits below **Starred** in the sidebar.

### Fixed

- **Retry N failed** reopens the job's dialog with the settings the job ran with, including a workflow step's own, instead of the folder's last-used settings.
- The editor's tools fit narrow views such as the quality review: their controls wrap to a second row instead of running off the edge.
- `Ctrl+Enter` while editing a file applies the edit, instead of leaving it for the next file and asking to discard the changes.
- **Auto-caption** shows **Failed** with the reason when the model's replies were too short or not in the requested format, instead of **Completed** with a green check while no caption was written.
- Generative fill finds model files in a ComfyUI subfolder whether the setting separates folders with `/` or `\`. Before, a Fill model, text encoder, VAE or Turbo LoRA named with the other slash made its preset unavailable.
- **Restore captions** shows only the lines of a JSON caption that differ from its backup, instead of the whole caption, and every caption comparison sets a JSON caption in a monospace font, as in the editor. Caption comparisons also mark just the changed words in long captions of several lines, instead of striking out the whole caption and adding it back.
- Caption comparisons of several lines show an added or removed line as the whole line, rather than from the middle of one line into the next, and a line changed in its old and new text side by side. A line break that a change removes or adds is marked with ↵.
- The **ComfyUI workflow** dialog shows a prompt or setting that reaches the sampler through a switch, taken from the side the switch selects. In **Edit** mode, **Run ComfyUI workflow** shows the seed the preset runs with in an empty **Seed** field, instead of "Preset's own".
- Stopping or restarting DataForge with tabs open no longer waits two seconds for their connections to time out, and no longer logs an error for them.

## 0.18.0 - 2026-12-09

### Added

- Every **Files** filter can be inverted. **Invert** in the **Files** heading of the filter menu turns **Edited**, **Watermarked**, **Duplicates**, **Quality** and **Candidates** into the files they leave out, such as **Unedited** or **Not watermarked**, with their counts. With a filter already chosen, **Invert** flips it in one click. The inverted filters are in Quick actions too.
- A **Watermarked** filter under **Files** shows only files with a copy in their folder's `watermarked` folder.
- **Watermark** can tile the text and the image watermark across the whole picture: choose **Tiled** beside either one's **Position** frame. Each row of repeats starts a little further along than the row above, and **Size** and **Opacity** still apply. Videos and GIFs are tiled the same way as images.
- The backend keeps its log in `logs/backend.log` in the data folder, and `logs/crash.log` records what every thread was doing if it crashes, so a failure can be traced after its console window is gone.

### Changed

- **Auto-caption**, **Verify captions**, and **Edit captions** replace **Mode** and **Reasoning effort** with a single **Thinking** row that offers only what the loaded model supports, such as **Off** and **On** for Gemma 4 or **None** to **Max** for Inkling 2. Each starts at the strongest choice the model offers. Gemma 4 now actually thinks with **On**. The sampling profiles in Settings are now called **Thinking** and **Thinking off**.
- The Auto wand and **Auto-adjust** look more natural. When they find a face, the face sets the exposure: a well-lit face in a dark scene is no longer brightened and flattened, and a backlit face is lifted. Flat or hazy pictures get deeper blacks, clean whites, and more contrast, and dull colors are livened up. Vivid clothing, such as a red dress, keeps its color; only orange skin is toned down. Skin no longer turns pale or clipped, bright, airy pictures are no longer darkened, and candlelight, sunsets, and neon keep their color.
- **Auto-adjust**, **Resize**, **Trim to length**, **Split into clips**, **Watermark**, **Check quality**, and **Find duplicates** take turns: only a few run at once across all folders, two or one per eight processor threads, and the rest wait as queued. Other jobs never wait for them.
- The backend console shows only warnings and errors by default, so it no longer logs every request and health check. Set `DATAFORGE_LOG_LEVEL=INFO` for the previous output.
- The default vision model id is now `Qwen/Qwen4-35B-A3B`, and [Configuration](docs/configuration.md#tested-models) recommends Qwen4 35B A3B, with an uncensored community variant. Qwen3.8 27B stays the recommended dense model. A model id saved in Settings is kept.
- Each folder remembers its own filters, like its sort: media type, caption status, **Files**, and ranges. A folder you are checking for **Duplicates** opens with that filter again, and opening another folder no longer carries your filters over. The search still does.

### Removed

- Background tagging. **Settings > Tagging** and its vocabulary, tags on large cards and in the viewer, tag search, the tag cloud in statistics, and the sidebar and header markers for a folder being tagged are gone. Setup no longer installs the tagger or its model, so `-SkipTagging` and `--skip-tagging` are gone too. The feature is kept on the `feature/auto-tagging` branch.
- **LoRA training**. Its dialog, the training templates and template editor, and its job history are gone; start runs in AI-Toolkit or Fizgig, and the jobs drawer still follows and stops them, with their samples and loss. **LoRA showcase** no longer offers **Every save of** a recent training run, or warns that a LoRA was trained on the folder. The feature is kept on the `feature/train-lora` branch.

### Fixed

- A backend that stopped while saving an edit, such as during **Auto-adjust**, **Resize** or **Strip metadata**, could make the next edit of that file throw away its original. The interrupted edit is now finished at the next start or edit, and the original is kept. A **Rename** cut off the same way gives every file its old name back.
- Caption jobs that failed or were cut off by a crash could not be undone, because their undo was only saved when they finished. Every caption rewrite is now recorded before it happens, so **Undo** works however the job ended, and **Auto-caption** and **Restore captions** can now be undone too.
- When the backend stopped answering without closing its connection, the app waited forever instead of showing **Backend unreachable**. It now shows it within about 20 seconds.
- A job dialog opened while the backend was restarting showed the default settings instead of the folder's saved ones, and starting the job saved those defaults over them. The dialog now stays closed and an error says the settings could not be loaded.

## 0.17.0 - 2026-12-03

### Added

- JSON captions, such as Ideogram 4 or MOSS-Image JSON prompts. A `<stem>.json` file beside the media is now its caption when there is no `.txt`, and moves, copies, renames, deletes, and backs up with it. A JSON caption, from a `.json` file or a `.txt` that starts with `{`, opens in a JSON editor with syntax highlighting, matched brackets, and a note saying where invalid JSON breaks. **LoRA training** reads `.json` captions when a folder has only those, and refuses a folder that mixes `.txt` and `.json` captions.
- **Verify captions** and **Edit captions** have a **System prompt** menu beside **Saved**. **Before** or **After** adds the folder's system prompt, its own or a parent's, before or after the instruction, so the model works from the same caption guidelines as Auto-caption. The menu names the file used; when the folder has none, the button shows a warning and nothing is added. Workflow steps keep the choice too. While such a job runs, the system prompt it reads cannot be edited, as with Auto-caption.
- **Restore captions from backup** has a **Restore** button on each caption in its list, which restores just that caption at once and takes it off the list. A caption edited since the dialog opened is left alone, and the list compares again.
- The jobs drawer follows [Fizgig](docs/fizgig.md) training runs, in a section of their own beside AI-Toolkit's: status, stage, step and epoch, loss, time remaining, and the latest samples. **Stop** saves a checkpoint first, and takes a queued run off Fizgig's queue. Connect Fizgig under **Settings > Integrations**.
- Running AI-Toolkit and Fizgig jobs in the jobs drawer show a small loss graph below their progress bar; hover it to read a step's loss.
- **Run ComfyUI workflow** can make new files with a preset that loads an image or video, such as an image-to-video workflow. Choose **Edit** or **Generate**, and start it with **Start workflow**. When generating, pick a **Start image** (or video) from the folder by its thumbnail, or leave it empty to run the workflow without its loader where it can. The dialog remembers the choice for each preset. **Generate with this workflow...** in the **ComfyUI workflow** dialog now also works for outputs whose workflow loads a file, and takes a start file the same way.
- **Check quality** flags images and videos that would train a LoRA badly, at the resolution, frame rate and clip lengths you train with. It catches files AI-Toolkit skips or cannot read, too-small or extreme-aspect files, soft or upscaled, blurred, noisy, over-compressed or posterized pictures, letterbox bars, poor exposure, transparency, colour profiles and HDR, and in videos scene cuts, frozen or repeated frames, fades, flicker, interlacing, low or variable frame rates, and clips too short or too long. Flagged files carry a **Quality** badge and their own **Quality** filter. **Review > Quality findings** steps through them one at a time with every finding explained: **Keep** a file to clear its findings, **Delete** it, or fix it right there with the viewer's **Edit** tools. An applied edit is checked again at once. The review also opens from the jobs drawer, Quick actions, the file viewer and a card action. Findings clear themselves once the file changes.
- **Resize** has a **Resize** choice: **Only larger media** (the default) shrinks files above the megapixel size, **Only smaller media** enlarges files below it, and **Both larger and smaller media** brings every file to it. Files the choice skips are still trimmed to the pixel grid, and a file an earlier run already shrank or enlarged keeps that size. Images now shrink with gamma-correct resampling, so fine bright detail no longer darkens.

### Changed

- Tagging no longer sends anonymous usage data to Ultralytics, and keeps its downloaded CLIP model with its other models instead of in a `weights` folder in the project root.
- The PowerShell and shell launchers moved into `scripts/`, leaving only the Windows `.bat` launchers in the project root. On Linux and macOS, run `./scripts/setup.sh`, `./scripts/start.sh`, `./scripts/dev.sh`, `./scripts/stop.sh`, and `./scripts/update.sh`.
- A card in the jobs drawer opens its folder when you click anywhere on it, not only on the small folder name, and highlights on hover. Its buttons, file lists, and samples still do their own thing.
- The right side of **Run ComfyUI workflow** and **LoRA showcase** is laid out as framed panes like the preset list and the map. **Run ComfyUI workflow** shows **Edit** or **Generate** at the top, then **Inputs** and **Output**; a showcase shows the selected item and its extra LoRAs. Fields a workflow cannot take are left out with a short note instead of shown disabled, and the start button reads **Start workflow**.
- The workflow map in **Run ComfyUI workflow** follows the prompt, seed, and start file you enter, not only the custom inputs.
- **Verify captions** calls its text field **Instruction**, like **Edit captions**, and its **Saved** menu lists saved instructions. Your remembered text and saved entries carry over.
- Comparing a caption with its backup in the file viewer or inspector stays on when you move to the previous or next file, instead of returning to the caption editor.
- **Delete all jobs** has moved from the jobs panel to **Settings > Data > History**, so the job history cannot be wiped by a stray click in the panel. Its confirmation still says how many job records go, and warns when running jobs will be cancelled.
- When several outputs in a file's ComfyUI workflow share its name, the **ComfyUI workflow** dialog now also uses the file's aspect ratio and, for a video, its length to pick the likely output, not only its exact size. It says which of these decided, and an output whose aspect ratio or length differs from the file is no longer shown as a filename match.

### Fixed

- Updated the image and web-server libraries to close known security holes, including crashes and memory errors when opening crafted image files and a way for a web page to make the server reach network paths on Windows.
- Dropping files onto the gallery now says when the import fails, for example when the folder is gone or a file cannot be written, instead of doing nothing.
- The YAML editors for caption rules and training templates now colour unquoted values: numbers, booleans such as `true` or `yes`, null and plain text each get their own colour, matching how the file is read.
- The **ComfyUI workflow** dialog no longer lists the models of different passes together under **Shared**. Settings several passes read are shown before the first of those passes and say which passes read them, such as **Passes 3–6**, so an image model and the video model that animates its result stay apart. Settings read after sampling, such as the frame rate and the VAE that decodes the result, are listed last, under **Output**.

## 0.16.0 - 2026-11-25

### Added

- The notification bell shows how many notifications are unread, in the same count badge as the jobs button. It turns yellow or red when an unread one is a warning or an error, and clears once you close the list. Both badges show **99+** for anything above 99.
- **Run ComfyUI workflow** has a **Saved** menu beside the prompt, like the one for **Edit captions** instructions. Save the typed prompt under a name, then add it to the prompt in any folder. Saved prompts are kept apart from saved caption instructions.
- **Verify captions** has the same **Saved** menu beside **Additional context**, with its own list of contexts to reuse in any folder.
- **Reasoning effort** in Auto-caption, Verify captions and Edit captions can also be **High** or **Max**. With llama.cpp or Unsloth Studio, the dialogs name the model the server has loaded and offer only the levels its chat template accepts, such as Low, Medium and Extra high for Qwen3.8. A remembered level the model lacks moves to the nearest one it has, and a model without levels, such as Gemma 4, is sent none. If the server cannot be read, the dialog says why. Until the server answers, the model name and levels show as loading instead of options that change, and the answer is kept until Settings are saved.
- **LoRA showcase** renders a trained LoRA across several prompts in one run, each item with its own extra LoRAs, strengths, seed and optional start image. Choose several LoRAs, such as a training run's saves, to compare them on the same seeds. Items can be saved as a set and reused for the next LoRA. It can also lay the results out on one labelled sheet, an image or a video, with items down and training steps or LoRAs across.
- AAC audio files (`.aac`), which AI-Toolkit trains on, are listed, played, captioned and editable like other audio. Their length is counted exactly, so trims and fades land where you set them.
- The **Files** filter has an **Unedited** option, which shows only files that have not been edited.
- Files that have a copy in their folder's `watermarked` folder show a **Watermarked** badge on their card and a stamp in list view, updated as the Watermark job writes each copy.
- `./update.sh` updates a Git clone on Linux and macOS the way `update.bat` does on Windows: it pulls the latest version and reruns setup only when a runtime or backend dependency changed.
- A **Card badges** button beside the display mode button switches the badges on gallery cards between **Full** (icon and label), **Compact** (icon only, keeping clip lengths and the GIF mark) and **Hidden**, also with **Ctrl+Shift+1**, **2** and **3**. The choice applies to large and small cards in every folder, so small cards now show labels too unless you choose Compact.
- On macOS and Linux, deleting moves files to the Trash and offers **Undo**, as the Recycle Bin does on Windows. The path bar's drive button switches between mounted volumes, **Hide hidden folders** also hides folders Finder marks hidden or a Linux `.hidden` file lists, and the CPU panel shows CPU load and the Mac's GPU.

### Changed

- Each folder remembers its own sort, like its view, so output and dataset folders can be sorted differently. Folders you have not sorted yet start with the newest files first; the sort chosen before this update is not carried over. **Settings > Data > Remembered data** clears both together.
- Setup, update, the launchers and the stop and install scripts show their progress the same way on Windows, Linux and macOS: one line per step, each with a check mark, its duration and what it found, such as how many packages were installed or which FFmpeg is used. pip, npm and git no longer fill the window; a step that is still running shows how long it has taken and what it is doing, and a step that fails shows its command and the end of its output. Each script ends with one line saying whether it worked and what to do next.
- The launchers and the stop script only stop a DataForge server started from the same folder. Another program's Python or Node, or another copy of DataForge, is named and left running.
- Windows setup checks the downloaded Python and Node.js against the checksums their publishers list, as it already did for FFmpeg, and retries a dropped download. It refuses a folder whose path contains `&` or `^`, where npm cannot run, and the launchers say when the backend environment no longer starts because the folder was moved.
- Auto-caption, Verify captions, Edit captions, LoRA training, Run ComfyUI workflow and Create showcase show whether the server they need is answering, in an indicator at the left of the action bar: green when it answers, red when it does not. It checks again every few seconds while the dialog is open, so a server that stops or starts shows without reopening. Hover over it for what is wrong and how to fix it. The job cannot start while it is red, though a workflow step can still be saved. **LoRA training** now opens while AI-Toolkit is stopped instead of being disabled in **Tools**. Edit captions and Find & replace are wider and show **Preview** beside their options, so the sample edits have room on a 1024×720 screen, with Edit captions' **Dry run** above it; and the instruction file Auto-caption and Lint captions read is named above their options, in a box like the file scope, together with what Auto-caption will do.
- **Edit with ComfyUI** and **Generate with ComfyUI** are now one job, **Run ComfyUI workflow**, which lists every preset. A preset that loads a source file edits the files in scope into candidates for review, as before; one without makes new files in the folder. Its options and start button follow the selected preset. A workflow step can use only a preset that edits files.
- The ComfyUI dialogs list workflow presets as you add, remove or export them again, without closing the dialog. A removed preset that was selected leaves nothing selected instead of switching to another.
- The per-file results in the jobs drawer show a thumbnail of each file a job made.
- The **Adjust** tab in the image and video edit panels is now called **Color**, matching the video editor. Color, Effects, Blur, Fill and the audio EQ tab have new icons.
- While automation jobs run, the robot on the jobs button looks left and right, its antenna swinging after it, and blinks now and then, instead of rocking side to side.
- The jobs drawer groups older jobs under **Last week** (the seven days before yesterday) and **Last month** before **Earlier**.
- **Dataset statistics** is as wide as the jobs drawer and shows the 32 most frequent words and tags as clouds of round bubbles packed around the commonest one in the middle. Bubbles grow and shade from cool to warm the more often a word appears. Each one shows its exact count on hover and searches the gallery when clicked.
- OGG, M4A and Opus audio can now be edited in the audio edit panel and placed in the video editor. An edit keeps the file's codec and bitrate; an M4A also keeps its cover, while an OGG, Opus or AAC file loses an embedded cover.
- In Settings, a saved value resets with a small button inside its field, which you can click again to undo the reset before saving. Units such as **chars** and **pixels** show inside the field after the number, so labels are no longer cut short.

### Removed

- The chat templates and MiniMax H3 prompt files in `llm_templates/`. Use the chat template that comes with your model; with Gemma 4, turn thinking on in the server to use Reasoning.

### Fixed

- An out-of-range `DATAFORGE_API_PORT`, such as `99999`, no longer stops the development API from starting: it uses the default port 18080, the one the launcher waits on.
- Saving or reverting an edit in the image, video or audio edit panel keeps the file's creation date on Windows and macOS; only its modified date changes.

## 0.15.0 - 2026-11-20

### Added

- **Effects** adds nine adjustable looks to gallery images and videos and to individual picture clips in the video editor.

- **Generate with ComfyUI** (Tools → Integrations) runs a ComfyUI workflow a chosen number of times and adds what it makes to the open folder as new files, named `<prefix>_0001` onwards without replacing anything. Each generation draws a random seed unless you enter one, and the prompt can be saved as each file's caption. Presets without a source loader list here instead of under **Edit with ComfyUI**; try the bundled `example_solid_color` preset, which needs no models.
- The **ComfyUI workflow** dialog of a generated file offers **Generate with this workflow...** for an output that loads no source file. It opens Generate with ComfyUI on that output, starting from the prompt the file was made with, and runs it without saving a preset.
- **Manage workflows...** in Quick actions opens the workflow editor, on your first saved workflow or on a new one when none are saved.
- The crop **Aspect** choices in the image and video edit panels include **Original**, which locks the crop to the file's own shape.
- **Settings → About → Performance** shows the computer DataForge runs on, read live every second while the page is open. It graphs the last minute of CPU, memory, GPU and VRAM use, and adds each thread's load, clocks, the GPU driver and PCIe link, drive space, disk and network rates, and how much CPU and memory DataForge itself uses. A bar splits the VRAM by the apps holding it, naming your vision server, ComfyUI, AI-Toolkit and DataForge when they run on this computer; hover a part for its size, or focus the bar to list them all. On a Mac the split is not available.

### Changed

- DataForge now needs Node 26. Windows setup downloads it into `.node/` on its next run; on Linux and macOS, install a Node 26 release before running `setup.sh` or updating, since older and newer versions are refused.
- The interface has more depth and smoother motion. Dialogs grow out of the control that opened them and fade away when closed, whether cancelled or confirmed. Menus, toasts and the jobs drawer's cards move in and out instead of popping, and tabs and segmented choices slide their marker to the new choice. Buttons and cards dip when pressed, checkboxes spring their tick, a folder's contents fade in when it opens, and switching between light and dark crossfades the whole window. The folder sidebar wipes open from its rail and folds back into it. With your system's reduced-motion setting on, all of this stays still.
- Gallery cards show each file's main colour while its thumbnail loads, once the thumbnail has been shown before. Paging in the viewer slides the next file in from the side you are moving toward, counts roll to their new value, and long file names are cut in the middle so the number and extension stay visible. The toolbar's view controls and its notification and job buttons each sit together in one group.
- Text uses Inter's single-storey a and open digits, and file names show a serifed I and a tailed l so names like `Il1` cannot be misread.
- The gallery is easier to scan. List view labels its columns (Caption, Pixels, Ratio, Length, Size, Modified) and keeps the headings in view as you scroll, and its values are larger. Small cards show a video's or audio file's length and mark GIFs, and color issue, duplicate and candidate marks so they stand apart. Card badges stay readable on light images, and the "No caption file found" note no longer looks like a button.
- Keyboard focus looks the same on every control: one accent ring drawn along the control's own edge, so it is no longer cut off at the edge of lists, menus and dialogs. Checkboxes, radio buttons, slider thumbs and handles get the ring a little way out from them instead.
- The **Edit with ComfyUI** dialog now opens at the size of the Workflows editor, with every preset listed down the side along with what it takes, and the selected one drawn as a workflow map: the models, LoRAs, prompt and passes it runs, with the box for each source file marked. A preset that cannot be read says why there, and a dot shows whether ComfyUI answered.

### Fixed

- Accepting a ComfyUI result with **Keep original metadata** no longer erases its workflow when the source image has no metadata to carry over, so the **ComfyUI workflow** button still shows on the accepted file.
- The workflow map in **Edit with ComfyUI** and **Generate with ComfyUI** now redraws as you change the workflow's inputs, so switching on an input such as a face detailer shows that pass as run.
- Workflow maps name the sampler a pass uses when it comes from a sampler node such as SamplerLCM, which previously showed no sampler at all.

## 0.14.0 - 2026-11-16

### Added

- **Trim to length** (Tools → Media) shortens videos to a longest length, keeping the start, middle or end of each. The trim is a normal edit that the video editor shows and can revert, and **Clear the trim** restores full length in a batch. It also works as a workflow step.
- Workflows: save a chain of jobs with their own settings, edited in each job's usual dialog, and run it on the selection or folder from the toolbar or Quick actions. The steps queue back to back and stop at the first failure.
- Jobs can be queued: starting a job while another runs in the same folder queues it to start when the one before it finishes cleanly. A job that fails, is cancelled or leaves failed files cancels everything queued after it.
- The gallery lists, previews and captions more formats: AVIF, HEIC and TIFF images, WebM videos, and OGG, M4A and Opus audio. These are view-only: the editors, Resize, Watermark and Strip metadata skip them.
- Desktop notifications: turn them on in **Settings → Notifications** to see finished jobs and other notifications on your desktop while DataForge is in the background. You can limit them to warnings and errors, or errors only. Clicking one brings DataForge back.
- The system specifications panel shows power draw: GPU power against its limit, GPU fan speed, and CPU package power. On Windows, run `scripts\install-hardware-sensors.bat` again for CPU power; it replaces the CPU temperature installer.

### Changed

- The system specifications panel is redesigned: a card per device with labelled meters for load, RAM and VRAM, and temperature, power and fan readings beside each device's name. It refreshes every second while open, not only during jobs.
- The **Tools** menu is redesigned and more compact: it lists each tool by name, in one row of sections. Hover over or focus a tool to see what it does and, when it is unavailable, why. Left and Right arrow keys move between sections.
- **Tools**, **Workflows** and **Review** name their scope at the bottom of the menu: the selected files, the files matching the search and filters, or the whole folder.
- **Auto-caption** is now under **Tools → Captions** in the folder toolbar. You can configure it as a workflow step before choosing a folder with a system prompt.
- Large and small gallery cards show an **Edited** badge on edited files, as the list view already did.
- Videos in the viewer and inspector remember whether you muted or unmuted them, and at what volume: the next video and later visits start the same way, and the edit preview follows the mute.
- **Save** in Settings no longer closes the dialog: the saved values show as saved and you can keep editing.
- Settings: **Storage** and **Data & history** are now one section, **Data & storage**, with **History** and **Storage** tabs.
- Buttons, tabs, menus, checkboxes, form fields, dropdowns, sliders, progress bars, folding sections, status badges, tags and empty lists look and behave the same across the gallery, dialogs and the video editor. Menus can be moved through with the arrow keys, the editing tools are tabs that screen readers announce as such, and screen readers read each dialog field's hint with the field.

## 0.13.0 - 2026-11-10

### Added

- **Split into clips** cuts videos into short MP4 clips in a `clips` folder, at scene changes or
  every few seconds, with a longest and shortest clip length. Clips, single videos in the editor's
  Speed tool, and **Resize** batches can be converted to 16, 24, 25 or 30 fps.
- **Edit captions** can save instructions by name and add them back from a **Saved** menu, so
  instruction fragments can be reused and combined.
- On Windows, a drive button at the start of the folder path switches to another drive. It
  shows each drive's label and type, picks up a USB stick or card within seconds of plugging it
  in, and skips empty card readers and disconnected network drives. A folder on an unplugged
  drive says the drive is not connected and opens again once it is back.
- Hidden folders (named with a leading dot, or marked hidden in Windows) can be left out of the
  gallery, the path bar's folder menus and the move/copy folder tree. Turn it on under
  **Settings > Appearance > Gallery**, from the command palette, or with Alt+H.
- The gallery and Models section can be sorted by date created and by file size.
- Your own tag terms can be edited under **Settings > Tagging > Vocabulary**, instead of only in
  `backend/data/tag_vocabulary.txt`.
- On Windows, `update.bat` updates a Git clone to the latest version and reruns setup when the
  update needs it. It requires Git on PATH.

### Changed

- In the file viewer, **Review candidate** and **Resolve duplicate** are icon buttons at the start
  of the header, so only caption actions sit above the caption. While comparing a caption with
  its backup, only **Back to editing** and **Restore** (formerly **Use backup**) are shown.
- Caption comparisons look the same in **Restore captions**, the file viewer's **Compare**, and
  the **Find & replace** and **Edit captions** previews: each changed word is marked on its own,
  with a count of removed and added words per file. The text fields in those two dialogs grow as
  you type, and a long entry no longer pushes the preview out of view.
- Model cards show what each file is (checkpoint, diffusion model, LoRA, ControlNet, text
  encoder, VAE and more) in the ComfyUI workflow map's colors and icons, instead of a same-stem
  preview image.
- The Fill tool's Quality preset samples at CFG 3 instead of 1, so it follows the instruction
  more closely. Change it under **Settings > Integrations > Generative fill > Quality CFG**.
- Background tagging is off until you turn it on under **Settings > Tagging**; while it is off,
  tags are hidden everywhere. A changed vocabulary now applies only to files tagged from then on
  instead of re-tagging every favorite, and **Re-tag everything** brings older tags up to date.

### Fixed

- Folders on a mapped network drive or a `subst` drive keep their drive letter in the path bar
  and address bar, instead of switching to the share or folder the drive points at.

## 0.12.0 - 2026-11-06

### Added

- Folders list their `.safetensors` model files in a **Models** section. Open one to see its
  architecture, rank, training step, trigger words and full metadata; models can be copied,
  moved, renamed and deleted like media, and a same-stem image serves as the card's preview.

### Changed

- Folder instructions show the active prompt and caption rules, their source and any file
  problems. Inherited instructions can be previewed and customized for the current folder.
  System prompts must start with a `#` heading; deeper headings are allowed after it.
- Folders with many PNG files, such as a ComfyUI output folder, open several times faster the
  first time after a restart or when new images arrive.
- Dialogs come in three consistent widths: narrow for confirmations, medium for forms and wide
  for editors such as Settings, Watermark and the ComfyUI workflow. Full-screen viewers keep
  their size.

## 0.11.0 - 2026-11-04

### Added

- Generative fill in the image editor: paint over an area and remove it or replace it from an
  instruction, using Qwen-Image 2.1 in your own ComfyUI. Fills stack, can be undone one by one,
  and only the painted area changes.
- Range filters for megapixels, video duration and caption length, each with a small chart of
  matching files. Clicking a bar in the statistics drawer sets the same range.
- Card actions are configurable in **Settings > Appearance > Gallery**, adding inspector actions
  such as Edit, Move file or Rename file to the hover actions.
- Watermark can place a PNG such as a logo, alone or alongside text, each with its own size,
  opacity and position.
- ComfyUI workflows can expose custom inputs: any node titled `DataForge <name>` adds a matching
  field to the Process with ComfyUI dialog. Int nodes can also serve as the seed input.
- Edit captions has a **Send media** option that sends each file's image or video keyframes,
  so instructions can draw on what the media shows.
- Bass, Mid and Treble on audio clips in the video editor can be keyframed.
- Video exports appear in the jobs drawer and the notifications feed.
- Unplayable videos explain why instead of showing a black player, with Retry and an in-place
  Convert to H.264 that can be reverted.
- Keyboard shortcuts `Ctrl+1`, `Ctrl+2` and `Ctrl+3` (`⌘` on macOS) switch between large
  cards, small cards and the list view.
- CPU temperature readings support more processor vendors.

### Changed

- Blur and pixelation strength is measured against the whole image rather than the masked
  region, so resizing a region no longer changes how strongly it hides.
- Review tools and their queues follow the job scope: the selection, otherwise the search and
  filter results, otherwise the folder.
- Auto-caption writes captions from the media alone for files with no or an empty caption.
- The video editor's sliders were reworked for consistent units and finer control.
- Lint and Verify captions note when a caption changed after it was checked, and caption-job
  undo can retry restores that failed.

### Fixed

- Deleting a file while it was being rendered could recreate it or lose its original; file
  writers now refuse conflicting work.
- Saving a caption that changed elsewhere since it was opened silently overwrote it; it now
  offers Reload or Overwrite. Unreadable captions no longer look empty.
- An empty selection no longer runs a job on the whole folder.
- Plain-text find-and-replace inserted backslashes, group references and dollar signs as
  regex syntax instead of verbatim.
- A slow regular expression could hang caption replacement or the gallery search; both now
  stop it with a clear error.
- Deleting the open item closed the item dialog instead of moving to the next file.
- Videos were misaligned in the edit panel.
- The selection indicator on cards was hard to read.
