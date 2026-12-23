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

/** By place, in the order a session meets them. The video editor lists its keys itself. */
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
