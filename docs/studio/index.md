# Studio

[Documentation](../README.md)

Write a story of many prompts and render it with ComfyUI in one unified workspace: shared images, videos, and audio along the top as references, prompts grouped into parts with live change tracking and non-destructive takes, and direct handoff to the [Video editor](../video-editor/index.md).

![DataForge Studio Prompts view showing shared references on the top shelf, prompts grouped into parts with @mentions, rendered takes, a Prompt changed indicator, and the Render settings panel.](../assets/images/studio-prompts.webp)

- [Try Studio right away](#try-studio-right-away)
- [Start or open a project](#start-or-open-a-project)
- [References and @mentions](#references-and-mentions)
  - [Slots](#slots) · [Naming references in prompts](#naming-references-in-prompts)
- [Prompts and parts](#prompts-and-parts)
- [Render prompts and manage takes](#render-prompts-and-manage-takes)
  - [What changed](#what-changed)
- [Focus: inspect and compare takes](#focus-inspect-and-compare-takes)
- [Story: sequence and play through](#story-sequence-and-play-through)
  - [Hand takes to the video editor](#hand-takes-to-the-video-editor)

For shared vs. per-prompt render settings, multi-workflow stories, `@mention` tag resolution, file naming templates, save conflicts, limits, and shortcuts, see [Studio: Render settings, workflows & reference](workflows-and-settings.md).

## Try Studio right away

Open `studio_project` on the shelf inside [`sample_media/`](../../sample_media/). Its bundled preset, [`example_storyboard.json`](../../comfy_workflows/example_storyboard.json), requires **no model downloads**—it stitches the plugged-in references beside a seed-colored card so you can explore references, parts, takes, Focus, and Story with a local ComfyUI server immediately.

## Start or open a project

- **New project.** Choose **Studio** in the sidebar. Name your project (defaults to `Untitled story`), select a ComfyUI workflow, and choose whether to import the folder's loadable media as references (pre-checked automatically when the folder holds 20 or fewer loadable files; hidden above 200 files). Write your first prompt directly on the empty canvas, or click **Paste a story** to import either plain blank-line-separated paragraphs or a Markdown file (`.md` / `.txt`, pasted, opened, or dropped) with chapters (`##`), scenes (`###`, with leading scene numbers stripped), and fenced prompt blocks (` ```text ... ``` `). Numbered reference tags (`<Picture 1>`, `<Video 1>`, `<Audio 1>`) are auto-matched to shelf references with dropdowns to adjust or keep literal, converting mapped tags into `@mentions` so each scene plugs in only the references it uses.
- **Eligible workflows.** Every [ComfyUI preset](../integrations/comfyui-presets.md#write-a-preset) containing a `DataForge Prompt` node appears in the picker. Its reference loaders define each prompt's media slots, and its custom `DataForge <name>` inputs become render settings. You can attach [additional workflows](workflows-and-settings.md#several-workflows-in-one-story) at any time.
- **Open an existing story.** Click it on the gallery shelf, or use **Open a project...** from the menu beside the project name (lists Studio projects across all folders).

The top bar switches between **Prompts**, **Focus**, and **Story**, includes toggle buttons to collapse or show the top **References** shelf and right **Render settings** / **Prompt** panel, and hosts the **Render** split button.

## References and @mentions

References sit along the top shelf grouped by media type (**Image**, **Video**, **Audio**). Click **+ Add** to bring in additional files from the project folder, or promote any rendered take into a reference from [Focus](#focus-inspect-and-compare-takes). Drag tiles within a media-type group to reorder them; each tile's badge shows its prompt usage count (or `All` when injected globally).

Click any reference tile to configure it:

| Field / action | Effect |
| --- | --- |
| **Name** | How prompts refer to it (`@Name`). Renaming automatically updates every prompt that mentions it |
| **Description** | Fallback text sent for models without reference tags (or when **Send @name as** is set to **Description**) |
| **Use in every prompt** | Automatically plugs the reference into every prompt after its own slots of that type (ideal for a recurring style image or narrator voice) |
| **Plugged in at** | Lists prompt numbers using this reference; click a number to jump there (hovering a reference highlights those prompts) |
| **Replace...** / **Remove** | Swaps or detaches the reference without touching files on disk; missing files stay flagged until replaced or restored |

### Slots

Drag a reference tile onto a prompt, or click **+ Image**, **+ Video**, or **+ Audio** inside the prompt row. Numbered loaders (`DataForge Image 1`, `DataForge Image 2`, ...) become numbered slots; role loaders (`DataForge First frame`, `DataForge Input`) hold one dedicated file each.

- **Slots preserve their numbers.** Removing a reference leaves its slot empty so later references keep their slot indices; click the empty slot's `×` to close the gap.
- **Swap or pick directly.** Click any slot to pick from all references; drop onto a filled slot to replace it, or drag two slots within the same prompt to swap them.

### Naming references in prompts

Type `@` inside any prompt to pick from the reference autocomplete menu (`↑`/`↓`, `Enter` or `Tab` to accept, `Escape` to dismiss). Mentioning a reference automatically plugs it into the next open slot of its kind—even in pasted text—and displays an inline thumbnail and slot badge beside `@Name` (click the badge to inspect, swap the mention, or unplug it). An amber `@name` with a **+ Plug** button warns that the reference is mentioned in text but not plugged into any slot (for example, when all slots are full).

Prompt editors also highlight dialogue spans (`<d>[English] Hello!</d>`), angle-bracket tags (`<Picture 1>`, `<Subject 1>`, `<scenetrans>`), speaker/cue markers (`(S1)`, `[Shot 1]`), structured section labels (such as `subject_definitions:`), and Ideogram JSON prompts with inline color, box, and choice widgets—without line numbers or folding gutters—and support `Ctrl+F` find and replace.

ComfyUI never sees raw `@Name` tokens—[Render settings](workflows-and-settings.md#how-mentions-reach-comfyui) controls whether mentions expand into model tags (such as `<Picture 1>`) or plain descriptions.

## Prompts and parts

- **Add prompts and parts.** Use the buttons at the bottom of the list, or hover between any two prompts to insert one inline or **Start a part here** (a heading grouping every prompt beneath it until the next part).
- **Organize and fold.** Drag prompts by their number and parts by the grip handle before their title, or use each row's `...` menu (**Duplicate**, **Insert a prompt below**, **Start a part here**, **Move up**, **Move down**, **Move to part**, **Workflow**, **Delete prompt**). Fold any part via its chevron (or **Fold all parts** / **Unfold all parts** in a part's `...` menu): folded parts display up to 12 mini take thumbnails and total duration for video/audio takes. Dropping a prompt onto a folded part appends it to that part's end.
- **Filter and jump.** Above the prompt list, switch between **All**, **To render**, and **Rendered** (each showing live counts; adding or pasting prompts switches back to **All**), click any tick on the overview strip to jump straight to that prompt, and use **Undo** / **Redo** (`Ctrl+Z` / `Ctrl+Shift+Z` / `Ctrl+Y`) across structural and text edits (deleted or moved items also offer an inline **Undo** in the bottom bar).
- **Remove a part.** Choose **Join with** or **Remove the heading** to keep the prompts inside, or **Delete part and N prompts** to remove them together.

> [!NOTE]
> Deleting a prompt, a part, or an entire Studio project removes it from the project file—**already-rendered take files remain safely on disk** in the takes folder.

## Render prompts and manage takes

The top-right **Render** split button displays how many prompts are **new, changed, or failed** (for example, **Render 2**). Open its menu for **New, changed and failed**, **Failed**, **This prompt**, or **All prompts** (which renders an extra take even for up-to-date prompts), together with estimated total time once each workflow has rendered at least once. Every part heading and prompt row also has its own **Render** button.

- **Batch vs. single prompt.** Rendering multiple prompts queues one job in **Activity** that keeps running even if you close Studio, grouping prompts by workflow so ComfyUI avoids unnecessary model reloads. Rendering a single prompt inserts it directly behind whichever prompt ComfyUI is currently running.
- **Late edits count.** Studio saves the project before launching (if saving fails, rendering does not start), and queued prompts read their latest saved text and settings right when their turn starts.
- **Stop and retry.** Click **Stop** in the bottom progress bar to cancel the active render and drop the remaining queue. Failed prompts display ComfyUI's error alongside **Try again** while subsequent prompts continue running.
- **Non-destructive takes.** Every render adds a new numbered take without overwriting earlier ones. The newest take stands for its prompt automatically; click an older take thumbnail below the preview to select it instead (until a newer render arrives). Click any take picture to jump straight into **Focus**.

### What changed

Whenever a prompt's current text, shared text, references (including edited reference files), workflow inputs, or fixed seed differ from what made its active take, Studio displays a clear amber diff label such as **Prompt changed** or **Images and Seed changed** (reverting the edit clears the badge; random seeds never trigger a change badge).

## Focus: inspect and compare takes

![DataForge Studio Focus view showing one take large, the take strip with seed and render duration, action buttons, and What ComfyUI gets expanded in the right panel.](../assets/images/studio-focus.webp)

**Focus** displays one prompt's active take as large as the viewport allows (supporting full image zoom with `+`/`=`, `-`, `1`, `0`, scroll wheel, and drag pan) with every take of that prompt lined up underneath, `<` / `>` navigation (`Alt+↑` / `Alt+↓`), and **Prompt** / **Render settings** tabs on the right. Press `Escape` to return to **Prompts** (if a text field is focused, the first `Escape` blurs it and the second returns to the list).

Each take displays **`Seed <N>, rendered in <time>`** and five actions:

- **Compare two takes:** Places another take side by side with synchronized playback (the comparison clip is muted so only the active take's audio plays). Click any take below to swap the comparison, and click **Use this take** to make it active.
- **Keep this seed:** Pins that take's exact seed onto the prompt (click again to unlock back to random).
- **Use as a reference:** Promotes the rendered take directly onto the project's **References** shelf for continuity in later shots.
- **Go back to this take's prompt:** Restores the exact text, plugged references, and per-prompt settings used for that take (shared project settings stay untouched; the bottom bar names anything that still differs).
- **Delete this take...:** Deletes the take file and its `.take.json` record (with **Undo** where Trash/Recycle Bin is supported).

> [!WARNING]
> Deleting a take that is currently used as a **Reference** warns you and lists every prompt that depends on it—those prompts will show a missing reference until replaced or restored from Trash. On drives without a Recycle Bin or Trash, take deletion is permanent.

Expand **What ComfyUI gets** in the right panel to inspect the exact resolved text that will be sent to ComfyUI (including expanded tags/descriptions and **Added to every prompt** text), alongside the text the current take actually received if they differ.

## Story: sequence and play through

![DataForge Studio Story view showing chosen takes arranged part by part with an amber changed dot, an unrendered gap, Play the story, and Make a video project.](../assets/images/studio-story.webp)

**Story** lays out the active take for every prompt in sequence, grouped by part—with amber dots marking prompts that changed since their take, and placeholders for prompts not rendered yet.

- **Reorder visually.** Drag any card to a new slot, or drop it onto a part's heading to move it to the start of that part.
- **Quick inspect.** Hover a video clip to play it inline; double-click any card to open it in **Focus**.
- **Play the story.** Runs full-window playback through every rendered take in order—playing video clips with sound, audio takes with waveform, and still images for 3 seconds each. Click any segment of the progress bar to jump (`Space` pauses, `←`/`→` step takes, `Home`/`End` jump to first/last take, `Escape` closes).

### Hand takes to the video editor

Click **Make a video project** (in **Story** or the project menu; enabled once at least one take exists) to assemble your story directly in the [Video editor](../video-editor/index.md):

- Active takes land sequentially on `V1`, linked audio on `A1`, stills at 5 seconds each, and a named marker at the start of every part. The first clip sets the video project's frame size and frame rate.

> [!NOTE]
> **Make a video project** saves a brand-new video project inside the takes folder every time—never overwriting a previous edit. Future Studio takes do not auto-update an existing video project (use **Replace** in the video editor to swap in a newer take). Takes in formats the video editor cannot import (such as GIF) are skipped and listed in a warning.

Continue to [Studio: Render settings, workflows & reference](workflows-and-settings.md) for render settings, multiple workflows, `@mention` tag rules, file naming templates, limits, and shortcuts.
