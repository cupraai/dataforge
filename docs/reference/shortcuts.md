# Keyboard shortcuts

[Documentation](../README.md)

Complete keyboard shortcut reference across every DataForge workspace. Press `?` outside any text field to open the live shortcut sheet for the active view.

> [!TIP]
> On macOS, substitute `⌘` for `Ctrl` and `⌥` for `Alt` (caption word completion remains `Ctrl+Space`). Plain single-letter shortcuts are ignored while typing in a text field, and `Escape` always unwinds the innermost overlay or menu before closing a dialog.

- [Global and folders](#global-and-folders)
- [Gallery and selection](#gallery-and-selection)
- [Inspector, Focus view, and Review](#inspector-focus-view-and-review)
- [Text and Ideogram JSON editors](#text-and-ideogram-json-editors)
- [Quick editors and scrubbable inputs](#quick-editors-and-scrubbable-inputs)
- [Workflows and LoRA showcase](#workflows-and-lora-showcase)
- [Video editor](#video-editor)
- [Studio](#studio)

## Global and folders

| Shortcut | Action |
| --- | --- |
| `Ctrl+P` | Open or close **Quick actions** |
| `Ctrl+F` or `/` | Focus gallery search |
| `Ctrl+B` | Show or hide the sidebar |
| `Ctrl+,` | Open **Settings** |
| `Ctrl+Z` | Gallery: undo the latest delete or move |
| `Ctrl+Enter` | Start the open job in the Job sheet |
| `Enter` | Confirm an open confirmation dialog |
| `Escape` | Close the active menu, overlay, dialog, or viewer |
| `?` | Show keyboard shortcuts |
| `Alt+↑` | Go to the parent folder |
| `Alt+Home` | Go to the home folder |
| `Alt+N` | Create a new folder |
| `Alt+H` | Show or hide hidden folders |

## Gallery and selection

| Shortcut | Action |
| --- | --- |
| `Ctrl+1` / `Ctrl+2` / `Ctrl+3` | Switch view: **Cards** / **Pictures only** / **List** |
| `Ctrl+Shift+1` / `Ctrl+Shift+2` / `Ctrl+Shift+3` | Badges: labels on picture / symbols beside name / hidden |
| `Ctrl+click` | Toggle file selection and enter selection mode |
| `Shift+click` | Select range from anchor to clicked file |
| `Ctrl+A` | Select all visible files |
| `Delete` or `Backspace` | Delete selected files (after confirmation) |
| `Escape` | Clear selection |

## Inspector, Focus view, and Review

| Shortcut | Action |
| --- | --- |
| `←` / `→`, `Home` / `End` | Previous / next, first / last item (in Candidates Slider, `←`/`→` nudges focused divider by 5%) |
| `U` / `Shift+U` | Inspector: next / previous uncaptioned file |
| `I` / `Shift+I` | Inspector: next / previous file with a caption issue |
| `M` | Inspector: move file to another folder |
| `X` | Inspector: select or deselect file |
| `R` | Inspector: save caption and resolve caption issue |
| `E` | Inspector & Quality review: open quick editor |
| `F2` | Inspector: rename file |
| `S` | Inspector: star or unstar file |
| `C` | Inspector & video editor: save current frame as JPG |
| `F` | Inspector: toggle full-bleed **Focus** view |
| Wheel, `+` or `=` / `-` | Focus view, Review, Studio Focus, and Fill: zoom image in / out around pointer (click toggles zoom and drag pans in media views; left-drag paints and middle-drag pans in Fill) |
| `1` / `0` | Zoom image to `100%` / fit to stage |
| `Space` (hold) | Review > Candidates (Slider and Flip): hold to view the current original (**Now**) |
| `Ctrl+Enter` | Inspector: save and go to next file. Review: resolve issue / keep duplicate / accept candidate / keep quality file |
| `Ctrl+Shift+Enter` | Inspector: save and go to next uncaptioned file |
| `Ctrl+Backspace` | Review > Candidates: reject candidate |
| `1`–`9` | Review > Duplicates: select keeper with that number |
| `Delete` or `Backspace` | Inspector & Quality review: delete file (after confirmation) |

## Text and Ideogram JSON editors

Applies to captions, `.sysprompt`, `.captionrules`, and ComfyUI prompts:

| Shortcut | Action |
| --- | --- |
| `Ctrl+F` | Open find & replace bar inside the focused editor |
| `Enter` / `Shift+Enter` | Inside Find: next / previous match. Inside Replace: replace next match |
| `F3` | Jump to next match from inside the text |
| `Ctrl+Space` | Show word or JSON key completions; in Ideogram JSON, open the inline box, color, or choice popover at cursor |
| `Escape` | Close completion popup or find bar, or clear selected Ideogram element, before closing the surrounding panel |
| Arrow keys | In Focus view: nudge selected Ideogram bounding box (`Shift` for larger steps) |

## Quick editors and scrubbable inputs

| Shortcut | Action |
| --- | --- |
| `1`–`7` | Switch tools in the right tool rail (`1`–`5` images, `1`–`6` audio, `1`–`7` video) |
| `Ctrl+Z` | Undo last edit step before Apply (or undo last stroke while painting in Fill) |
| `Ctrl+Shift+Z` or `Ctrl+Y` | Redo edit step |
| `Ctrl+Enter` | Apply edits |
| Arrow keys | Nudge focused crop, mask, trim handle (1 frame, or 1 s with `Shift`), or slider |
| `Home` / `End` | Move focused video trim handle to start / end |
| `Delete` or `Backspace` | Remove focused mask region |
| `B` / `E` | Fill: switch between Paint and Erase |
| `[` / `]` or `Alt`+wheel | Fill: decrease / increase brush size |
| Middle-drag | Fill: pan zoomed canvas |
| `Enter` | Fill: start generation from the instruction field |
| Hold picture | Fill: preview image before generated fill |
| Drag number sideways | Scrub numeric field (`Shift` = 10× faster, `Alt` = 10× finer, `Escape` = revert drag) |
| `↑` / `↓` (typing number) | Step value (`Shift+↑` / `Shift+↓` for 10× step; `Escape` cancels draft) |

## Workflows and LoRA showcase

| Shortcut | Action |
| --- | --- |
| `Alt+↑` / `Alt+↓` | Move focused workflow step or LoRA showcase item up / down |

## Video editor

Gallery shortcuts stay inactive while the video editor is open. See also [Video editor: Settings, export & reference](../video-editor/reference.md#keyboard-shortcuts).

| Shortcut | Action |
| --- | --- |
| `Space` | Play or pause |
| `J` / `K` / `L` | Shuttle backward / stop / forward (press repeatedly for faster speeds) |
| `←` / `→` | Step one frame back / forward |
| `↑` / `↓` | Jump to previous / next cut |
| `Home` / `End` | Go to start / end of timeline |
| `I` / `O` | Mark in / out at playhead |
| `M` | Add marker at playhead |
| `Shift+↑` / `Shift+↓` | Jump to previous / next marker |
| `F` | Fill window with preview monitor |
| `V` / `B` / `R` | Select / Blade / Range tool |
| `T` / `N` | Edges: Ripple / Roll (press again for Trim) |
| `S` | Toggle snapping |
| `1`–`4` | Switch inspector tabs of selected clip |
| `+` or `=` / `-` | Zoom timeline in / out (`Ctrl`+wheel zooms around pointer) |
| `Shift+Z` | Fit whole project on timeline |
| `Ctrl+A` | Select every clip |
| `A` / `Shift+A` | Select clips at or after playhead (all tracks / selected clips' tracks) |
| `Enter` / `Shift+Enter` | Timeline clip: select / toggle. Focused title handle: `Enter` edits text. Media item: `Shift+Enter` adds to timeline |
| `Ctrl+B` | Split at playhead |
| `Delete` or `Backspace` | Delete selected clips, dissolve, or gap |
| `Shift+Delete` or `Shift+Backspace` | Close gap / remove range or selected clips and ripple |
| `Ctrl+D` | Duplicate selected clips |
| `,` / `.` | Nudge selected clips one frame earlier / later |
| `Q` / `W` | Trim clip start / end to playhead (`Shift+Q` / `Shift+W` ripples) |
| `Ctrl+C` / `Ctrl+X` / `Ctrl+V` | Copy / cut / paste clips at playhead |
| `Ctrl+Shift+V` | Paste settings onto selected clips |
| `Ctrl+Z` / `Ctrl+Shift+Z`, `Ctrl+Y` | Undo / redo (also works while a slider is focused) |
| `Ctrl+Enter` | Start export (inside Export dialog) |
| `Escape` | Unwind: fullscreen → crop → Export's frame → Source tab → active tool → selection & range |

## Studio

See also [Studio: Render settings, workflows & reference](../studio/workflows-and-settings.md#keyboard-shortcuts).

| Shortcut | Action |
| --- | --- |
| `Alt+↑` / `Alt+↓` | Previous / next prompt |
| `Ctrl+Enter` | Render current prompt (in an empty project, add the first prompt) |
| `Ctrl+Shift+Enter` | Render all new, changed, and failed prompts |
| `Ctrl+Z` / `Ctrl+Shift+Z`, `Ctrl+Y` | Undo / redo |
| `@` | Name a reference (`↑`/`↓` choose, `Enter` or `Tab` insert) |
| `+` or `=` / `-` / `1` / `0` | Focus view (images): zoom in / out / `100%` / fit |
| `Space` | Story player: play / pause |
| `←` / `→` | Story player: previous / next take |
| `Home` / `End` | Story player: first / last take |
| `Escape` | Close `@` picker / cancel new part name; in Focus, blur field then return to Prompts; exit Story player |
| `?` | Show shortcut sheet |
