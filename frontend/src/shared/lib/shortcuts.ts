export interface KeyChord {
  /**
   * A `KeyboardEvent.key` value. In listings `"Arrows"` stands for all four arrow keys and
   * `"Tools"` for the editor's numbered tools.
   */
  key: string;
  /** Ctrl, or Cmd on macOS. */
  mod?: boolean;
  alt?: boolean;
  shift?: boolean;
}

/** Where a shortcut works. */
export type ShortcutGroup =
  | "global"
  | "folders"
  | "selection"
  | "viewer"
  | "review"
  | "editors"
  | "videoEditor"
  | "studio";

export interface ShortcutDefinition {
  group: ShortcutGroup;
  label: string;
  chords: readonly KeyChord[];
  /** Whether command-bound shortcuts also fire while focus is inside an editable field. */
  inEditable?: boolean;
}

export const SHORTCUTS = {
  commandPalette: {
    group: "global",
    label: "Quick actions",
    chords: [{ key: "p", mod: true }],
  },
  search: {
    group: "global",
    label: "Search",
    chords: [{ key: "f", mod: true }, { key: "/" }],
  },
  settings: {
    group: "global",
    label: "Settings",
    chords: [{ key: ",", mod: true }],
    inEditable: true,
  },
  shortcuts: { group: "global", label: "Keyboard shortcuts", chords: [{ key: "?" }] },
  confirm: { group: "global", label: "Confirm a dialog", chords: [{ key: "Enter" }] },
  runJob: {
    group: "global",
    label: "Start the open job",
    chords: [{ key: "Enter", mod: true }],
  },
  close: { group: "global", label: "Close a dialog or viewer", chords: [{ key: "Escape" }] },
  undoLast: {
    group: "global",
    label: "Undo the last delete or move",
    chords: [{ key: "z", mod: true }],
  },
  toggleSidebar: {
    group: "global",
    label: "Show or hide the sidebar",
    chords: [{ key: "b", mod: true }],
  },

  parentFolder: {
    group: "folders",
    label: "Parent folder",
    chords: [{ key: "ArrowUp", alt: true }],
  },
  homeFolder: {
    group: "folders",
    label: "Home folder",
    chords: [{ key: "Home", alt: true }],
  },
  newFolder: { group: "folders", label: "New folder", chords: [{ key: "n", alt: true }] },
  toggleHiddenFolders: {
    group: "folders",
    label: "Show or hide hidden folders",
    chords: [{ key: "h", alt: true }],
  },

  selectAll: {
    group: "selection",
    label: "Select every file shown",
    chords: [{ key: "a", mod: true }],
  },
  deleteSelection: {
    group: "selection",
    label: "Delete the selected files",
    chords: [{ key: "Delete" }, { key: "Backspace" }],
  },
  clearSelection: {
    group: "selection",
    label: "Clear the selection",
    chords: [{ key: "Escape" }],
    inEditable: true,
  },
  displayLarge: {
    group: "selection",
    label: "Cards",
    chords: [{ key: "1", mod: true }],
  },
  displaySmall: {
    group: "selection",
    label: "Pictures only",
    chords: [{ key: "2", mod: true }],
  },
  displayList: { group: "selection", label: "List", chords: [{ key: "3", mod: true }] },
  badgesFull: {
    group: "selection",
    label: "Labels on pictures",
    chords: [{ key: "1", mod: true, shift: true }],
  },
  badgesCompact: {
    group: "selection",
    label: "Symbols by the name",
    chords: [{ key: "2", mod: true, shift: true }],
  },
  badgesHidden: {
    group: "selection",
    label: "No badges",
    chords: [{ key: "3", mod: true, shift: true }],
  },

  previousItem: { group: "viewer", label: "Previous file", chords: [{ key: "ArrowLeft" }] },
  nextItem: { group: "viewer", label: "Next file", chords: [{ key: "ArrowRight" }] },
  firstItem: { group: "viewer", label: "First file", chords: [{ key: "Home" }] },
  lastItem: { group: "viewer", label: "Last file", chords: [{ key: "End" }] },
  zoomIn: { group: "viewer", label: "Zoom in", chords: [{ key: "+" }, { key: "=" }] },
  zoomOut: { group: "viewer", label: "Zoom out", chords: [{ key: "-" }] },
  zoomActualSize: { group: "viewer", label: "Zoom to 100%", chords: [{ key: "1" }] },
  zoomFit: { group: "viewer", label: "Fit", chords: [{ key: "0" }] },
  saveAndNext: {
    group: "viewer",
    label: "Save and go to the next",
    chords: [{ key: "Enter", mod: true }],
  },
  deleteItem: {
    group: "viewer",
    label: "Delete",
    chords: [{ key: "Delete" }, { key: "Backspace" }],
  },
  saveAndNextUncaptioned: {
    group: "viewer",
    label: "Save and go to the next without caption",
    chords: [{ key: "Enter", mod: true, shift: true }],
  },
  nextUncaptioned: {
    group: "viewer",
    label: "Next or previous without caption",
    chords: [{ key: "u" }, { key: "u", shift: true }],
  },
  nextIssue: {
    group: "viewer",
    label: "Next or previous with an issue",
    chords: [{ key: "i" }, { key: "i", shift: true }],
  },
  moveItem: {
    group: "viewer",
    label: "Move",
    chords: [{ key: "m" }],
  },
  toggleSelectItem: {
    group: "viewer",
    label: "Select",
    chords: [{ key: "x" }],
  },
  editItem: { group: "viewer", label: "Edit", chords: [{ key: "e" }] },
  renameItem: { group: "viewer", label: "Rename", chords: [{ key: "F2" }] },
  captureFrame: {
    group: "viewer",
    label: "Save a frame as JPG",
    chords: [{ key: "c" }],
  },
  toggleFocusView: {
    group: "viewer",
    label: "Expand or dock",
    chords: [{ key: "f" }],
  },
  starItem: {
    group: "viewer",
    label: "Star",
    chords: [{ key: "s" }],
  },
  markResolved: {
    group: "viewer",
    label: "Resolve findings",
    chords: [{ key: "r" }],
  },

  pickKeeper: {
    group: "review",
    label: "Keep the file with that number",
    chords: [{ key: "Digits" }],
  },
  resolveOrAccept: {
    group: "review",
    label: "Resolve, keep or accept",
    chords: [{ key: "Enter", mod: true }],
  },
  rejectCandidate: {
    group: "review",
    label: "Reject",
    chords: [{ key: "Backspace", mod: true }],
  },
  reviewPreviousNext: {
    group: "review",
    label: "Previous or next in the queue",
    chords: [{ key: "ArrowLeft" }, { key: "ArrowRight" }],
  },
  reviewFirstLast: {
    group: "review",
    label: "First or last in the queue",
    chords: [{ key: "Home" }, { key: "End" }],
  },

  findInEditor: {
    group: "editors",
    label: "Find in the text you are in",
    chords: [{ key: "f", mod: true }],
  },
  captionComplete: {
    group: "editors",
    label: "Suggest words, or keys in JSON",
    chords: [{ key: " ", mod: true }],
  },
  nudgeHandle: {
    group: "editors",
    label: "Move a crop, mask or trim handle",
    chords: [{ key: "Arrows" }],
  },
  nudgeHandleCoarse: {
    group: "editors",
    label: "Move it in bigger steps",
    chords: [{ key: "Arrows", shift: true }],
  },
  handleRangeEnds: {
    group: "editors",
    label: "Trim handle to its start or end",
    chords: [{ key: "Home" }, { key: "End" }],
  },
  workflowReorderStep: {
    group: "editors",
    label: "Move the focused step",
    chords: [
      { key: "ArrowUp", alt: true },
      { key: "ArrowDown", alt: true },
    ],
  },
  removeMask: { group: "editors", label: "Remove the mask", chords: [{ key: "Delete" }] },
  fillBrush: { group: "editors", label: "Fill: paint", chords: [{ key: "b" }] },
  fillEraser: { group: "editors", label: "Fill: erase", chords: [{ key: "e" }] },
  fillBrushSize: {
    group: "editors",
    label: "Fill: smaller or bigger brush",
    chords: [{ key: "[" }, { key: "]" }],
  },
  editUndo: {
    group: "editors",
    label: "Undo an edit",
    chords: [{ key: "z", mod: true }],
  },
  editRedo: {
    group: "editors",
    label: "Redo",
    chords: [
      { key: "z", mod: true, shift: true },
      { key: "y", mod: true },
    ],
  },
  fillUndoStroke: {
    group: "editors",
    label: "Fill: undo the last stroke",
    chords: [{ key: "z", mod: true }],
  },
  applyEdit: {
    group: "editors",
    label: "Apply",
    chords: [{ key: "Enter", mod: true }],
  },

  editorPlayPause: { group: "videoEditor", label: "Play or pause", chords: [{ key: " " }] },
  editorStepBack: {
    group: "videoEditor",
    label: "Step one frame back",
    chords: [{ key: "ArrowLeft" }],
  },
  editorStepForward: {
    group: "videoEditor",
    label: "Step one frame forward",
    chords: [{ key: "ArrowRight" }],
  },
  editorGoToStart: { group: "videoEditor", label: "Go to the start", chords: [{ key: "Home" }] },
  editorGoToEnd: { group: "videoEditor", label: "Go to the end", chords: [{ key: "End" }] },
  editorShuttleBack: {
    group: "videoEditor",
    label: "Play backward, faster with each press",
    chords: [{ key: "j" }],
  },
  editorStop: { group: "videoEditor", label: "Stop", chords: [{ key: "k" }] },
  editorShuttleForward: {
    group: "videoEditor",
    label: "Play forward, faster with each press",
    chords: [{ key: "l" }],
  },
  editorFullScreen: { group: "videoEditor", label: "Full screen", chords: [{ key: "f" }] },
  editorPreviousEdit: {
    group: "videoEditor",
    label: "Jump to the previous cut",
    chords: [{ key: "ArrowUp" }],
  },
  editorNextEdit: {
    group: "videoEditor",
    label: "Jump to the next cut",
    chords: [{ key: "ArrowDown" }],
  },
  editorMarkIn: {
    group: "videoEditor",
    label: "Mark in at the playhead",
    chords: [{ key: "i" }],
  },
  editorMarkOut: {
    group: "videoEditor",
    label: "Mark out at the playhead",
    chords: [{ key: "o" }],
  },
  editorClearMarks: {
    group: "videoEditor",
    label: "One step back",
    chords: [{ key: "Escape" }],
  },
  editorSelectTool: { group: "videoEditor", label: "Select tool", chords: [{ key: "v" }] },
  editorBladeTool: { group: "videoEditor", label: "Blade tool", chords: [{ key: "b" }] },
  editorRangeTool: { group: "videoEditor", label: "Range tool", chords: [{ key: "r" }] },
  editorRippleTool: { group: "videoEditor", label: "Edges: ripple", chords: [{ key: "t" }] },
  editorRollTool: { group: "videoEditor", label: "Edges: roll", chords: [{ key: "n" }] },
  editorSnapping: { group: "videoEditor", label: "Toggle snapping", chords: [{ key: "s" }] },
  editorZoomIn: {
    group: "videoEditor",
    label: "Zoom the timeline in",
    chords: [{ key: "+" }, { key: "=" }],
  },
  editorZoomOut: { group: "videoEditor", label: "Zoom the timeline out", chords: [{ key: "-" }] },
  editorZoomFit: {
    group: "videoEditor",
    label: "Fit the project in the timeline",
    chords: [{ key: "z", shift: true }],
  },
  editorSplit: {
    group: "videoEditor",
    label: "Split at the playhead",
    chords: [{ key: "b", mod: true }],
  },
  editorDelete: {
    group: "videoEditor",
    label: "Delete the selected clips",
    chords: [{ key: "Delete" }, { key: "Backspace" }],
  },
  editorCloseGap: {
    group: "videoEditor",
    label: "Delete and close the gap",
    chords: [
      { key: "Delete", shift: true },
      { key: "Backspace", shift: true },
    ],
  },
  editorDuplicate: {
    group: "videoEditor",
    label: "Duplicate the selected clips",
    chords: [{ key: "d", mod: true }],
  },
  editorNudgeBack: {
    group: "videoEditor",
    label: "Nudge the selected clips one frame earlier",
    chords: [{ key: "," }],
  },
  editorNudgeForward: {
    group: "videoEditor",
    label: "Nudge the selected clips one frame later",
    chords: [{ key: "." }],
  },
  editorTrimStart: {
    group: "videoEditor",
    label: "Trim the clip's start to the playhead",
    chords: [{ key: "q" }],
  },
  editorTrimEnd: {
    group: "videoEditor",
    label: "Trim the clip's end to the playhead",
    chords: [{ key: "w" }],
  },
  editorRippleTrimStart: {
    group: "videoEditor",
    label: "Ripple trim the clip's start to the playhead",
    chords: [{ key: "q", shift: true }],
  },
  editorRippleTrimEnd: {
    group: "videoEditor",
    label: "Ripple trim the clip's end to the playhead",
    chords: [{ key: "w", shift: true }],
  },
  editorSelectAll: {
    group: "videoEditor",
    label: "Select every clip",
    chords: [{ key: "a", mod: true }],
  },
  editorSelectForward: {
    group: "videoEditor",
    label: "Select the clips from the playhead on",
    chords: [{ key: "a" }],
  },
  editorSelectForwardOnTracks: {
    group: "videoEditor",
    label: "Select the clips from the playhead on, on the selected clips' tracks",
    chords: [{ key: "a", shift: true }],
  },
  editorAddMarker: {
    group: "videoEditor",
    label: "Add a marker at the playhead",
    chords: [{ key: "m" }],
  },
  editorPreviousMarker: {
    group: "videoEditor",
    label: "Jump to the previous marker",
    chords: [{ key: "ArrowUp", shift: true }],
  },
  editorNextMarker: {
    group: "videoEditor",
    label: "Jump to the next marker",
    chords: [{ key: "ArrowDown", shift: true }],
  },
  editorInspectorTab: {
    group: "videoEditor",
    label: "Tabs of the selected clip",
    chords: ["1", "2", "3", "4"].map((key) => ({ key })),
  },
  editorCopy: {
    group: "videoEditor",
    label: "Copy the selected clips",
    chords: [{ key: "c", mod: true }],
  },
  editorCut: {
    group: "videoEditor",
    label: "Cut the selected clips",
    chords: [{ key: "x", mod: true }],
  },
  editorPaste: {
    group: "videoEditor",
    label: "Paste at the playhead",
    chords: [{ key: "v", mod: true }],
  },
  editorPasteAttributes: {
    group: "videoEditor",
    label: "Paste settings onto the selected clips",
    chords: [{ key: "v", mod: true, shift: true }],
  },
  editorUndo: { group: "videoEditor", label: "Undo", chords: [{ key: "z", mod: true }] },
  editorRedo: {
    group: "videoEditor",
    label: "Redo",
    chords: [
      { key: "z", mod: true, shift: true },
      { key: "y", mod: true },
    ],
  },

  studioPreviousPrompt: {
    group: "studio",
    label: "Previous prompt",
    chords: [{ key: "ArrowUp", alt: true }],
  },
  studioNextPrompt: {
    group: "studio",
    label: "Next prompt",
    chords: [{ key: "ArrowDown", alt: true }],
  },
  studioBackToPrompts: {
    group: "studio",
    label: "From Focus back to the prompts",
    chords: [{ key: "Escape" }],
  },
  studioRender: {
    group: "studio",
    label: "Render this prompt",
    chords: [{ key: "Enter", mod: true }],
  },
  studioRenderOpen: {
    group: "studio",
    label: "Render what is new, changed or failed",
    chords: [{ key: "Enter", mod: true, shift: true }],
  },
  studioUndo: { group: "studio", label: "Undo", chords: [{ key: "z", mod: true }] },
  studioRedo: {
    group: "studio",
    label: "Redo",
    chords: [
      { key: "z", mod: true, shift: true },
      { key: "y", mod: true },
    ],
  },
} as const satisfies Record<string, ShortcutDefinition>;

