import { useLayoutEffect, type RefObject } from "react";
import type { EditorCommands } from "@/features/videoEditor/hooks/useEditorCommands";
import type { VideoProjectState } from "@/features/videoEditor/hooks/useVideoProject";
import type { TimelinePanelHandle } from "@/features/videoEditor/components/TimelinePanel";
import type { PreviewEngine } from "@/features/videoEditor/lib/previewEngine";
import type { SourceTransport } from "@/features/videoEditor/lib/sourceMonitor";
import { snapToFrame } from "@/features/videoEditor/lib/timeline";
import type { EdgeMode, TimelineTool } from "@/features/videoEditor/lib/timelineTools";
import { useLatestRef } from "@/shared/hooks/useLatestRef";
import { isEditableTarget, isTextEntryTarget } from "@/shared/lib/isEditableTarget";
import { getTopModalDialog } from "@/shared/lib/modalDialogs";
import { matchesShortcut, SHORTCUTS, type ShortcutDefinition } from "@/shared/lib/shortcuts";

/** An open menu or picker, which has the keys to itself. */
const OPEN_POPUP = '.anchored[data-state="open"]:not([role="tooltip"])';

interface EditorKeysOptions {
  /** An element of the editor, to tell whether a dialog lies over it. */
  frameRef: RefObject<HTMLElement | null>;
  state: VideoProjectState;
  engine: PreviewEngine;
  commands: EditorCommands;
  /** The file in the monitor while it is shown; null with the timeline there. */
  source: RefObject<SourceTransport | null> | null;
  timelineRef: RefObject<TimelinePanelHandle | null>;
  /** Whether clips are chosen: without any, copying is left to the browser. */
  hasClips: boolean;
  onTool: (tool: TimelineTool) => void;
  onEdges: (edges: EdgeMode) => void;
  onSnapping: () => void;
  onFullScreen: () => void;
  onPasteSettings: () => void;
  /** Shows the tab of this place in the inspector, counted from 0. */
  onTab: (index: number) => void;
  onShortcuts: () => void;
  /** Lets go of one thing, the topmost first; false when there is nothing. */
  onEscape: () => boolean;
}

