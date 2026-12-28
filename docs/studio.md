# Studio

[Documentation](README.md)

Write a story of many prompts and render it with ComfyUI in one project: images, videos, and sounds along the top as references, a row per prompt with its takes beside it, and render settings that all of them share. **Prompts**, **Focus**, and **Story** at the top switch between writing, working on a single prompt, and the whole sequence.

To try it, open `studio_project` in [`sample_media/`](../sample_media/). Its workflow, [`example_storyboard.json`](../comfy_workflows/example_storyboard.json), needs no model: it puts the references beside a card in the color of the seed, and ignores the text.

- [Start a project](#start-a-project)
- [References](#references)
  - [Slots](#slots) · [Names in prompts](#names-in-prompts)
- [Prompts and parts](#prompts-and-parts)
- [Rendering](#rendering)
  - [Takes](#takes) · [What changed](#what-changed)
- [Focus: one prompt, large](#focus-one-prompt-large)
- [Story: the takes in order](#story-the-takes-in-order)
- [Render settings](#render-settings)
  - [Several workflows](#several-workflows)
- [Save and manage projects](#save-and-manage-projects)
- [Keyboard shortcuts](#keyboard-shortcuts)

## Start a project

In the sidebar, choose **Studio**. The dialog asks for a name, a ComfyUI workflow, and whether to take the folder's files along as references. The first prompt is written right on the empty page; **Paste a list** makes a prompt of each paragraph instead.

- **Workflows.** Every [preset](comfyui.md#write-a-preset) with a `DataForge Prompt` node is listed. Its loaders decide which references a prompt takes, its other titled nodes which settings there are. A story can get [more of them](#several-workflows) later.
- **Continue a story.** Open it on the gallery's shelf, or with **Open a project...** in the menu beside the project's name, which lists the projects of every folder.

## References

References stand on the shelf by media type, as workflows take them. **Add** offers the files of the project's folder that are not in the project yet. A take can become a reference too, in [Focus](#focus-one-prompt-large).

Click a reference to change it:

- **Name.** What prompts call it, as `@name`. Renaming changes the prompts too.
- **Description.** What the name stands for in models that have no tags for references.
- **Use in every prompt.** Joins every prompt after the references of its type that the prompt has itself, such as a style image or a narrator's voice.
- **Plugged in at.** The numbers of the prompts that use it; click one to go there. Pointing at a reference lights those prompts up.
- **Replace...** and **Remove.** The file itself stays where it is. A reference whose file left the folder is marked until it is replaced or the file is back.

### Slots

Drag a reference onto a prompt, or click **+ Image**, **+ Video**, or **+ Audio** in it. Each reference stands in a numbered slot, `Image 3` for the loader `DataForge Image 3`.

- **Slots keep their number.** Taking a reference out leaves its slot empty. The × of an empty slot closes the gap.
- **Any slot.** Click a slot to see all of them and choose what stands where. Dropping onto a filled slot replaces it; two references of the same prompt trade places.
- **Slots with a role**, such as `DataForge First frame`, or the start file of `DataForge Input`, take one file each.

### Names in prompts

Type `@` in a prompt for a list of the references. A reference that is named is plugged in where there is room, also in pasted text. A name marked in amber is not plugged in.

The model does not read `@Mara`. **Send @Mara as** in the render settings decides what it gets:

- **Tag**, where the workflow's model numbers its references. MiniMax H3 gets `<Picture 1>`, `<Video 1>`, or `<Audio 1>`. The model counts what it is given, so empty slots are left out, and a video's own sound counts before the audio files.
- **Description**: the reference's description the first time a prompt names it, and its name after that. References without a tag, or not plugged in, are always sent this way.

## Prompts and parts

- **Add.** Use the buttons at the end, or point between two prompts to add one right there. **Start a part here** puts a heading there; the prompts below it, up to the next heading, belong to the part.
- **Arrange.** Drag a prompt by its number and a part by the grip before its name, or use **...** on either. Dropping a prompt on a folded part moves it to the end.
- **Remove a part.** **Join with** and **Remove the heading** keep its prompts, **Delete part and N prompts** does not.
- **Overview.** The strip above the prompts has one tick per prompt. Click it to jump.
- **Show.** **To render** and **Rendered** beside the strip leave out the other prompts.
- **Undo.** Every change can be undone, also from inside a text. What was moved or deleted last can be taken back from the bar at the bottom.

## Rendering

**Render** at the top renders every prompt that is new, changed, or failed, and says how many there are. Its menu renders only the failed ones, the current one, or all of them, and says about how long that takes once each workflow has rendered something. A part's heading and each prompt have a **Render** button of their own.

- **Several prompts** run one after another as one job in [Activity](user-guide.md#activity), also while Studio is closed. Those of one workflow go together, so ComfyUI does not change models in between. **Stop** in the bar at the bottom ends the one being rendered and drops the rest.
- **A single prompt** goes next, right after the one ComfyUI is working on.
- **Edits count until a prompt's turn comes.** A waiting prompt is rendered as it is saved then.
- **A failed prompt** shows ComfyUI's reason and **Try again**. The prompts behind it still run.

### Takes

Every render adds a take and never replaces one. The newest stands for its prompt; click another one below the picture to pick it instead, until the next take is rendered. Click the picture to open it in [Focus](#focus-one-prompt-large).

Takes are saved in a folder named like the project file, beside it. What each was made with lies next to it in a `.take.json` file, which moves, copies, and goes with it. A take that is moved to another folder leaves the project. **Show the files** in the menu beside the project's name opens the folder in the gallery.

### What changed

A prompt that would render differently now than its take did says so, such as **Prompt changed** or **Images and Steps changed**. Taking the change back clears it. A reference counts as changed when its file was edited, a seed only when a fixed one was entered.

## Focus: one prompt, large

**Focus** shows the take of one prompt as large as there is room, with all of its takes in a row below. Its text, references, and settings are in the panel on the right. The arrows above the picture and `Alt+↑` / `Alt+↓` go to the other prompts, `Escape` goes back to the list. Scroll over a picture to zoom.

The buttons beside the takes work on the one on show:

- **Compare two takes** puts another one next to it. Clips play in step. Click any other take below to compare with that one, and **Use this take** to pick it.
- **Keep this seed** renders the prompt with the same seed from now on. Click it again to let go.
- **Use as a reference** adds the take to the project's references, for the prompts that go on from there.
- **Go back to this take's prompt** brings back the text, references, and settings the prompt had then. What all prompts share stays as it is; the bar at the bottom names what still differs.
- **Delete this take...** deletes its file, with **Undo** where there is a Recycle Bin or Trash. It says so when the take is a reference, and which prompts need it.

**What ComfyUI gets** in the panel shows the exact text a render sends, with its tags and what is added to every prompt, and the text the take got if that was another one.

## Story: the takes in order

**Story** shows the takes that stand for their prompts, part by part, with a gap for each prompt that has none. An amber dot marks a prompt that has changed since.

- **Arrange.** Drag a picture to another place, or onto a part's heading to start that part with it.
- **Look closer.** Point at a clip to play it. Double-click a picture to open it in Focus.
- **Play the story** runs through all takes over the whole window: clips with their sound, pictures for three seconds each. Click a segment of the bar to jump. `Space` pauses, `←` and `→` step, `Escape` closes.

### Hand the takes to the video editor

**Make a video project**, in Story and in the menu beside the project's name, opens the [video editor](video-editor.md) with the takes on show: one after the other on V1, their sound linked on A1, pictures for five seconds each, and a marker where each part begins. The first clip sets the frame size and rate.

The video project is saved beside the takes, and each time a new one is made, so an edit is never overwritten. Later takes do not reach it by themselves; **Replace** a clip there with the newer file. Takes in formats the video editor cannot use, such as GIF, are left out.

## Render settings

The panel on the right holds what all prompts share; in Focus it is the second tab. An empty field runs the value saved in the preset; an empty seed is a new one each time.

- **Per prompt** gives a setting a field on every prompt. Left empty there, the shared value applies. Length and seed start out ticked.
- **Added to every prompt** is sent after each prompt, such as a style.
- **Takes per render** makes up to eight takes at once. A fixed seed counts up from take to take.
- **File names** can use `{number}`, `{title}`, `{part}`, and `{project}`; the take's number follows. Files that are already there keep their names.
- **Save the prompt as caption** writes each take's prompt beside it, with plain names in place of tags.
- **Use another preset**, beside a workflow's name, changes it at any time. References and settings the new preset has too are kept.
- **Show the workflow map** draws the [map](comfyui.md#the-workflow-map) with what the current prompt puts into it.

### Several workflows

**+** beside **Workflow** adds another preset to the story, such as one for stills and one for clips. Each has settings of its own; the added text and the output are the same for all.

- **Choose** what renders a prompt under **Workflow** in its **...** menu or in Focus, and for all prompts of a part in the part's menu. New prompts take the workflow of the one above. A prompt that is not rendered with the first workflow shows the name of its own.
- **References move along.** They keep a slot of the same name and type, else they go where there is room. The bar at the bottom names what found none, with **Undo**.
- **The panel follows** the prompt you work on. Click another workflow to see its settings.
- **Merge or remove.** **Use another preset** with one that is in the story already moves the prompts there. The × removes a workflow without prompts.

## Save and manage projects

Changes autosave to `<name>.studio-project.json` in the project's folder. References are named in it, not copied, so keep the project, its files, and the folder of its takes together.

- **Save conflicts.** **Not saved** offers **Try again**; **Changed in another window** offers **Save as a new project**.
- **Duplicate project** saves a copy and continues in it. **Delete project...** deletes the project file; its references and takes remain.

## Keyboard shortcuts

On macOS, use `⌘` for `Ctrl` and `⌥` for `Alt`.

| Key | Action |
| --- | --- |
| `Alt+↑` / `Alt+↓` | Previous / next prompt |
| `Escape` | From Focus back to the prompts |
| `Ctrl+Enter` | Render this prompt; in an empty project, add the first one |
| `Ctrl+Shift+Enter` | Render what is new, changed, or failed |
| `Ctrl+Z` / `Ctrl+Shift+Z`, `Ctrl+Y` | Undo / redo |
| `@` | Name a reference; `↑` and `↓` choose, `Enter` or `Tab` takes it |
| `Space`, `←` / `→` | While the story plays: pause, previous / next take |
| `?` | List the shortcuts |