export type ShortcutId = keyof typeof SHORTCUTS;

const KEY_LABELS: Record<string, string> = {
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  Escape: "Esc",
  Delete: "Del",
  " ": "Space",
};

const MAC_KEY_LABELS: Record<string, string> = {
  Backspace: "⌫",
  Enter: "↩",
};

const DIGIT_KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];

export function isApplePlatform(): boolean {
  return typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent);
}

function isLetter(key: string): boolean {
  return /^[a-z]$/i.test(key);
}

function isDigit(key: string): boolean {
  return /^\d$/.test(key);
}

/**
 * A printable symbol whose Shift state belongs to the keyboard layout, not the chord. Digits are
 * not: they also match by position, where Shift is free to pick a second chord.
 */
function isLayoutSymbol(key: string): boolean {
  return key.length === 1 && !isLetter(key) && !isDigit(key) && key !== " ";
}

/** The digit 1 to 9 a key press names, by position too; null for any other key. */
export function pressedDigit(event: KeyboardEvent): number | null {
  const fromCode = /^Digit([1-9])$/.exec(event.code)?.[1];
  const digit = fromCode ?? (/^[1-9]$/.test(event.key) ? event.key : null);
  return digit === null ? null : Number(digit);
}

function keyMatches(event: KeyboardEvent, key: string): boolean {
  // One chord for a numbered choice: any digit from 1 to 9.
  if (key === "Digits") return pressedDigit(event) !== null;
  if (isLetter(key)) {
    // The typed letter wins, so QWERTZ Ctrl+Z never matches Ctrl+Y; `code` for non-Latin layouts.
    return isLetter(event.key)
      ? event.key.toLowerCase() === key
      : event.code === `Key${key.toUpperCase()}`;
  }
  // Position too, because AZERTY's digit row types symbols unless Shift is held.
  if (isDigit(key)) return event.key === key || event.code === `Digit${key}`;
  return event.key === key;
}

