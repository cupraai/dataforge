import { describe, expect, it } from "vite-plus/test";
import { JOB_GROUPS } from "@/entities/operation/jobMeta";
import type { WatermarkJobSettings, WorkflowStep } from "@/shared/types";
import { operationStepSummary as stepSummary } from "./definitions/registry";
import {
  addStepBlock,
  emptyStep,
  isWorkflowJobType,
  moveStep,
  stepDialogSettings,
  stepFromBody,
  WORKFLOW_STEP_GROUPS,
  workflowStepsProblem,
} from "./workflowSteps";

const resize: WorkflowStep = {
  on_failed_files: "stop",
  job_type: "resize",
  settings: { megapixels: 1, multiple: 16, mode: "larger", frame_rate: 24, reset_size: false },
};
const rename: WorkflowStep = {
  on_failed_files: "stop",
  job_type: "batch_rename",
  settings: { stem: "photo", start_number: 1 },
};

describe("workflow steps", () => {
  it("uses the Tools groups with the showcase excluded", () => {
    const excluded = new Set(["comfy_showcase"]);
    expect(WORKFLOW_STEP_GROUPS).toEqual(
      JOB_GROUPS.map(({ label, types }) => ({
        label,
        types: types.filter((type) => !excluded.has(type)),
      })),
    );
    // What it makes lies outside the scope fixed for the steps after it.
    expect(isWorkflowJobType("comfy_showcase")).toBe(false);
    // Only with a preset that edits files, which its step dialog lists alone.
    expect(isWorkflowJobType("comfy_run")).toBe(true);
  });

  it("stores a dialog's start body without the paths a run supplies", () => {
    const step = stepFromBody("resize", { megapixels: 2, multiple: 32, paths: ["C:\\a.png"] });

    expect(step).toEqual({
      job_type: "resize",
      settings: { megapixels: 2, multiple: 32 },
      on_failed_files: "stop",
    });
  });

  it("keeps what an edited step does when files fail", () => {
    expect(stepFromBody("resize", {}, "continue").on_failed_files).toBe("continue");
  });

  it("opens ComfyUI's dialog with the step's values under its preset", () => {
    const step: WorkflowStep = {
      on_failed_files: "stop",
      job_type: "comfy_run",
      settings: {
        preset: "upscale",
        seed: 7,
        prompt_text: "sharp",
        inputs: {},
        overwrite_candidates: true,
      },
    };

    expect(stepDialogSettings(step)).toEqual({
      preset: "upscale",
      overwrite_candidates: true,
      count: 1,
      name_prefix: "",
      caption_from_prompt: false,
      by_preset: { upscale: { seed: 7, prompt_text: "sharp", inputs: {}, references: {} } },
    });
    expect(stepDialogSettings(resize)).toBe(resize.settings);
  });

  it("keeps Rename last", () => {
    expect(workflowStepsProblem([resize, rename])).toBeNull();
    expect(workflowStepsProblem([rename, resize])).toBe("Rename must be the last step");
    expect(addStepBlock([resize, rename])).toBe("Nothing can follow Rename");
    expect(addStepBlock([resize])).toBeNull();
  });

  it("needs at least one step", () => {
    expect(workflowStepsProblem([])).toBe("Add at least one step");
  });

  it("moves a step and refuses moves out of range", () => {
    const strip = emptyStep("strip_metadata");

    expect(moveStep([resize, strip], 1, 0)).toEqual([strip, resize]);
    expect(moveStep([resize, strip], 0, -1)).toEqual([resize, strip]);
  });
});

