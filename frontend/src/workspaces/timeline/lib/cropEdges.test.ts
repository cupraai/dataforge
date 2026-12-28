import { describe, expect, it } from "vite-plus/test";
import { cropEdges, cropPatch, withCropEdge } from "./cropEdges";

const crop = { x: 0.2, y: 0.1, width: 0.5, height: 0.6 };

describe("crop edges", () => {
  it("say how much each side loses", () => {
    expect(cropEdges(crop)).toEqual({ left: 0.2, right: 0.3, top: 0.1, bottom: 0.3 });
  });

  it("move one at a time and stop short of the opposite one", () => {
    expect(withCropEdge(crop, "right", 0.1)).toEqual({ ...crop, width: 0.7 });
    expect(withCropEdge(crop, "top", 0.9)).toEqual({ ...crop, y: 0.65, height: 0.05 });
  });

  it("are not kept once they cut nothing off", () => {
    expect(cropPatch({ x: 0, y: 0, width: 1, height: 1 })).toEqual({ crop: null });
    expect(cropPatch(crop)).toEqual({ crop });
  });
});
