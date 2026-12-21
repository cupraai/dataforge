# Video editor

[Documentation](README.md)

Combine videos, still images, audio, and titles on a multi-track timeline, then export a new MP4. Projects reference the source files in the open folder; editing does not copy or modify them.

![DataForge video editor showing sample media, a title over the preview, video and audio tracks with a cross-dissolve, and title settings in the inspector.](video-editor.png)

- [Start a project](#start-a-project)
  - [Set the canvas and frame rate](#set-the-canvas-and-frame-rate)
- [Add and replace media](#add-and-replace-media)
  - [Supported sources](#supported-sources) · [Insert, replace, or fit to fill](#insert-replace-or-fit-to-fill)
- [Edit the timeline](#edit-the-timeline)
  - [Tracks](#tracks) · [Trim and enter exact times](#trim-and-enter-exact-times) · [Ripple, roll, and sync lock](#ripple-roll-and-sync-lock) · [Copy clips and attributes](#copy-clips-and-attributes) · [Markers](#markers)
- [Adjust picture and titles](#adjust-picture-and-titles)
- [Animate settings](#animate-settings)
- [Mix audio](#mix-audio)
- [Check the preview](#check-the-preview)
- [Save and manage projects](#save-and-manage-projects)
  - [Missing or changed sources](#missing-or-changed-sources)
- [Export video](#export-video)
- [Keyboard shortcuts](#keyboard-shortcuts)

## Start a project

- **From a video.** In a video's viewer, click the **clapperboard**. The video starts at 00:00 on V1, with its sound linked on A1 when it has audio.
- **Empty project.** In the folder sidebar, choose **Open video editor**. An empty project starts at 1920 × 1080 and 24 fps; the first video you add sets its frame size, frame rate, and name.
- **Continue an edit.** Open it under **Video projects** in the gallery or in the editor's **Projects** tab.
- **From an export.** Opening an exported video that has a project snapshot restores the recorded edit as a new draft; see [Save and manage projects](#save-and-manage-projects).

With nothing selected, the inspector shows **Markers**, **Mix**, and **Keys**. Double-click a panel divider to reset its size.

### Set the canvas and frame rate

Click the dimensions and frame rate in the top bar, or choose **Project actions > Project settings...**.

| Setting | Choices |
| --- | --- |
| **Match a video** | The size and frame rate of a video in the project |
| **Aspect ratio** | 16:9, 4:3, 3:2, 5:4, 1:1, 1.85:1 Flat, 1.90:1 DCI, 2:1, or 2.39:1 Scope; keeps the current short side |
| **Resolution** | The short side: 480p, 720p, 1080p, 1440p, or 2160p; keeps the current aspect ratio |
| **Width** / **Height** | The exact canvas size |
| **Frame rate** / **FPS** | 23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60, or 120 fps, or any rate up to 120 typed in |
| **Background** | The color in gaps, around fitted pictures, and in the padding of an export with a different shape (black by default) |

- **NTSC rates** are stored exactly.
- **Odd dimensions** round down to even pixels for encoding.
- Export has separate size and shape choices.

## Add and replace media

### Supported sources

Keep the files you want to use in the project's folder.

| Media | Filename suffixes |
| --- | --- |
| Video | `.mp4`, `.mov`, `.m4v` |
| Still image | `.jpg`, `.jpeg`, `.png`, `.webp`, `.bmp` |
| Audio | `.wav`, `.mp3`, `.flac`, `.aac`, `.m4a`, `.ogg`, `.opus` |

GIF and other gallery video formats are not editor sources. A supported suffix does not guarantee that the browser can play the codec; see [Check the preview](#check-the-preview).

**Placing media.** Click a file in **Media** to preview it in **Source**, mark a range with `I` / `O`, then **Add to timeline**: the range goes at the playhead on the first free compatible track, and existing clips keep their positions. The **+** beside a file adds the whole file; dragging a file chooses its track and time directly.

- **Linked audio.** A video with sound also needs a free audio track for its linked audio clip. If there is no room, move the playhead or add a track.
- **Stills** last five seconds at first; change **Length** in the inspector or trim them.
- **Source mode.** While **Source** is active, playback, frame stepping, `Home`, `End`, `I`, and `O` act on the source file.

### Insert, replace, or fit to fill

These actions use the file and range currently shown in **Source**.

| Action | Result |
| --- | --- |
| **Insert** | Opens space at the timeline playhead and places the take there |
| **Replace** | Replaces one selected media clip, keeping its start, track, link, look, gain, fades, and dissolves |
| **Fit to fill** | Replaces the selected clip and changes the take's speed to fill its duration exactly |

- **Insert.** On tracks with sync lock on, clips after the playhead move later and clips crossing it are split. Linked clips follow. A locked track that would change blocks the insert.
- **Replace.** A longer take is cut to the slot; a shorter one ends early and leaves a gap. Replacement is refused if shortening would remove a dissolve.
- **Fit to fill.** The required speed must be between 0.25× and 4×.
- **Linked audio.** When replacing a video, a take without sound removes the old linked audio. A take with sound replaces the linked audio or adds it on a free audio track.

## Edit the timeline

Clips stay at their times until you move them or use a ripple operation. Dragging a clip into another stops it flush against that clip. Drag a box over empty lane space to select every clip it touches; `Shift` adds to the selection.

- **Split.** **Blade** (`B`) splits where you click, `Ctrl+B` at the playhead: the selected clips, or with no selection, the clips crossing the playhead on unlocked tracks.
- **Delete** leaves the clips' time empty; [ripple delete](#ripple-roll-and-sync-lock) closes the gap.
- **Linked sound.** A video's linked sound moves, trims, splits, retimes, and deletes with it. **Unlink** in the inspector separates them; **Link video and audio** joins a compatible selection.

### Tracks

Higher video tracks cover lower ones, so put titles and overlays above the picture. Track headers collapse or expand, rename (double-click), reorder, remove (when empty), **Lock**, **Hide** a video track, and **Mute** or **Solo** an audio track; mute takes priority over solo. **Snapping** (`S`) aligns edits with clip edges, the playhead, and markers.

### Trim and enter exact times

With **Select** (`V`), drag a clip's edge to trim it; `Q` / `W` trim the start / end to the playhead. Ordinary trims leave other clips in place. The inspector's **Timing** panel sets **Start** (on the timeline), **In** (within the source; slips the take), **Length**, and **Speed** (linked sound follows and keeps its pitch).

**Start**, **In**, **Length**, and the transport's playhead time accept:

- `HH:MM:SS:FF` timecode, or shorter timecodes such as `SS:FF`. `FF` is the frame field, not a decimal fraction of a second.
- Frame counts (`36f`).
- Seconds (`1.5s`).
- Relative frame changes (`+12`, `-3`).

Values land on the project's frame grid.

### Ripple, roll, and sync lock

- **Ripple trim** (`T`) shortens or extends a clip and moves later clips by the same amount. Trimming the start changes the source in point while the clip's timeline start stays fixed.
- **Roll trim** (`N`) moves the cut between two touching clips; everything else stays fixed.
- **Ripple delete** (`Shift+Delete`) removes a range marked with the **Range** tool (`R`), or with `I` and `O`, and closes the gap.

**Sync lock** is the chain-link button in each track header. Insert, ripple delete, and ripple trims include tracks with sync lock on; ripple trims also move later clips on the tracks being trimmed. Linked picture and sound stay together even when one track has sync lock off.

Limits:

- A locked track blocks an operation that would change its clips.
- A ripple trim that would push clips into a new overlap is refused; make room or turn off sync lock on the track you want to leave in place.
- Ripple and roll trims cannot operate inside a dissolve or crossfade; remove the overlap first.

### Copy clips and attributes

- **Copy and paste** take clips with their linked sound and dissolves, and paste at the playhead, including into another project opened in the same session. Pasting into another folder checks for the referenced files there; missing or changed sources need relinking.
- **Paste attributes** (`Ctrl+Shift+V`) transfers chosen groups from the first copied clip onto the selection: color, effects, transform, crop, fades, gain, EQ and noise reduction, or title style.

### Markers

`M` adds a marker at the playhead in **Timeline** mode. Click a marker on the ruler to jump to it. With nothing selected, the inspector's **Markers** panel names, annotates, retimes, searches, and removes them. Edits snap to markers, and timeline edits never move them.

## Adjust picture and titles

Select a picture clip to use the inspector:

- **Transform** sets position, scale, rotation, and opacity. **Fit** shows the whole picture within the canvas; **Fill** covers the canvas and can cut off its edges. In the monitor, drag the selected picture or its corner handles.
- **Crop** sets the visible source area before fitting and transforming it.
- **Color** provides manual adjustments and **Auto**, which analyzes the clip's frames. Save adjustments as a named grade to reuse in any project.
- **Effects** applies a built-in look at a chosen strength.
- **Timing** sets fades, timing, and speed. Double-click a slider's label to reset it.

**Several clips.** With several clips selected, the inspector can apply fades, gain, fit, scale, opacity, still or title length, or a saved grade to all of them as one undo step.

**Titles.** **Add title** in the timeline toolbar places a three-second title at the playhead on the topmost free video track. Its **Title** panel sets text, font, size, alignment, position, color, and outline; titles also transform, fade, and animate like other pictures. Titles can use any font installed on the computer running DataForge; a missing font falls back to the default.

**Cross-dissolves.** Select the outgoing picture clip and add a **cross-dissolve** in the inspector. This moves the next clip back to overlap the selected one; the overlap is the dissolve's duration. Select the transition to change or remove it; pulling the clips apart also removes it.

## Animate settings

Position, Scale, Rotation, Opacity, and an audio clip's Gain, Bass, Mid, and Treble support keyframes. Click the **diamond** beside a setting to add one at the playhead; once a setting has keyframes, changing it at another time adds another. Choose **Linear**, **Ease in**, **Ease out**, **Ease in and out**, or **Hold** for how a keyframe leads into the next. Keyframes stay with the picture or sound when the clip is split, trimmed, or retimed.

## Mix audio

Select an audio clip for its **Gain**, fades, and **Sound** panel; clear the selection for the **Mix** panel.

- **Crossfades.** Audio clips on the same track may overlap; the overlap crossfades. One clip cannot completely cover another, and at most two clips can overlap on a track. **Equal power** fades, the default, keep crossfade loudness steady; **Linear** dips in the middle.
- **Sound.** **Low cut**, **Bass**, **Mid**, **Treble**, **High cut**, and **Noise reduction**, as in the gallery audio editor. Only Bass, Mid, and Treble can be keyframed. Selecting several clips sets their static values.
- **Noise reduction** is rendered on the server first; the clip plays unprocessed while the panel says **Preparing noise reduction...**, and the export reads that same render.
- **Levels.** **Mix** sets each audio track's level and the **Master** level.
- **Speech ducking.** Click a track's microphone button to mark it as speech. While one of its clips sounds, other tracks lower to **Duck to**, easing down just before the speech and back up afterward.
- **Mix meter.** The transport's meter shows the preview peak per channel. It turns amber above -1 dB and latches **Clip** at full scale; click to clear it.

## Check the preview

The transport shows the resolution used to draw the monitor, and reports when color-adjusted clips use a reduced copy or cannot be colored in the browser.

- **Show the export's frame** renders the playhead frame at full size with the export renderer.
- **Scopes** show a luma waveform, an RGB histogram, and how much of the preview is crushed to black or clipped to white.
- **Compare with this frame** holds the current frame on the left of a divider, with the live picture on the right.
- **Safe-area guides** help position picture and text.
- **Playback** starts once the picture and sound at the playhead are ready (**Preparing media...**). If a video cannot keep up, frames are skipped rather than interrupting the sound. Scrubbing plays the sound under the playhead.

**Sources the browser cannot play** are named on the monitor and drawn as a marked box while playback continues. **Retry** loads one again; **Use an H.264 copy** writes `<stem>-h264.mp4` beside a video and relinks the project to the copy, leaving the original intact.

## Save and manage projects

Changes autosave. A new project is not written until the first edit.

| File | Holds | Saved in |
| --- | --- | --- |
| `<stem>-edit.video-project.json` | The editable draft | The project folder |
| `<export-name>.mp4.video-project.json` | A snapshot of the edit that made a whole-timeline export | Beside the export |

- **Names.** The stem comes from the initial video, or the project name when there is none; taken names get a number. For example, `scene.mp4` produces the draft `scene-edit.video-project.json` and the export `scene-edited.mp4` with snapshot `scene-edited.mp4.video-project.json`.
- **Moving projects.** Drafts reference media in their folder, so keep a draft and its sources together.
- **Save conflicts.** **Save failed** offers **Retry**; **Changed in another window** offers **Save as a new draft**. If saving still fails when you leave, you can retry, stay, or exit and lose changes since the last save.
- **Versions...** in **Project actions** saves a named version, or restores one as a single undoable edit. Automatic checkpoints are also kept every ten minutes, the newest 30 in the app's database.
- **Duplicate project** saves a copy and continues editing the copy. **Delete project...** deletes the draft; its source media and exported videos remain.

### Missing or changed sources

Sources that are missing, or whose size or modification date changed, are listed above the timeline. Nothing is substituted automatically, and export waits until each is resolved: **Relink** to a replacement of the same media type from the current folder, or **Use the changed file** when the change was intentional.

## Export video

**Export** renders from the source files to a new MP4 in the project folder, named `<stem>-edited.mp4` by default. If that name or one of its sidecars is taken, a number is added; nothing is overwritten.

| Setting | Choices |
| --- | --- |
| **File name** | The name before the `.mp4` suffix |
| **Part** | **Whole timeline**, **Marked range**, or **Selected clips** |
| **Size** | **Project size**, or **480p** to **2160p** (the short side, keeping the project's aspect ratio) |
| **Shape** | **Landscape**, **Portrait**, or **Square**; the composition is fitted without stretching |
| **Quality** | **Standard**, **High quality**, or **Smaller file** |
| **Sound** | **Limit peaks**, **Normalize**, or **As mixed**; see below |
| **Copy initial video's caption** | Off by default; whole-timeline exports only |

- **Selected clips** exports the span from the earliest selected start to the latest selected end, including other clips in that interval. Use **Marked range** for exact boundaries.
- **Parts** default to `<stem>-edited-range.mp4` and get no project snapshot or caption.

| Sound option | Processing |
| --- | --- |
| **Limit peaks** (default) | Holds true peaks at -1 dB so summed clips cannot clip |
| **Normalize** | Applies one gain to bring the whole mix to -14 LUFS, then limits true peaks at -1 dB |
| **As mixed** | Leaves the mix unprocessed; a loud mix can clip |

A finished export reports measured loudness and true peak, and warns if the sound clips. Export keeps running after you return to the gallery; a cancelled or failed export leaves no output files. A whole-timeline export also writes its project snapshot beside the video, so later changes to the draft do not change that record.

## Keyboard shortcuts

On macOS, use `⌘` for `Ctrl`. Outside form controls, the editor uses its own keys; gallery shortcuts stay off while it is open, and dialogs and menus suspend these.

### Playback and navigation

| Shortcut | Action |
| --- | --- |
| `Space` | Play or pause |
| `←` / `→` | Step one frame back / forward |
| `↑` / `↓` | Jump to the previous / next clip edge |
| `Home` / `End` | Go to the start / end |
| `I` / `O` | Mark in / out at the playhead |
| `Escape` | Clear the selection and timeline range; in Source mode, clear source marks |
| `M` | Add a marker at the timeline playhead |
| `Shift+↑` / `Shift+↓` | Jump to the previous / next marker |

### Tools, selection, and view

| Shortcut | Action |
| --- | --- |
| `V` / `B` / `R` | Select / Blade / Range tool |
| `T` / `N` | Ripple trim / Roll trim tool |
| `S` | Toggle snapping |
| `+` / `-` | Zoom the timeline in / out (`Ctrl` + wheel zooms around the pointer) |
| `Shift+Z` | Fit the project in the timeline |
| `Ctrl+A` | Select every clip |
| `A` | Select clips starting at or after the playhead |
| `Shift+A` | Select forward on the selected clips' tracks |
| `Enter` on a clip | Select it |
| `Shift+Enter` on a clip | Toggle its selection |

### Editing and clipboard

| Shortcut | Action |
| --- | --- |
| `Ctrl+B` | Split at the playhead |
| `Delete` or `Backspace` | Delete the selected clips |
| `Shift+Delete` or `Shift+Backspace` | Ripple delete the marked timeline range |
| `Ctrl+D` | Duplicate the selected clips |
| `,` / `.` | Nudge selected clips one frame earlier / later |
| `Q` / `W` | Trim the start / end to the playhead |
| `Shift+Q` / `Shift+W` | Ripple trim the start / end to the playhead |
| `Ctrl+C` / `Ctrl+X` / `Ctrl+V` | Copy / cut / paste clips at the playhead |
| `Ctrl+Shift+V` | Paste attributes onto the selected clips |
| `Ctrl+Z` | Undo |
| `Ctrl+Shift+Z` or `Ctrl+Y` | Redo |
