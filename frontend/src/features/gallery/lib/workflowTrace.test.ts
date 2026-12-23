import { describe, expect, it } from "vite-plus/test";
import type { ComfyMapNode, ComfyMapNodeKind } from "@/shared/types";
import { relatedParts } from "./workflowTrace";

const box = (id: string, kind: ComfyMapNodeKind, feeds: string[]): ComfyMapNode => ({
  id,
  kind,
  label: id,
  detail: [],
  status: "ran",
  feeds,
  settings: [],
});

const MAP = [
  box("model", "model", ["lora"]),
  box("lora", "loras", ["base", "detail"]),
  box("prompt", "prompt", ["base"]),
  box("base", "pass", ["detail"]),
  box("vae", "vae", ["out"]),
  box("detail", "pass", ["out"]),
  box("out", "output", []),
];

const related = (id: string | null) => {
  const { boxes, wires } = relatedParts(MAP, id);
  return { boxes: [...boxes].sort(), wires: [...wires].sort() };
};

describe("relatedParts", () => {
  it("takes everything a pass is made of, back to the pass before, and where it goes", () => {
    expect(related("detail").boxes).toEqual(["base", "detail", "lora", "model", "out"]);
    expect(related("detail").wires).toEqual([
      "base>detail",
      "detail>out",
      "lora>detail",
      "model>lora",
    ]);
  });

  it("follows a part to every pass that uses it, and no further", () => {
    expect(related("model")).toEqual({
      boxes: ["base", "detail", "lora", "model"],
      wires: ["lora>base", "lora>detail", "model>lora"],
    });
  });

  it("has nothing for no box, or one that is gone", () => {
    expect(related(null).boxes).toEqual([]);
    expect(related("elsewhere").boxes).toEqual([]);
  });
});
