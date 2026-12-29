# Video editor

[Documentation](../README.md)

Assemble videos, still images, audio tracks, and titles on a multi-track timeline and export a clean MP4. Projects reference media directly inside the open folder—editing never copies or alters your source files.

![DataForge video editor showing Timeline and Source tabs beside the project name, a selected title with picture handles, named markers, cross-dissolves, speech ducking, and the Clip inspector.](../assets/images/video-editor.webp)

- [Start a project](#start-a-project)
- [Browse and add media](#browse-and-add-media)
  - [Insert and replace](#insert-and-replace)
- [Edit the timeline](#edit-the-timeline)
  - [Tracks](#tracks) · [Trim, ripple, and roll](#trim-ripple-and-roll) · [Gaps, ranges, and sync lock](#gaps-ranges-and-sync-lock) · [Markers](#markers)
- [Adjust picture, color, and titles](#adjust-picture-color-and-titles)
- [Animate with keyframes](#animate-with-keyframes)
- [Mix audio](#mix-audio)
- [Check the picture and playback](#check-the-picture-and-playback)

Need exact settings, timecode syntax, project versioning, export loudness rules, or every keyboard shortcut? Drill down into [Video editor: Settings, export & reference](reference.md).

## Start a project

- **From a video.** Open any video in the gallery inspector and click **Open in video editor** (or use the card action if enabled). The clip starts at `00:00` on `V1`, with linked sound on `A1` if it has audio.
- **Empty project.** Choose **Video editor** in the sidebar. New projects default to `1920 × 1080` at `24 fps`; the first video you add automatically sets the project's frame size, frame rate, and name. Click **Add all videos in order** to place every video in the folder end to end.
- **From a Studio story.** Choose **Make a video project** in [Studio](../studio/index.md#hand-takes-to-the-video-editor) to place all chosen takes on `V1` in order, with linked audio on `A1` and a marker at the start of every part.
- **Continue an edit.** Open any draft from the gallery shelf, or choose **Open a project...** from the menu beside the project's name (which lists drafts across every folder).
- **Restore from an export.** Opening an exported MP4 that has a `.video-project.json` snapshot restores that recorded timeline as a fresh draft.

**Workspace layout.** The top bar displays the project menu, **Timeline** and **Source** view tabs beside the project name, an amber **`N files to settle`** button whenever source files are missing or changed, panel toggles, and **Export**. Drag panel dividers to resize (double-click to reset). Below 1100 px wide, **Media** and the inspector slide over the picture one at a time. The status bar at the bottom reports pointer hints, why a blocked edit was refused, the measured duration of the current selection or range, and export progress.

## Browse and add media

Keep the files you want to edit in the project's folder (see [Supported sources](reference.md#supported-sources)). The left **Media** panel provides search, type filter tabs (**All**, **Video**, **Image**, **Audio** with live counts), tile/list view switching, a hover scrub across video tiles, checkmarks with usage counts for clips on the timeline, and a dashed-circle button to hide media already in use.

- **Preview in Source.** Click any file in **Media** to preview it on the **Source** tab (you can also switch to **Source** before picking a file). Mark a sub-range using `I` / `O`, the **In** / **Out** buttons, or the range strip handles; click **Use the whole file** (`×`) to clear the range. While **Source** is open, playback keys control the source clip and `Escape` returns to **Timeline**.
- **Add to timeline.** Click **Add to timeline** (or press `Shift+Enter` on a file in **Media**), double-click a file, or drag it onto a specific track and time. Added clips land at the playhead on the first free track of their kind without disturbing existing clips. Stills default to 5 seconds.
- **Add multiple files at once.** `Ctrl+click` or `Shift+click` files in order—**Add N in order** or dragging places them back to back as one undoable step.
- **Linked audio.** Adding a video with sound also requires an open audio track; move the playhead or add a track if all audio tracks are occupied.

### Insert and replace

| Action | Result |
| --- | --- |
| **Insert** | Opens space at the playhead and places the clip there |
| **Replace > Keep the speed** | Swaps the selected clip's source in place, keeping its start, track, look, volume, fades, and dissolves; a longer clip trims to the slot, a shorter one leaves a gap |
| **Replace > Fill the clip exactly** | Same as above, and retimes the replacement to fill the slot exactly (must fall within `0.25×`–`4×`) |

- **Insert** pushes clips after the playhead later on tracks with **Sync lock** enabled and splits clips crossing the playhead; linked clips move together, and a locked track blocks the insert.
- **Replace** refuses a shorter take that would break an existing dissolve. Replacing with a silent clip removes old linked audio; replacing with a clip that has audio replaces or adds linked sound on a free audio track.

## Edit the timeline

Clips stay anchored until you move them or ripple downstream clips. Dragging into another clip stops flush against it, with a hint beside the pointer if placement is blocked. Drag a selection marquee over empty track space (`Shift` adds to selection), or right-click any clip or gap for context actions—including **Show in Media**, which highlights the clip's source file and loads its exact in/out segment in **Source**.

- **Direct handles.** On a selected clip, drag top corners for fade-in/fade-out, drag the horizontal line on audio clips for volume, drag keyframe diamonds to retime them, and drag dissolve edges to change dissolve duration.
- **Slip.** `Alt+drag` inside a clip shifts which portion of the source file plays without moving the clip's timeline bounds.
- **Split.** Switch to **Blade** (`B`) to cut where you click, or press `Ctrl+B` to split at the playhead (splits selected clips, or all unlocked clips crossing the playhead when nothing is selected).
- **Linked sound.** A video and its audio track move, trim, split, retime, and delete together. Click **Unlink** on the **Clip** tab to separate them, or select one picture clip and one audio clip together to link them again.
- **Project overview strip.** Directly under the monitor, a full-project strip lets you click anywhere to jump and drag its viewport edges to zoom the timeline.

### Tracks

Video tracks composite top-down (place titles and overlays on higher tracks). Projects support up to **16 tracks**.

- Track headers provide collapse, visibility/mute/solo toggles, a track gain slider (with a live audio level bar behind the slider; double-click to reset to `100%`), and drag-to-reorder. Double-click a track's name to rename it.
- Open a track's `...` menu for **Rename**, **Fold to names** / **Unfold**, **Locked**, **Sync lock**, **Speech** (audio tracks), **Move up**, **Move down**, and **Remove track** (when empty).
- **Mute overrides solo.** Use **Track height** in the toolbar to cycle three lane heights, and toggle **Snapping** (`S`) to align edits with clip edges, the playhead, and markers.

### Trim, ripple, and roll

The **Edges** switch in the timeline toolbar sets what dragging a clip edge does:

| Mode | Shortcut | Behavior |
| --- | --- | --- |
| **Trim** | — | Resizes this clip without moving anything else |
| **Ripple** | `T` (or hold `Shift` while dragging) | Shifts everything after the edit by the same amount; rippling a clip's start keeps its timeline position and shifts its source in-point |
| **Roll** | `N` | Moves the shared cut between two adjacent clips without shifting surrounding clips |

Press `Q` / `W` to trim a clip's start / end directly to the playhead (`Shift+Q` / `Shift+W` ripples downstream clips along with the trim).

### Gaps, ranges, and sync lock

- **Delete vs. Close gap.** `Delete` / `Backspace` removes selected clips and leaves empty time. **Close gap** (`Shift+Delete` / `Shift+Backspace`) removes selected clips, a clicked gap, or a marked range and pulls downstream clips forward.
- **Ranges.** Mark a time range with **Range** (`R`), `I` and `O`, or `Shift+drag` on the ruler, then drag its ends to refine. Use ranges with **Close gap**, **Repeat**, or partial [Export](reference.md#export-video).
- **Sync lock** starts enabled on every track so ripples, inserts, and **Close gap** keep tracks aligned. Turn it off on tracks you want to stay anchored (linked picture and sound always stay together even if one track's sync lock is off).

> [!NOTE]
> A locked track blocks any ripple, insert, or close-gap edit that would alter its clips. Edges inside a dissolve or crossfade cannot be rippled or rolled—convert back to a cut or pull clips apart first.

### Markers

Press `M` to drop a marker at the playhead. Click a marker on the ruler to jump to it, or drag it to reposition. With nothing selected on the timeline, open the inspector's **Markers** tab to name, annotate, retime, filter, or delete markers. Edits snap to markers and never shift them.

## Adjust picture, color, and titles

Select any clip on the timeline (or click it directly in the preview monitor) to edit its tabs in the right inspector (keys `1`–`4`; a blue dot marks tabs with active changes):

| Selection | Inspector tabs (`1`–`4`) |
| --- | --- |
| Video or still image | **1** Clip · **2** Frame · **3** Color · **4** Effects |
| Audio | **1** Clip · **2** Sound |
| Title | **1** Text · **2** Clip · **3** Frame |
| Cross-dissolve | **Cross-dissolve** |
| Nothing selected | **Mix** · **Markers** |

> [!TIP]
> Double-click any slider or its label in the video editor to reset it. Every numeric value can also be typed directly or [dragged sideways](../guides/gallery.md#quick-actions-and-scrubbable-numbers) for finer control than the slider track.

- **Clip.** Exact **Start**, **From**, **Length**, and **Speed** (linked audio keeps pitch), fade-in/fade-out, and **Into the next clip** (**Cut** or **Dissolve**—choosing **Dissolve** pulls the next clip and downstream clips back to overlap; right-click also toggles dissolves). See [Exact timecode input](reference.md#exact-timecode-input).
- **Frame.** Under **Place**, choose **Fit** (letterboxed) or **Fill** (edge-to-edge), and adjust X/Y (`-200%`–`200%`), Scale (`5%`–`400%`), Rotation (`-180°`–`180°`), and Opacity (`0%`–`100%`)—or drag, scale, and rotate handles directly on the picture (snaps to center lines and 90° angles). Under **Crop**, set Left/Right/Top/Bottom (`0%`–`95%`) or click **On the picture** to drag edges interactively.
- **Color.** Full 15-slider grading with per-group resets, **Reset all color**, **Auto** frame analysis, and **Saved grades** (**Save this one** shares reusable grades across every project; deleting a saved grade offers an **Undo** toast).
- **Effects.** Built-in looks blended via **Strength**.
- **Titles.** Click **Title** in the toolbar to add a 3-second title on the topmost free video track. Edit copy, installed system font (missing fonts fall back to default), size, alignment, position, fill, and outline under **Text**—or drag on the picture and double-click (or press `Enter` on a focused handle) to edit text inline.
- **Multiple clips.** Selecting multiple clips shows shared settings (fades, scale, opacity, volume, still/title duration, saved grade) and applies changes to all of them as one undoable step.

> [!WARNING]
> Clicking **Reset place and crop** (on the **Frame** tab) or **Reset the equalizer** (on the **Sound** tab) also **clears every keyframe** set on those properties.

## Animate with keyframes

Position (`X`, `Y`), `Scale`, `Rotation`, `Opacity`, and audio `Volume`, `Bass`, `Mid`, and `Treble` all support keyframe animation (up to **200 keyframes** per property).

1. Move the playhead to the start point and click the **diamond** beside a property to add a keyframe.
2. Move the playhead elsewhere and adjust the property—a new keyframe is added automatically.
3. Use the keyframe bar under the clip name to jump between keyframes, click the amber **Go to clip** button whenever the playhead is outside the selected clip, and choose easing into the next keyframe: **Linear**, **Ease in**, **Ease out**, **Ease in and out**, or **Hold**.

Keyframes remain anchored to their media frames when clips are split, trimmed, or retimed.

## Mix audio

- **Crossfades.** Overlapping two audio clips on the same track automatically crossfades between them (at most two clips can overlap, and one cannot completely cover another). **Equal power** (default) keeps perceived volume constant; **Linear** dips slightly in the middle.
- **Sound tab.** Shapes clip tone with **Equalizer** (**Low cut**, **Bass**, **Mid**, **Treble**, **High cut** with live curve; only Bass/Mid/Treble are keyframable) and **Clean up > Noise** (server-rendered noise reduction—playback stays unprocessed while **Preparing noise reduction...** finishes, and export reuses the same render).
- **Mix tab.** Click the **Mix** button beneath the level meter (or deselect all clips) to control per-track gain (**Tracks**), **Under speech** ducking (**Others at**, default `25%`, easing over `0.3 s` before and after clips on any track marked with the **Speech** microphone icon), and **Everything > Master** (`0%`–`200%`).
- **Level meter.** Live stereo bars beside the timeline show channel levels and peak hold (amber above `-1 dB`, red **Clip** at full scale; click the peak readout to clear).

## Check the picture and playback

The transport and inspection bar beneath the monitor provides:

- **Playback & shuttle.** `Space` plays/pauses; `J` / `K` / `L` shuttle backward, stop, and play forward faster with repeated presses (the current speed displays on the Play button). **Repeat** loops the marked range—or the whole project when no range is set. Scrubbing plays audio under the playhead.
- **Export's frame.** Renders the exact frame at the playhead at full resolution through the backend export renderer.
- **Scopes.** Toggles live luma waveform (**Light, left to right**), RGB histogram (**Levels**), and clipped-pixel percentages (**Pure black** / **Pure white**).
- **Compare.** Freezes the current frame on the left half of a split divider while live playback continues on the right.
- **Safe areas.** Toggles action/title-safe framing guides.
- **Zoom & fullscreen.** Switch monitor size between **Fit**, **100%**, and **200%** (its tooltip shows rendered pixel size and notes `colors at <N> px` if preview color resolution is downsampled), or press `F` to fill the window.

> [!NOTE]
> If the browser cannot apply live WebGL color adjustments, an on-picture notice explains that export will still render them. Missing files or codecs the browser cannot play appear as striped placeholders and are listed under **`N files to settle`** in the top bar—click **Try again** to reload, or **Make an H.264 copy** to create `<stem>-h264.mp4` beside the original and switch the project to it without modifying the original.

Continue to [Video editor: Settings, export & reference](reference.md) for project settings, versioning, export loudness, limits, and keyboard shortcuts.
