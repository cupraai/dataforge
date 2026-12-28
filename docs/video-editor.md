# Video editor

[Documentation](README.md)

Combine videos, still images, audio, and titles on a multi-track timeline, then export a new MP4. Projects reference the source files in the open folder; editing does not copy or modify them.

![DataForge video editor showing sample media, a title selected on the picture, video and audio tracks with cross-dissolves, and the title's text settings in the inspector.](video-editor.png)

- [Start a project](#start-a-project)
  - [Set the frame and rate](#set-the-frame-and-rate)
- [Add and replace media](#add-and-replace-media)
  - [Supported sources](#supported-sources) · [Insert and replace](#insert-and-replace)
- [Edit the timeline](#edit-the-timeline)
  - [Tracks](#tracks) · [Trim, ripple, and roll](#trim-ripple-and-roll) · [Gaps and ranges](#gaps-and-ranges) · [Exact times](#exact-times) · [Copy clips and settings](#copy-clips-and-settings) · [Markers](#markers)
- [Adjust picture and titles](#adjust-picture-and-titles)
- [Animate settings](#animate-settings)
- [Mix audio](#mix-audio)
- [Check the picture](#check-the-picture)
- [Save and manage projects](#save-and-manage-projects)
  - [Missing or changed files](#missing-or-changed-files)
- [Export video](#export-video)
- [Keyboard shortcuts](#keyboard-shortcuts)

## Start a project

- **From a video.** In a video's viewer, click the **clapperboard**. The video starts at 00:00 on V1, with its sound linked on A1 when it has audio.
- **Empty project.** In the sidebar, choose **Video editor**. An empty project starts at 1920 × 1080 and 24 fps; the first video you add sets its frame size, frame rate, and name. **Add all videos in order** puts every video of the folder on the timeline, end to end.
- **From a story.** **Make a video project** in [Studio](studio.md#hand-the-takes-to-the-video-editor) puts the takes of a story on V1 in order, with a marker for each part.
- **Continue an edit.** Open it on the gallery's shelf, or with **Open a project...** in the menu beside the project's name, which lists the projects of every folder.
- **From an export.** Opening an exported video that has a project snapshot restores the recorded edit as a new draft; see [Save and manage projects](#save-and-manage-projects).

The bar at the bottom says what the pointer does right now, why an edit could not be made, and how far an export is. Drag a panel's edge to resize it and double-click the edge to reset it. Below 1100 px wide, **Media** and the inspector open over the picture, one at a time.

### Set the frame and rate

Click the frame size at the bottom right, or choose **Project settings...** in the project's menu.

| Setting | Choices |
| --- | --- |
| **Like a video in the project** | The size and frame rate of that video |
| **Shape** | 16:9, 4:3, 3:2, 5:4, 1:1, 1.85:1 Flat, 1.90:1 DCI, 2:1, or 2.39:1 Scope; keeps the current short side |
| **Size** | The short side: 480p, 720p, 1080p, 1440p, or 2160p; keeps the current shape |
| **Width** / **Height** | The exact size; odd numbers round down to even pixels for encoding |
| **Frame rate** / **Frames per second** | 23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60, or 120 fps, or any rate up to 120 typed in; NTSC rates are stored exactly |
| **Background** | The color in gaps, around fitted pictures, and in the padding of an export with a different shape (black by default) |

Export has separate size and shape choices.

## Add and replace media

### Supported sources

Keep the files you want to use in the project's folder.

| Media | Filename suffixes |
| --- | --- |
| Video | `.mp4`, `.mov`, `.m4v` |
| Still image | `.jpg`, `.jpeg`, `.png`, `.webp`, `.bmp` |
| Audio | `.wav`, `.mp3`, `.flac`, `.aac`, `.m4a`, `.ogg`, `.opus` |

GIF and other gallery video formats are not editor sources. A supported suffix does not guarantee that the browser can play the codec; see [Check the picture](#check-the-picture).

Click a file in **Media** to see it on the **Source** tab, then **Add** it: it goes at the playhead on the first free track of its kind, and existing clips keep their places. Double-click a file to add it at once, or drag it to choose its track and time.

- **Part of a file.** Mark it with `I` / `O`, or drag the ends of the strip under the picture. While **Source** is open, the playback keys act on the file; `Escape` goes back to **Timeline**.
- **Several files.** `Ctrl`+click or `Shift`+click picks files in order, and **Add** or a drag places them one after another as a single step.
- **Finding files.** Move the pointer across a video's tile to run through it. The dashed circle hides everything that is already on the timeline.
- **Linked sound.** A video with sound also needs a free audio track. If there is none, move the playhead or add a track.
- **Stills** last five seconds at first.

### Insert and replace

| Action | Result |
| --- | --- |
| **Insert** | Opens space at the playhead and places the file there |
| **Replace > Keep the speed** | Puts the file in the selected clip's place, with its start, track, look, volume, fades, and dissolves; a longer take is cut to the slot, a shorter one leaves a gap |
| **Replace > Fill the clip exactly** | The same, and changes the take's speed to fill the slot; it must end up between 0.25× and 4× |

- **Insert** moves clips after the playhead later on tracks with sync lock on, and splits clips that cross it. Linked clips follow. A locked track that would change blocks it.
- **Replace** is refused if a shorter take would lose a dissolve.
- **Linked sound.** A take without sound removes the old linked sound; one with sound replaces it, or adds it on a free audio track.

## Edit the timeline

Clips stay at their times until you move them or make what follows move along. A clip dragged into another stops flush against it, and the note beside the pointer says why a clip cannot go somewhere. Drag a box over empty track space to select every clip it touches; `Shift` adds to the selection. A right-click lists what can be done with a clip or an empty place.

- **Handles.** On a selected clip, drag the corners for fades, the line on sound for its volume, and the diamonds to move keyframes. Drag the edges of a dissolve to change its length.
- **Slip.** `Alt`+drag shows another part of the file and leaves the clip where it is.
- **Split.** **Blade** (`B`) cuts where you click, `Ctrl+B` at the playhead: the selected clips, or with no selection, the clips crossing the playhead on unlocked tracks.
- **Linked sound.** A video's linked sound moves, trims, splits, retimes, and deletes with it. **Unlink** on the inspector's **Clip** tab separates them; selecting one picture and sound together offers to link them again.
- **The strip** under the picture shows the whole project. Click it to go anywhere, and drag the ends of its frame to choose what the timeline shows.

### Tracks

Higher video tracks cover lower ones, so put titles and overlays above the picture. A track's header folds it, hides it, mutes or solos it, and sets its level; drag the header to reorder tracks. Its **...** menu renames, locks, moves, or removes the track (when empty), marks it as speech, and holds **Sync lock**. Mute takes priority over solo. **Track height** in the toolbar switches between three sizes, and **Snapping** (`S`) aligns edits with clip edges, the playhead, and markers.

### Trim, ripple, and roll

**Edges** in the toolbar decides what dragging a clip's edge does:

| Edges | Result |
| --- | --- |
| **Trim** | Changes this clip and leaves the rest in place |
| **Ripple** (`T`, or `Shift`+drag any time) | What follows moves along by the same amount; at a clip's start, the clip keeps its place and begins later in its file |
| **Roll** (`N`) | Moves the cut between two touching clips; everything else stays |

`Q` / `W` trim the start / end to the playhead, and with `Shift` they ripple.

### Gaps and ranges

- **Delete** leaves the clips' time empty. **Close gap** (`Shift+Delete`) takes the selected clips out and moves up what follows.
- **Gaps.** Click a gap to select it; **Delete** or **Close gap** closes it.
- **Ranges.** Mark one with **Range** (`R`), `I` and `O`, or `Shift`+drag on the ruler, and drag its ends to change it. **Close gap** takes it out of every track with sync lock on, **Repeat** plays it over and over, and [Export](#export-video) can save just that part.

**Sync lock** is on for every track at first. With it on, a track moves along when **Insert**, **Close gap**, or a ripple changes another one. Linked picture and sound stay together even when one of their tracks has it off.

- A locked track blocks an edit that would change its clips.
- A ripple that would push clips into each other is refused; make room, or turn off sync lock on the track to leave in place.
- Edges inside a dissolve or crossfade neither ripple nor roll; remove the overlap first.

### Exact times

The **Clip** tab sets **Start** (on the timeline), **From** (where in the file the clip begins), **Length**, and **Speed** (linked sound follows and keeps its pitch). These fields and the playhead's time accept:

- `MM:SS:FF` timecode, with hours or shorter, such as `SS:FF`. `FF` is the frame field, not a decimal fraction of a second.
- Frame counts (`36f`).
- Seconds (`1.5s`).
- Relative frame changes (`+12`, `-3`).

Values land on the project's frame grid. **Start**, **From**, and **Length** also move frame by frame when you [drag them sideways](user-guide.md#layout).

### Copy clips and settings

- **Copy and paste** take clips with their linked sound and dissolves, and paste at the playhead, including into another project opened in the same session. Pasting into another folder checks for the referenced files there.
- **Paste settings** (`Ctrl+Shift+V`) gives the selected clips chosen settings of the first copied clip: color, look, place and size, crop, fades, volume, EQ and noise reduction, or title style.

### Markers

`M` adds a marker at the playhead. Click a marker on the ruler to jump to it, or drag it. With nothing selected, the inspector's **Markers** tab names, annotates, retimes, searches, and removes them. Edits snap to markers and never move them.

## Adjust picture and titles

Select a clip, on the timeline or by clicking it in the picture, and the inspector shows its tabs (`1` to `4`). A dot marks a tab with changes.

- **Frame** sets position, scale, rotation, and opacity. **Fit** shows the whole picture, **Fill** covers the frame and can cut off its edges. You can also drag the picture, its corners, or the knob that turns it.
- **Crop**, on the same tab, sets the part of the file to use before it is placed. **On the picture** lets you drag it.
- **Color** has manual adjustments and **Auto**, which analyzes the clip's frames. Save the colors as a grade to use in any project.
- **Effects** applies a built-in look at a chosen strength.
- **Clip** sets times, speed, fades, and how the clip leads into the next one.

Double-click a slider or its label to reset it. Its value can be typed, or [dragged sideways](user-guide.md#layout) for finer steps than the slider.

**Several clips.** With several clips selected, the tabs show the settings they share, such as fades, scale, opacity, volume, still or title length, or a saved grade, and change all of them as one step.

**Titles.** **Title** in the toolbar places a three-second title at the playhead on the topmost free video track. Its **Text** tab sets text, font, size, alignment, position, colors, and outline; drag the title on the picture to move or size it, and double-click it to edit its text. Titles can use any font installed on the computer running DataForge; a missing font falls back to the default.

**Dissolves.** Choose **Dissolve** under **Into the next clip** on the **Clip** tab, or in the right-click menu. The next clip moves back to overlap this one, and what follows moves with it; the overlap is the dissolve's length. **Cut** turns it back, and pulling the clips apart also removes it.

## Animate settings

Position, Scale, Rotation, Opacity, and an audio clip's Volume, Bass, Mid, and Treble support keyframes. Click the **diamond** beside a setting to add one at the playhead; once a setting has keyframes, changing it at another time adds another. The bar under the clip's name shows every keyframe, steps between them, and sets how the one at the playhead leads into the next: **Linear**, **Ease in**, **Ease out**, **Ease in and out**, or **Hold**. Keyframes stay with the picture or sound when the clip is split, trimmed, or retimed.

## Mix audio

Select a sound for its **Volume** and fades on the **Clip** tab and its tone on the **Sound** tab. Clear the selection for the **Mix** tab.

- **Crossfades.** Sounds on the same track may overlap; the overlap crossfades. One clip cannot completely cover another, and at most two can overlap on a track. **Equal power** fades, the default, keep crossfade loudness steady; **Linear** dips in the middle.
- **Sound.** **Low cut**, **Bass**, **Mid**, **Treble**, **High cut**, and **Noise reduction**, as in the gallery's audio editor, with their curve. Only Bass, Mid, and Treble can be keyframed. Selecting several clips sets their static values.
- **Noise reduction** is rendered on the server first; the clip plays unprocessed while the tab says **Preparing noise reduction...**, and the export reads that same render.
- **Levels.** **Mix** sets each audio track's level, as its header does, and the **Master** level.
- **Speech.** Click a track's microphone in **Mix** to mark it as speech. While one of its clips sounds, the other tracks lower to **Others at**, easing down just before the speech and back up afterward.
- **Meter.** The bars beside the tracks show the preview's level per channel, with its peak above them. The peak turns amber above -1 dB and stays on **Clip** at full scale; click it to clear it.

## Check the picture

The row under the picture plays, steps, and jumps from cut to cut, and holds what helps you judge the picture:

- **Export's frame** renders the frame at the playhead at full size with the export's renderer.
- **Scopes** show a luma waveform, an RGB histogram, and how much of the preview is crushed to black or clipped to white.
- **Compare** holds the current frame on the left of a divider, with the live picture on the right.
- **Safe areas** help position picture and text.
- **Size of the picture** switches between **Fit**, **100%**, and **200%**, and says how many pixels the monitor draws. `F` fills the window with the picture.
- **Playback** starts once the picture and sound at the playhead are ready (**Preparing media...**). If a video cannot keep up, frames are skipped rather than interrupting the sound. Scrubbing plays the sound under the playhead.

A note on the picture says when color adjustments cannot be drawn in the browser; the export applies them. A missing file, or one **the browser cannot play**, is drawn as a striped box with its name and listed under **Files**, the amber button in the top bar. **Try again** loads one again; **Make an H.264 copy** writes `<stem>-h264.mp4` beside a video and uses the copy in the project, leaving the original intact.

## Save and manage projects

Changes autosave. A new project is not written until the first edit.

| File | Holds | Saved in |
| --- | --- | --- |
| `<stem>-edit.video-project.json` | The editable draft | The project folder |
| `<export-name>.mp4.video-project.json` | A snapshot of the edit that made a whole-timeline export | Beside the export |

- **Names.** The stem comes from the initial video, or the project name when there is none; taken names get a number. An export is named like its project: `scene.mp4` produces the draft `scene-edit.video-project.json` with a project called `scene edit`, its export `scene edit.mp4`, and the snapshot `scene edit.mp4.video-project.json`.
- **Moving projects.** Drafts reference media in their folder, so keep a draft and its sources together.
- **Save conflicts.** **Not saved** offers **Try again**; **Changed in another window** offers **Save as a new draft**. If saving still fails when you leave, you can retry, stay, or exit and lose changes since the last save.
- **Versions...** in the project's menu keeps a named version, or restores one as a single undoable edit. Automatic checkpoints are also kept every ten minutes, the newest 30 in the app's database.
- **Duplicate project** saves a copy and continues editing the copy. **Delete project...** deletes the draft; its source media and exported videos remain.

### Missing or changed files

When files on the timeline are missing, or their size or modification date changed, the amber button in the top bar says how many and opens **Files**. Nothing is substituted automatically, and export waits until each is settled: **Replace with...** a file of the same media type from the current folder, or **Use it as it is now** when the change was intentional.

## Export video

**Export** renders from the source files to a new MP4 in the project folder, named like the project. If that name or one of its sidecars is taken, a number is added; nothing is overwritten.

| Setting | Choices |
| --- | --- |
| **File name** | The name before the `.mp4` suffix |
| **Part** | **Everything**, **Marked range**, or **Selected clips** |
| **Size** | **Like the project**, or **480p** to **2160p** (the short side, keeping the project's shape) |
| **Shape** | **Wide**, **Tall**, or **Square**; the picture is fitted without stretching |
| **Quality** | **Standard**, **High**, or **Small file**, each with its estimated size |
| **Sound** | **Limit peaks**, **Normalize**, or **As mixed**; see below |
| **Take over the caption** | Copies the caption of the video the project was started from; off by default, not for a part |

- **Selected clips** exports the span from the earliest selected start to the latest selected end, including other clips in that interval. Use **Marked range** for exact boundaries.
- **Parts** default to the project's name with `-range` and get no project snapshot or caption.

| Sound option | Processing |
| --- | --- |
| **Limit peaks** (default) | Holds true peaks at -1 dB so summed clips cannot clip |
| **Normalize** | Applies one gain to bring the whole mix to -14 LUFS, then limits true peaks at -1 dB |
| **As mixed** | Leaves the mix unprocessed; a loud mix can clip |

Progress and **Stop** are in the bar at the bottom. The message of a finished export gives its measured loudness and true peak, warns if the sound clips, and leads to the file. An export keeps running after you return to the gallery; a stopped or failed one leaves no output files. A whole-timeline export also writes its project snapshot beside the video, so later changes to the draft do not change that record.

## Keyboard shortcuts

On macOS, use `⌘` for `Ctrl`. Outside form controls, the editor uses its own keys; gallery shortcuts stay off while it is open, and dialogs and menus suspend these. The handles on the picture and on selected clips take the arrow keys when they have the focus.

### Playback and navigation

| Shortcut | Action |
| --- | --- |
| `Space` | Play or pause |
| `J` / `K` / `L` | Play backward / stop / play forward, faster with each press |
| `←` / `→` | Step one frame back / forward |
| `↑` / `↓` | Jump to the previous / next cut |
| `Home` / `End` | Go to the start / end |
| `I` / `O` | Mark in / out at the playhead |
| `M` | Add a marker at the playhead |
| `Shift+↑` / `Shift+↓` | Jump to the previous / next marker |
| `F` | Fill the window with the picture |
| `Escape` | Let go of one thing at a time: the full picture, the crop, the file in the monitor, the tool, then the selection and range |

### Tools, selection, and view

| Shortcut | Action |
| --- | --- |
| `V` / `B` / `R` | Select / Blade / Range |
| `T` / `N` | Edges: ripple / roll; press again for trim |
| `S` | Toggle snapping |
| `1` to `4` | Tabs of the selected clip |
| `+` / `-` | Zoom the timeline in / out (`Ctrl` + wheel zooms around the pointer) |
| `Shift+Z` | Show the whole project |
| `Ctrl+A` | Select every clip |
| `A` | Select clips starting at or after the playhead |
| `Shift+A` | The same, on the selected clips' tracks |
| `Enter` on a clip | Select it |
| `Shift+Enter` on a clip | Toggle its selection |
| `?` | List the shortcuts |

### Editing and clipboard

| Shortcut | Action |
| --- | --- |
| `Ctrl+B` | Split at the playhead |
| `Delete` or `Backspace` | Delete the selected clips, dissolve, or gap |
| `Shift+Delete` or `Shift+Backspace` | Take out the range, the selected clips, or the gap, and close up |
| `Ctrl+D` | Duplicate the selected clips |
| `,` / `.` | Nudge selected clips one frame earlier / later |
| `Q` / `W` | Trim the start / end to the playhead |
| `Shift+Q` / `Shift+W` | The same, and what follows moves along |
| `Ctrl+C` / `Ctrl+X` / `Ctrl+V` | Copy / cut / paste clips at the playhead |
| `Ctrl+Shift+V` | Paste settings onto the selected clips |
| `Ctrl+Z` | Undo |
| `Ctrl+Shift+Z` or `Ctrl+Y` | Redo |
