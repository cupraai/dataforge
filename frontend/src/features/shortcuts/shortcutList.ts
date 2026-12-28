import { SHORTCUTS, type KeyChord, type ShortcutId } from "@/shared/lib/shortcuts";

export interface ListedShortcut {
  label: string;
  chords: readonly KeyChord[];
}

export interface ShortcutListGroup {
  title: string;
  rows: ListedShortcut[];
}

/** One of the app's shortcuts by its own name, or by another and with only one of its keys. */
function from(id: ShortcutId, label?: string, chord?: number): ListedShortcut {
  const { label: name, chords } = SHORTCUTS[id];
  return { label: label ?? name, chords: chord === undefined ? chords : [chords[chord]] };
}

/** Keys that belong to a control instead of the app, such as the find bar's. */
const own = (label: string, ...chords: KeyChord[]): ListedShortcut => ({ label, chords });

/** Two or more shortcuts that belong together, on one row with the first key of each. */
const together = (label: string, ...ids: ShortcutId[]): ListedShortcut => ({
  label,
  chords: ids.map((id) => SHORTCUTS[id].chords[0]),
});

/** By place, in the order a session meets them. The two project editors have lists of their own. */
export const SHORTCUT_LIST: readonly ShortcutListGroup[] = [
  {
    title: "Anywhere",
    rows: [
      from("commandPalette"),
      from("search"),
      from("settings"),
      from("undoLast"),
      from("toggleSidebar"),
      from("shortcuts"),
      from("runJob"),
      from("confirm"),
      from("close"),
    ],
  },
  {
    title: "Folders",
    rows: [
      from("parentFolder"),
      from("homeFolder"),
      from("newFolder"),
      from("toggleHiddenFolders"),
    ],
  },
  {
    title: "Gallery",
    rows: [
      from("displayLarge"),
      from("displaySmall"),
      from("displayList"),
      from("badgesFull"),
      from("badgesCompact"),
      from("badgesHidden"),
      from("selectAll"),
      from("deleteSelection"),
      from("clearSelection"),
    ],
  },
  {
    title: "Review",
    rows: [
      from("resolveOrAccept"),
      from("rejectCandidate"),
      from("reviewPreviousNext", "Previous in the queue", 0),
      from("reviewPreviousNext", "Next in the queue", 1),
      from("reviewFirstLast", "First in the queue", 0),
      from("reviewFirstLast", "Last in the queue", 1),
      from("pickKeeper"),
      own("Hold to see the other picture", { key: " " }),
    ],
  },
  {
    title: "One file",
    rows: [
      from("previousItem"),
      from("nextItem"),
      from("firstItem"),
      from("lastItem"),
      from("saveAndNext"),
      from("saveAndNextUncaptioned"),
      from("nextUncaptioned", "Next without caption", 0),
      from("nextUncaptioned", "Previous without caption", 1),
      from("nextIssue", "Next with an issue", 0),
      from("nextIssue", "Previous with an issue", 1),
      from("toggleFocusView"),
      from("editItem"),
      from("starItem"),
      from("toggleSelectItem"),
      from("markResolved"),
      from("moveItem"),
      from("renameItem"),
      from("captureFrame"),
      from("deleteItem"),
    ],
  },
  {
    title: "Text fields",
    rows: [
      from("findInEditor"),
      own("Next match", { key: "Enter" }),
      own("Previous match", { key: "Enter", shift: true }),
      own("Next match, from the text", { key: "F3" }),
      from("captionComplete"),
      own("Close the find bar", { key: "Escape" }),
    ],
  },
  {
    title: "Focus",
    rows: [from("zoomIn"), from("zoomOut"), from("zoomActualSize"), from("zoomFit")],
  },
  {
    title: "Editor",
    rows: [
      own("Choose a tool", { key: "Tools" }),
      from("applyEdit"),
      from("editUndo"),
      from("editRedo"),
      from("nudgeHandle"),
      from("nudgeHandleCoarse"),
      from("handleRangeEnds"),
      from("removeMask"),
      from("fillBrush"),
      from("fillEraser"),
      from("fillBrushSize", "Fill: smaller brush", 0),
      from("fillBrushSize", "Fill: bigger brush", 1),
      from("fillUndoStroke"),
    ],
  },
  { title: "Workflows", rows: [from("workflowReorderStep")] },
];

