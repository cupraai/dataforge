import { describe, expect, it } from "vite-plus/test";
import { emptyAutomationSettings } from "@/entities/operation/automationPreferences";
import type { ComfyPresetSummary, ComfyShowcaseItem } from "@/shared/types";
import { describeLora, loraLabel, showcaseBody, showcaseItemTitle } from "./showcase";

describe("showcase helpers", () => {
  it("titles an item like the backend: label, then the prompt's first line, then its place", () => {
    expect(showcaseItemTitle({ label: " Beach ", prompt_text: "x" }, 1)).toBe("Beach");
    expect(showcaseItemTitle({ label: "", prompt_text: "\n  a cat\nmore" }, 1)).toBe("a cat");
    expect(showcaseItemTitle({ label: "", prompt_text: "" }, 3)).toBe("Item 3");
    const ideogram = '{\n  "high_level_description": "a lake at dawn"\n}';
    expect(showcaseItemTitle({ label: "", prompt_text: ideogram }, 1)).toBe("a lake at dawn");
    const edit = '{"instruction_caption": {"high_level_instruction": "Snow on the roof"}}';
    expect(showcaseItemTitle({ label: "", prompt_text: edit }, 1)).toBe("Snow on the roof");
    const long = showcaseItemTitle({ label: "", prompt_text: "word ".repeat(30) }, 1);
    expect(long.length).toBeLessThanOrEqual(40);
    expect(long.endsWith("…")).toBe(true);
  });

  it("reads AI-Toolkit's numbered saves out of either separator", () => {
    expect(describeLora("H3\\run_v7_000001500.safetensors")).toEqual({
      name: "H3\\run_v7_000001500.safetensors",
      stem: "run_v7_000001500",
      run: "run_v7",
      step: 1500,
    });
    expect(describeLora("loras/run_v7.safetensors").step).toBeNull();
  });

  it("labels saves of one run by step and anything else by name", () => {
    const saves = ["a/run_000001000.safetensors", "a/run.safetensors"];
    expect(saves.map((name) => loraLabel(name, saves))).toEqual(["step 1000", "final"]);
    expect(loraLabel("a/run.safetensors", ["a/run.safetensors"])).toBe("run");
    expect(loraLabel("v6.safetensors", ["v6.safetensors", "v7.safetensors"])).toBe("v6");
  });

  it("sends only what the chosen preset takes", () => {
    const item: ComfyShowcaseItem = {
      label: " Beach ",
      enabled: true,
      prompt_text: "A beach.",
      subject_strength: 1,
      loras: [],
      seed: null,
      inputs: { Denoise: 0.4, Steps: 20 },
      source_path: "C:\\Photos\\a.png",
    };
    const draft = { ...emptyAutomationSettings("C:\\Photos").comfy_showcase, items: [item] };
    const preset: ComfyPresetSummary = {
      name: "portrait",
      accepts_prompt: false,
      source_kind: null,
      inputs: [{ name: "Steps", kind: "integer", default: 8 }],
      references: [],
    };

    expect(showcaseBody(draft, preset).items).toEqual([
      { ...item, label: "Beach", prompt_text: "", inputs: { Steps: 20 }, source_path: null },
    ]);
    const taking = { ...preset, accepts_prompt: true, source_kind: "image" as const };
    expect(showcaseBody(draft, taking).items[0]).toMatchObject({
      prompt_text: "A beach.",
      source_path: item.source_path,
    });
  });
});