describe("stepSummary", () => {
  it("says what each step does with its settings", () => {
    expect(stepSummary(resize)).toBe("1 MP · multiple of 16 · only larger · 24 fps");
    expect(stepSummary({ ...resize, settings: { ...resize.settings, reset_size: true } })).toBe(
      "Resets the size",
    );
    expect(
      stepSummary({
        on_failed_files: "stop",
        job_type: "trim_video",
        settings: { max_seconds: 4.5, keep: "middle", reset_trim: false },
      }),
    ).toBe("Up to 4.5 s, keeps the middle");
    expect(
      stepSummary({
        on_failed_files: "stop",
        job_type: "trim_video",
        settings: { max_seconds: 4.5, keep: "middle", reset_trim: true },
      }),
    ).toBe("Clears the trim");
    expect(stepSummary(emptyStep("strip_metadata"))).toBe("No settings");
    expect(stepSummary(emptyStep("check_caption_rules"))).toBe("This folder's rules");
    expect(
      stepSummary({
        on_failed_files: "stop",
        job_type: "auto_caption",
        settings: {
          thinking: "xhigh",
          preserve_thinking: true,
          caption_audio: true,
          caption_format: "text",
        },
      }),
    ).toBe("Thinking extra high · with audio");
    expect(
      stepSummary({
        on_failed_files: "stop",
        job_type: "auto_caption",
        settings: {
          thinking: "none",
          preserve_thinking: true,
          caption_audio: false,
          caption_format: "text",
        },
      }),
    ).toBe("Thinking none");
    expect(
      stepSummary({
        on_failed_files: "stop",
        job_type: "auto_caption",
        settings: {
          thinking: "max",
          preserve_thinking: true,
          caption_audio: true,
          caption_format: "ideogram",
        },
      }),
    ).toBe("Ideogram 4 · Thinking max");
    expect(
      stepSummary({
        on_failed_files: "stop",
        job_type: "split_video",
        settings: {
          mode: "interval",
          sensitivity: "medium",
          interval_seconds: 4,
          longest_seconds: 5,
          shortest_seconds: 1,
          frame_rate: null,
        },
      }),
    ).toBe("Every 4 s · at least 1 s");
  });

  it("names the thinking the loaded model will use, as the step's form does", () => {
    const step: WorkflowStep = {
      on_failed_files: "stop",
      job_type: "auto_caption",
      settings: {
        thinking: "max",
        preserve_thinking: true,
        caption_audio: false,
        caption_format: "text",
      },
    };

    expect(stepSummary(step, ["off", "on"])).toBe("Thinking on");
    expect(stepSummary(step, ["off", "low", "max"])).toBe("Thinking max");
    // Until the vision server has answered, the step's own choice stands.
    expect(stepSummary(step)).toBe("Thinking max");
  });

  it("says when a watermark step tiles a mark", () => {
    const settings: WatermarkJobSettings = {
      text_enabled: false,
      text: "",
      size: "medium",
      opacity: 50,
      position: "bottom_right",
      image_enabled: true,
      image_size: "medium",
      image_opacity: 100,
      image_position: "top_right",
      strip_metadata: false,
    };

    const summary = (patch: Partial<WatermarkJobSettings>) =>
      stepSummary({
        on_failed_files: "stop",
        job_type: "watermark",
        settings: { ...settings, ...patch },
      });
    expect(summary({})).toBe("Image");
    expect(summary({ image_position: "tiled" })).toBe("Tiled image");
    expect(summary({ image_enabled: false, text_enabled: true })).toBe("Text");
    expect(summary({ image_enabled: false, text_enabled: true, position: "tiled" })).toBe(
      "Tiled text",
    );
    expect(summary({ text_enabled: true, text: "Sample", position: "tiled" })).toBe(
      'Tiled "Sample" · Image',
    );
  });

  it("shortens long text with an ellipsis", () => {
    const summary = stepSummary({
      on_failed_files: "stop",
      job_type: "edit_captions",
      settings: {
        thinking: "off",
        preserve_thinking: true,
        instruction: "Rewrite every caption in the present tense and drop camera jargon entirely.",
        vision: false,
        sysprompt_placement: "off",
        backup: true,
      },
    });

    expect(summary).toMatch(/^Thinking off · "Rewrite every caption in the present te…"$/);
  });
});