/** The video editor's keys, shown from inside it; those that mirror each other share a row. */
export const VIDEO_EDITOR_SHORTCUT_LIST: readonly ShortcutListGroup[] = [
  {
    title: "Play",
    rows: [
      from("editorPlayPause"),
      together(
        "Backward, stop, forward",
        "editorShuttleBack",
        "editorStop",
        "editorShuttleForward",
      ),
      together("One frame back, on", "editorStepBack", "editorStepForward"),
      together("Previous, next cut", "editorPreviousEdit", "editorNextEdit"),
      together("Previous, next marker", "editorPreviousMarker", "editorNextMarker"),
      together("Start, end", "editorGoToStart", "editorGoToEnd"),
      from("editorFullScreen"),
    ],
  },
  {
    title: "Tools",
    rows: [
      from("editorSelectTool", "Select"),
      from("editorBladeTool", "Blade"),
      from("editorRangeTool", "Range"),
      from("editorRippleTool"),
      from("editorRollTool"),
      from("editorSnapping", "Snapping"),
      together("Zoom in, out", "editorZoomIn", "editorZoomOut"),
      from("editorZoomFit", "Whole project"),
    ],
  },
  {
    title: "Cut",
    rows: [
      from("editorSplit"),
      together("Start, end the clip at the playhead", "editorTrimStart", "editorTrimEnd"),
      together(
        "The same, and what follows moves along",
        "editorRippleTrimStart",
        "editorRippleTrimEnd",
      ),
      from("editorDelete", "Delete", 0),
      from("editorCloseGap", "Delete and close the gap", 0),
      together("Mark in, out", "editorMarkIn", "editorMarkOut"),
      together("One frame earlier, later", "editorNudgeBack", "editorNudgeForward"),
      from("editorAddMarker", "Marker"),
    ],
  },
  {
    title: "Clips",
    rows: [
      together("Undo, redo", "editorUndo", "editorRedo"),
      together("Cut, copy, paste", "editorCut", "editorCopy", "editorPaste"),
      from("editorPasteAttributes", "Paste settings"),
      from("editorDuplicate", "Duplicate"),
      from("editorSelectAll", "Select everything"),
      from("editorSelectForward", "Everything from here on"),
      from("editorSelectForwardOnTracks", "The same, on these tracks"),
      from("editorInspectorTab", "Tabs of the inspector"),
      from("editorClearMarks"),
    ],
  },
];

/** Studio's keys, shown from inside it. */
export const STUDIO_SHORTCUT_LIST: readonly ShortcutListGroup[] = [
  {
    title: "Prompts",
    rows: [
      together("Previous, next prompt", "studioPreviousPrompt", "studioNextPrompt"),
      from("studioBackToPrompts"),
      together("Undo, redo", "studioUndo", "studioRedo"),
      own("Add the first prompt", { key: "Enter", mod: true }),
    ],
  },
  { title: "Rendering", rows: [from("studioRender"), from("studioRenderOpen")] },
  {
    title: "While the story plays",
    rows: [
      own("Pause, go on", { key: " " }),
      own("Previous, next take", { key: "ArrowLeft" }, { key: "ArrowRight" }),
    ],
  },
  {
    title: "While writing",
    rows: [
      own("Name a reference", { key: "@" }),
      own("Move through the names", { key: "ArrowUp" }, { key: "ArrowDown" }),
      own("Take the name", { key: "Enter" }, { key: "Tab" }),
      own("Close the names, or take a new part back", { key: "Escape" }),
    ],
  },
];
