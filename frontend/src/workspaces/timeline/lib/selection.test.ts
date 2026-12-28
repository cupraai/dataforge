import { describe, expect, it } from "vite-plus/test";
import { makeClip, makeProject } from "@/test/videoProject";
import { clipSelection, NOTHING_SELECTED, prunedSelection } from "./selection";

describe("prunedSelection", () => {
  const project = makeProject({
    clips: [
      makeClip("one", "v1", 0, 2),
      makeClip("two", "v1", 1.5, 2),
      makeClip("far", "v1", 6, 1),
    ],
    transitions: [{ id: "mix", from_clip_id: "one", to_clip_id: "two" }],
  });

  it("is the same object while everything chosen is still there", () => {
    const chosen = clipSelection(["one", "far"]);
    expect(prunedSelection(chosen, project)).toBe(chosen);
    const gap = { ...NOTHING_SELECTED, gap: { trackId: "v1", start: 3.5, end: 6 } };
    expect(prunedSelection(gap, project)).toBe(gap);
  });

  it("lets go of clips, dissolves and gaps an edit took away", () => {
    expect(prunedSelection(clipSelection(["one", "gone"]), project)).toEqual(
      clipSelection(["one"]),
    );
    const mix = { ...NOTHING_SELECTED, transitionId: "mix" };
    expect(prunedSelection(mix, { ...project, transitions: [] })).toEqual(NOTHING_SELECTED);
    const gap = { ...NOTHING_SELECTED, gap: { trackId: "v1", start: 3.5, end: 5 } };
    expect(prunedSelection(gap, project)).toEqual(NOTHING_SELECTED);
  });
});