export function matchesChord(event: KeyboardEvent, chord: KeyChord): boolean {
  if (!keyMatches(event, chord.key)) return false;
  // A symbol's modifiers are the layout's: Shift, Mac Option, AltGr (Ctrl+Alt on Windows).
  const symbol = isLayoutSymbol(chord.key);
  const altGraph = symbol && event.getModifierState("AltGraph");
  if ((!altGraph && (event.ctrlKey || event.metaKey)) !== Boolean(chord.mod)) return false;
  if (!(symbol && !chord.alt) && event.altKey !== Boolean(chord.alt)) return false;
  if (symbol) return true;
  return event.shiftKey === Boolean(chord.shift);
}

export function matchesShortcut(event: KeyboardEvent, shortcut: ShortcutDefinition): boolean {
  return shortcut.chords.some((chord) => matchesChord(event, chord));
}

/** The labels of one chord, one `<kbd>` each. */
export function formatChord(chord: KeyChord, apple = isApplePlatform()): string[] {
  const parts: string[] = [];
  if (chord.mod) parts.push(apple ? "⌘" : "Ctrl");
  if (chord.alt) parts.push(apple ? "⌥" : "Alt");
  if (chord.shift) parts.push(apple ? "⇧" : "Shift");

  if (chord.key === "Arrows") return [...parts, "Arrows"];
  if (chord.key === "Digits") return [...parts, "1–9"];
  if (chord.key === "Tools") return [...parts, "1–7"];

  const label =
    (apple ? MAC_KEY_LABELS[chord.key] : undefined) ??
    KEY_LABELS[chord.key] ??
    (isLetter(chord.key) ? chord.key.toUpperCase() : chord.key);
  return [...parts, label];
}

