import { describe, expect, it } from "vite-plus/test";
import { appSettings } from "@/test/fixtures";
import type { AppSettingKey } from "@/shared/types";
import { parseSetting, savedText, SETTING_FIELDS, updatedKeys, withUpdate } from "./settingsForm";

const settings = appSettings({
  comfy_base_url: {
    value: "http://127.0.0.1:9100",
    source: "saved",
    fallback: "http://gpu-box:8188",
    fallback_source: "env",
  },
  vision_api_key: { is_set: true, source: "saved", fallback_source: "default" },
});

const parse = (key: AppSettingKey, text: string) => parseSetting(key, settings[key], text);

describe("parseSetting", () => {
  it("trims text and types numbers for the wire", () => {
    expect(parse("vision_model", " model-b ")).toEqual({ value: "model-b" });
    expect(parse("thinking_presence_penalty", "-0.5")).toEqual({ value: -0.5 });
    expect(parse("thumbnail_cache_max_mb", "0")).toEqual({ value: 0 });
    expect(parse("image_max_pixels", "1e6")).toEqual({ value: 1_000_000 });
  });

  it.each([
    ["draft_caption_threshold", "12.5", "Draft threshold needs a whole number of at least 1."],
    ["thumbnail_cache_max_mb", "-1", "Cache limit needs a whole number of at least 0."],
    ["instruct_temperature", "", "Thinking off temperature needs a number from 0 to 2."],
    ["instruct_top_p", "0", "Thinking off top-p needs a number from 0.01 to 1."],
    ["vision_model", "   ", "Model needs a value."],
  ] as const)("refuses %s = %j", (key, text, error) => {
    expect(parse(key, text)).toEqual({ error });
  });
});

describe("withUpdate", () => {
  it("shows a saved value as the user's own, and a reset one as its fallback", () => {
    const next = withUpdate(settings, { vision_top_k: 40, reset: ["comfy_base_url"] });

    expect(next.vision_top_k).toMatchObject({ value: 40, source: "saved" });
    expect(next.comfy_base_url).toMatchObject({ value: "http://gpu-box:8188", source: "env" });
    expect(updatedKeys({ vision_top_k: 40, reset: ["comfy_base_url"] })).toEqual([
      "vision_top_k",
      "comfy_base_url",
    ]);
  });

  it("knows only whether a key is set, never the key", () => {
    expect(savedText(settings.vision_api_key)).toBe("");
    expect(withUpdate(settings, { reset: ["vision_api_key"] }).vision_api_key).toMatchObject({
      is_set: false,
      source: "default",
    });
    const saved = withUpdate(settings, { vision_api_key: "sk-new" }).vision_api_key;
    expect(saved).toMatchObject({ is_set: true, source: "saved" });
    expect(JSON.stringify(saved)).not.toContain("sk-new");
  });
});

describe("setting sliders", () => {
  it("names a value that switches a rule off, and reads budgets in megapixels", () => {
    expect(SETTING_FIELDS.thinking_min_p.slider?.format(0)).toBe("Off");
    expect(SETTING_FIELDS.thinking_repeat_penalty.slider?.format(1)).toBe("Off");
    expect(SETTING_FIELDS.thinking_temperature.slider?.format(1)).toBe("1.00");
    const budget = SETTING_FIELDS.image_max_pixels.slider!;
    expect(budget.format(2_097_152 / budget.scale!)).toBe("2.00 MP");
  });
});
