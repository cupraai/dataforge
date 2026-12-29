import { describe, expect, it } from "vite-plus/test";
import { editorHint } from "./editorHints";

const BASE = {
  mode: "timeline" as const,
  hasSource: false,
  cropping: false,
  tool: "select" as const,
  edges: "trim" as const,
  gap: false,
  dissolve: false,
  selected: 0,
  canSlip: false,
};

describe("editorHint", () => {
  it("shows a source-stage hint when Source mode has no file picked", () => {
    const hint = editorHint({
      ...BASE,
      mode: "source",
      hasSource: false,
      selected: 1,
      canSlip: true,
    });
    expect(hint).toBe("Click a file in Media to preview it here. Esc returns to the timeline.");
    expect(hint).not.toMatch(/Alt\+drag|Shift\+drag/);
  });

  it("shows the Source trim-strip hint once a file is picked", () => {
    expect(editorHint({ ...BASE, mode: "source", hasSource: true })).toBe(
      "I and O mark the part to use. Drag its ends on the strip under the picture.",
    );
  });

  it("keeps the Alt+drag slip hint for a single slippable clip", () => {
    expect(editorHint({ ...BASE, selected: 1, canSlip: true })).toBe(
      "Drag to move, Alt+drag to show another part of the file. Right-click for more.",
    );
  });

  it("omits the Alt+drag slip hint for a single non-slippable clip", () => {
    const hint = editorHint({ ...BASE, selected: 1, canSlip: false });
    expect(hint).toBe("Drag to move. Right-click for more.");
    expect(hint).not.toContain("Alt+drag");
  });

  it("keeps the remaining timeline hints intact", () => {
    expect(editorHint({ ...BASE, cropping: true })).toBe(
      "Drag the corners or edges. Esc ends cropping.",
    );
    expect(editorHint({ ...BASE, tool: "blade" })).toBe("Click a clip to cut it there.");
    expect(editorHint({ ...BASE, tool: "range" })).toBe(
      "Drag over a stretch of time. Close gap takes it out, Export can save just this part.",
    );
    expect(editorHint({ ...BASE, gap: true })).toBe(
      "Delete closes this gap. The clips after it move up.",
    );
    expect(editorHint({ ...BASE, dissolve: true })).toBe(
      "Drag an edge of the dissolve to change its length.",
    );
    expect(editorHint({ ...BASE, edges: "ripple" })).toBe(
      "Drag an edge: what follows moves along.",
    );
    expect(editorHint({ ...BASE, edges: "roll" })).toBe(
      "Drag a cut: one clip gets longer, the other shorter.",
    );
    expect(editorHint({ ...BASE, selected: 2 })).toBe(
      "Settings change every selected clip they fit.",
    );
    expect(editorHint(BASE)).toBe("Click a clip to select it. Shift+drag an edge to ripple.");
  });
});
