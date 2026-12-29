import type { EdgeMode, TimelineTool } from "./timelineTools";
import type { MonitorMode } from "./sourceMonitor";

interface HintContext {
  mode: MonitorMode;
  hasSource: boolean;
  cropping: boolean;
  tool: TimelineTool;
  edges: EdgeMode;
  gap: boolean;
  dissolve: boolean;
  selected: number;
  canSlip: boolean;
}

/** What the pointer does right now, for the status bar while there is nothing else to say. */
export function editorHint({
  mode,
  hasSource,
  cropping,
  tool,
  edges,
  gap,
  dissolve,
  selected,
  canSlip,
}: HintContext): string {
  if (mode === "source") {
    return hasSource
      ? "I and O mark the part to use. Drag its ends on the strip under the picture."
      : "Click a file in Media to preview it here. Esc returns to the timeline.";
  }
  if (cropping) return "Drag the corners or edges. Esc ends cropping.";
  if (tool === "blade") return "Click a clip to cut it there.";
  if (tool === "range") {
    return "Drag over a stretch of time. Close gap takes it out, Export can save just this part.";
  }
  if (gap) return "Delete closes this gap. The clips after it move up.";
  if (dissolve) return "Drag an edge of the dissolve to change its length.";
  if (edges === "ripple") return "Drag an edge: what follows moves along.";
  if (edges === "roll") return "Drag a cut: one clip gets longer, the other shorter.";
  if (selected > 1) return "Settings change every selected clip they fit.";
  if (selected === 1) {
    return canSlip
      ? "Drag to move, Alt+drag to show another part of the file. Right-click for more."
      : "Drag to move. Right-click for more.";
  }
  return "Click a clip to select it. Shift+drag an edge to ripple.";
}