/** Plain text for tooltips and titles, e.g. `Ctrl+P`. */
export function formatShortcut(
  shortcut: Pick<ShortcutDefinition, "chords">,
  apple = isApplePlatform(),
): string {
  return shortcut.chords
    .map((chord) => formatChord(chord, apple).join(apple ? "" : "+"))
    .join(" / ");
}

function ariaKey(key: string): string {
  if (key === " ") return "Space";
  return isLetter(key) ? key.toUpperCase() : key;
}

export function ariaKeyShortcuts(shortcut: ShortcutDefinition): string {
  return shortcut.chords
    .flatMap((chord) =>
      (chord.key === "Digits" ? DIGIT_KEYS : [chord.key]).flatMap((key) => {
        const tail = [chord.alt && "Alt", chord.shift && "Shift", ariaKey(key)].filter(
          (part): part is string => Boolean(part),
        );
        if (!chord.mod) return [tail.join("+")];
        return [["Control", ...tail].join("+"), ["Meta", ...tail].join("+")];
      }),
    )
    .join(" ");
}

export type QueueStep = "previous" | "next" | "first" | "last";

/** The paging step a key asks for in a dialog that walks a list, if any. */
export function queueStepFor(event: KeyboardEvent): QueueStep | null {
  if (matchesShortcut(event, SHORTCUTS.previousItem)) return "previous";
  if (matchesShortcut(event, SHORTCUTS.nextItem)) return "next";
  if (matchesShortcut(event, SHORTCUTS.firstItem)) return "first";
  if (matchesShortcut(event, SHORTCUTS.lastItem)) return "last";
  return null;
}

/** Where a step lands in a list of `length`, clamped at both ends. */
export function queueIndexAfter(step: QueueStep, index: number, length: number): number {
  if (step === "first") return 0;
  if (step === "last") return length - 1;
  const next = index + (step === "next" ? 1 : -1);
  return Math.min(Math.max(next, 0), length - 1);
}
