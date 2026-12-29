# Studio: Render settings, workflows & reference

[Documentation](../README.md) · [Studio](index.md)

Detailed reference for shared and per-prompt render settings, multi-workflow stories, `@mention` expansion, file naming templates, `.take.json` storage, save conflicts, limits, and keyboard shortcuts.

- [Render settings](#render-settings)
- [Several workflows in one story](#several-workflows-in-one-story)
- [How @mentions reach ComfyUI](#how-mentions-reach-comfyui)
- [Project files, takes folder, and save conflicts](#project-files-takes-folder-and-save-conflicts)
- [Limits](#limits)
- [Keyboard shortcuts](#keyboard-shortcuts)

## Render settings

The right-hand **Render settings** panel (the second tab in **Focus**) configures everything shared across a workflow's prompts. Leaving an input empty runs the value saved inside the ComfyUI preset; leaving **Seed** empty draws a fresh random seed every render.

| Control | Behavior |
| --- | --- |
| **Per prompt** checkboxes | Exposes a workflow input as an override field directly on every prompt row (an empty prompt field inherits the shared value). **`Seed`**, **`Length`**, and **`Duration`** start checked by default whenever present in the preset |
| **Added to every prompt** | Text appended after every prompt across all workflows in the project (for example, shared style, lighting, or camera notes) |
| **Takes per render** | Generates `1`–`8` takes per prompt in one render; a fixed seed counts up by 1 for each take |
| **File names** | Template for take filenames (default `{number}_{title}`), supporting `{number}`, `{title}`, `{part}`, and `{project}` followed automatically by `_take<N>`. The panel shows a live `Next:` path preview. Existing files keep their names when the template changes |
| **Save the prompt as caption** | Writes a caption file beside each rendered take using plain reference names in place of model tags |
| **Use another preset** | Swaps the workflow's ComfyUI preset at any time while keeping every matching reference slot and input value |
| **Show the workflow map** | Opens the live [ComfyUI workflow map](../integrations/comfyui.md#the-workflow-map) populated with the current prompt's text, references, and inputs |

> [!TIP]
> Numeric workflow inputs can be [dragged sideways](../guides/gallery.md#quick-actions-and-scrubbable-numbers) (`Shift` for 10× faster, `Alt` for 10× finer, `Escape` to cancel). **Seed** is typed only.

If a preset file is deleted or moved out of `comfy_workflows/`, Studio keeps every prompt's data intact and shows an inline warning prompting you to either restore the file or choose another preset with **Use another preset**.

## Several workflows in one story

Click **`+`** beside **Workflow** in **Render settings** to attach additional ComfyUI presets to the same project (up to **20 workflows**)—for instance, one preset for keyframe stills and another for image-to-video clips. Each workflow maintains its own shared settings and **Per prompt** checkboxes, while **Added to every prompt** and **Output** settings apply project-wide.

- **Assigning workflows.** Pick a prompt's workflow from its `...` menu (**Workflow**) or inside **Focus**, or assign all prompts of a part from the part's menu. Newly inserted prompts inherit the workflow of the prompt above them. Prompts not using the story's primary workflow display their workflow name badge.
- **Reference migration.** Switching a prompt to another workflow carries its references into slots of the same name and media type first, then into open slots of the matching type. If any reference does not fit, the bottom status bar names it with an **Undo** button.
- **Following panel.** The **Render settings** panel follows whichever prompt you are editing; click any workflow in the **Workflow** list to inspect or edit its settings directly.
- **Merge or remove.** Selecting an already-attached preset via **Use another preset** merges those prompts into the existing workflow entry. Click `×` on a workflow with zero assigned prompts to remove it.

## How @mentions reach ComfyUI

ComfyUI models never see raw `@Name` tokens. **Send @name as** in each workflow's settings controls how mentions expand:

| Mode | What ComfyUI receives |
| --- | --- |
| **Tag** | Expands plugged-in references into the model's native numbered reference tag—for example, `MiniMaxH3ReferenceToVideo` receives `<Picture 1>`, `<Video 1>`, or `<Audio 1>`. Empty slots are omitted from numbering, and a plugged-in video's own audio track counts ahead of standalone audio files |
| **Description** | Replaces the first mention of `@Name` in a prompt with the reference's **Description**, and subsequent mentions in the same prompt with its plain **Name** |

> [!NOTE]
> Workflows whose nodes do not support numbered reference tags—and any reference mentioned in text without being plugged into a slot—always fall back to **Description** mode. You can verify the exact text before rendering under **What ComfyUI gets** in [Focus](index.md#focus-inspect-and-compare-takes).

## Project files, takes folder, and save conflicts

Studio autosaves continuously to `<project>.studio-project.json` inside the open folder.

- **Takes folder.** Rendered takes save into `<project>/` beside the project file. If a project is named `staging`, `watermarked`, or `.backup`, Studio uses `<project>-takes/` instead so takes never collide with DataForge's reserved subfolders.
- **`.take.json` sidecars.** Every take stores its seed, duration, resolved text, recipe (used for **What changed** detection), and original written prompt in `<take-name>.take.json` beside the media file. This record travels automatically when you copy, move, rename, or delete the take inside DataForge; moving a take to another folder detaches it from the project.
- **Keep project, references, and takes together.** The project JSON references filenames inside its folder rather than copying source files.
- **Project menu.** Click the project name in the top bar for **Open a project...**, **Duplicate project**, **Make a video project**, **Show the files** (opens the takes folder in the gallery), **Shortcuts**, and **Delete project...** (removes only the `.studio-project.json` file, leaving references and takes untouched).

> [!WARNING]
> **Save conflicts and unsaved exits.** If saving fails (**Not saved**), click **Try again**. If another window edited the project (**Changed in another window**), click **Save as a new project**. Leaving Studio while unsaved prompts you to **Retry save** / **Save as new**, **Cancel**, or **Exit**—choosing **Exit** permanently discards all unsaved changes.

## Limits

| Item | Limit |
| --- | --- |
| Workflows per project | 20 |
| References per project | 200 |
| Prompts + parts per project | 1,000 |
| Takes per render | 1–8 |
| Prompt, description, or added text length | 20,000 characters |
| Reference name | 60 characters (unique ignoring case; cannot contain `@` or line breaks) |
| Prompt title or part name | 120 characters |
| File name template | 100 characters |

## Keyboard shortcuts

On macOS, use `⌘` for `Ctrl` and `⌥` for `Alt`.

| Shortcut | Action |
| --- | --- |
| `Alt+↑` / `Alt+↓` | Jump to previous / next prompt |
| `Escape` | Close `@` list or cancel new part name; in Focus, blur active text field, then return to **Prompts**; in Story player, exit playback |
| `Ctrl+Enter` | Render current prompt (in an empty project, adds the first prompt) |
| `Ctrl+Shift+Enter` | Render all new, changed, and failed prompts |
| `Ctrl+Z` | Undo (works inside prompt text too) |
| `Ctrl+Shift+Z` or `Ctrl+Y` | Redo |
| `@` | Open reference picker (`↑`/`↓` choose, `Enter` or `Tab` insert) |
| `+` or `=` / `-` / `1` / `0` | In Focus (images): zoom in / out / 100% / fit (scroll wheel also zooms) |
| `Space` | In Story player: play or pause |
| `←` / `→` | In Story player: previous / next take |
| `Home` / `End` | In Story player: first / last take |
| `?` | Show shortcut sheet |