/** The editor's keys, outside form controls, menus and dialogs. */
export function useEditorKeys({
  frameRef,
  state,
  engine,
  commands,
  source,
  timelineRef,
  hasClips,
  onTool,
  onEdges,
  onSnapping,
  onFullScreen,
  onPasteSettings,
  onTab,
  onShortcuts,
  onEscape,
}: EditorKeysOptions) {
  const { frame_rate: frameRate } = state.project;
  const handlerRef = useLatestRef((event: KeyboardEvent) => {
    if (event.defaultPrevented) return;
    const dialog = frameRef.current?.closest("dialog");
    if (getTopModalDialog() !== dialog || dialog?.querySelector(OPEN_POPUP)) return;
    const run = (action: () => void) => {
      event.preventDefault();
      action();
    };
    // Undo and redo also from sliders; a text field keeps them for its own text.
    if (!isTextEntryTarget(event.target)) {
      if (matchesShortcut(event, SHORTCUTS.editorRedo)) return run(state.redo);
      if (matchesShortcut(event, SHORTCUTS.editorUndo)) return run(state.undo);
    }
    if (isEditableTarget(event)) return;
    if (event.key === "Escape") {
      if (onEscape()) event.preventDefault();
      return;
    }

    const file = source?.current ?? null;
    const step = (frames: -1 | 1) =>
      file
        ? file.step(frames)
        : engine.seek(snapToFrame(engine.currentTime + frames / frameRate, frameRate));
    const mark = (edge: "in" | "out") => {
      if (!file) commands.mark(edge);
      else if (edge === "in") file.markIn();
      else file.markOut();
    };
    // In priority order; a binding whose condition is false lets the key go on down the list.
    const bindings: [ShortcutDefinition, () => void, boolean?][] = [
      [SHORTCUTS.editorPlayPause, () => (file ?? engine).toggle()],
      [SHORTCUTS.editorShuttleBack, () => engine.shuttle(-1), !file],
      [SHORTCUTS.editorStop, () => engine.pause(), !file],
      [SHORTCUTS.editorShuttleForward, () => engine.shuttle(1), !file],
      [SHORTCUTS.editorStepBack, () => step(-1)],
      [SHORTCUTS.editorStepForward, () => step(1)],
      [SHORTCUTS.editorGoToStart, () => (file ? file.seekToEdge("start") : engine.seek(0))],
      [
        SHORTCUTS.editorGoToEnd,
        () => (file ? file.seekToEdge("end") : engine.seek(engine.duration)),
      ],
      [SHORTCUTS.editorPreviousEdit, () => commands.jumpToCut(-1)],
      [SHORTCUTS.editorNextEdit, () => commands.jumpToCut(1)],
      [SHORTCUTS.editorPreviousMarker, () => commands.jumpToMarker(-1)],
      [SHORTCUTS.editorNextMarker, () => commands.jumpToMarker(1)],
      [SHORTCUTS.editorAddMarker, commands.addMarker, !file],
      [SHORTCUTS.editorMarkIn, () => mark("in")],
      [SHORTCUTS.editorMarkOut, () => mark("out")],
      [SHORTCUTS.editorFullScreen, onFullScreen],
      [SHORTCUTS.editorSelectTool, () => onTool("select")],
      [SHORTCUTS.editorBladeTool, () => onTool("blade")],
      [SHORTCUTS.editorRangeTool, () => onTool("range")],
      [SHORTCUTS.editorRippleTool, () => onEdges("ripple")],
      [SHORTCUTS.editorRollTool, () => onEdges("roll")],
      [SHORTCUTS.editorSelectAll, commands.selectAll],
      [SHORTCUTS.editorSelectForward, () => commands.selectForward(false)],
      [SHORTCUTS.editorSelectForwardOnTracks, () => commands.selectForward(true)],
      [SHORTCUTS.editorSnapping, onSnapping],
      [SHORTCUTS.editorZoomIn, () => timelineRef.current?.zoomIn()],
      [SHORTCUTS.editorZoomOut, () => timelineRef.current?.zoomOut()],
      [SHORTCUTS.editorZoomFit, () => timelineRef.current?.fit()],
      [SHORTCUTS.editorSplit, commands.split],
      [SHORTCUTS.editorCloseGap, commands.closeGap],
      [SHORTCUTS.editorDelete, commands.remove],
      [SHORTCUTS.editorDuplicate, commands.duplicate],
      [SHORTCUTS.editorNudgeBack, () => commands.nudge(-1)],
      [SHORTCUTS.editorNudgeForward, () => commands.nudge(1)],
      [SHORTCUTS.editorTrimStart, () => commands.trimToPlayhead("start", false)],
      [SHORTCUTS.editorTrimEnd, () => commands.trimToPlayhead("end", false)],
      [SHORTCUTS.editorRippleTrimStart, () => commands.trimToPlayhead("start", true)],
      [SHORTCUTS.editorRippleTrimEnd, () => commands.trimToPlayhead("end", true)],
      [SHORTCUTS.editorCopy, () => commands.copy(false), hasClips],
      [SHORTCUTS.editorCut, () => commands.copy(true), hasClips],
      [SHORTCUTS.editorPasteAttributes, onPasteSettings],
      [SHORTCUTS.editorPaste, commands.paste],
      [SHORTCUTS.editorInspectorTab, () => onTab(Number(event.key) - 1)],
      [SHORTCUTS.shortcuts, onShortcuts],
    ];
    const binding = bindings.find(
      ([shortcut, , enabled = true]) => enabled && matchesShortcut(event, shortcut),
    );
    if (binding) run(binding[1]);
  });
  // A layout effect, so a key pressed as the editor first shows is never dropped.
  useLayoutEffect(() => {
    const onKey = (event: KeyboardEvent) => handlerRef.current(event);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [handlerRef]);
}
