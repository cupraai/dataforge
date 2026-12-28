# Studio

[Documentation](README.md)

Write a story of many prompts for ComfyUI in one project: images, videos, and sounds along the top as references, a row per prompt, and render settings that all of them share.

> [!NOTE]
> Studio writes and arranges stories. It cannot render them yet; until then, [Run ComfyUI workflow](comfyui.md#generate-media) runs a single prompt.

- [Start a project](#start-a-project)
- [References](#references)
  - [Slots](#slots) · [Names in prompts](#names-in-prompts)
- [Prompts and parts](#prompts-and-parts)
- [Render settings](#render-settings)
- [Save and manage projects](#save-and-manage-projects)
- [Keyboard shortcuts](#keyboard-shortcuts)

## Start a project

In the sidebar, choose **Studio**. The dialog asks for a name, a ComfyUI workflow, and whether to take the folder's files along as references. The first prompt is written right on the empty page; **Paste a list** makes a prompt of each paragraph instead.

- **Workflows.** Every [preset](comfyui.md#write-a-preset) with a `DataForge Prompt` node is listed. Its loaders decide which references a prompt takes, its other titled nodes which settings there are.
- **Continue a story.** Open it on the gallery's shelf, or with **Open a project...** in the menu beside the project's name, which lists the projects of every folder.

## References

References stand on the shelf by media type, as workflows take them. **Add** offers the files of the project's folder that are not in the project yet.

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

## Prompts and parts

- **Add.** Use the buttons at the end, or point between two prompts to add one right there. **Start a part here** puts a heading there; the prompts below it, up to the next heading, belong to the part.
- **Arrange.** Drag a prompt by its number and a part by the grip before its name, or use **...** on either. Dropping a prompt on a folded part moves it to the end.
- **Remove a part.** **Join with** and **Remove the heading** keep its prompts, **Delete part and N prompts** does not.
- **Overview.** The strip above the prompts has one tick per prompt. Click it to jump.
- **Undo.** Every change can be undone, also from inside a text. What was moved or deleted last can be taken back from the bar at the bottom.

## Render settings

The panel on the right holds what all prompts share. An empty field runs the value saved in the preset; an empty seed is a new one each time.

- **Per prompt** gives a setting a field on every prompt. Left empty there, the shared value applies. Length and seed start out ticked.
- **Added to every prompt** is sent after each prompt, such as a style.
- **Workflow** can be changed at any time. References and settings the new preset has too are kept. The button beside it draws the [workflow map](comfyui.md#the-workflow-map) with what the current prompt puts into it.

## Save and manage projects

Changes autosave to `<name>.studio-project.json` in the project's folder. References are named in it, not copied, so keep the project and its files together.

- **Save conflicts.** **Not saved** offers **Try again**; **Changed in another window** offers **Save as a new project**.
- **Duplicate project** saves a copy and continues in it. **Delete project...** deletes the project file; the files it uses as references remain.

## Keyboard shortcuts

On macOS, use `⌘` for `Ctrl` and `⌥` for `Alt`.

| Key | Action |
| --- | --- |
| `Alt+↑` / `Alt+↓` | Previous / next prompt |
| `Ctrl+Z` / `Ctrl+Shift+Z`, `Ctrl+Y` | Undo / redo |
| `Ctrl+Enter` | Add the first prompt |
| `@` | Name a reference; `↑` and `↓` choose, `Enter` or `Tab` takes it |
| `?` | List the shortcuts |
