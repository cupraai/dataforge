import { describe, expect, it } from "vite-plus/test";
import { JOB_TYPES } from "@/entities/operation/jobMeta";
import { trimVideoOperation } from "@/features/operations/forms/trimVideo";
import { emptyOutcomePlan, operationPlanToOutcomePlan } from "@/features/operations/operationPlan";
import {
  OPERATIONS,
  getOperation,
  isOperationId,
  operationProblem,
  operationSummary,
  operationToSettings,
  operationToStep,
} from "@/features/operations/registry";
import { createInitialJobDrafts } from "@/features/operations/jobSheetRegistry";
import { emptyAutomationSettings } from "@/entities/operation/automationPreferences";
import { HOME_PATH, mediaItem } from "@/test/fixtures";
import type { OperationPlan, WorkflowStep } from "@/shared/types";

describe("Operation UI registry and contract", () => {
  it("registers all 19 operations with consistent ids and definitions", () => {
    expect(Object.keys(OPERATIONS).sort()).toEqual([...JOB_TYPES].sort());
    for (const id of JOB_TYPES) {
      const op = getOperation(id);
      expect(op.id).toBe(id);
      expect(op.description.length).toBeGreaterThan(0);
      expect(typeof op.Form).toBe("function");
      expect(isOperationId(id)).toBe(true);
    }
    expect(isOperationId("not_an_operation")).toBe(false);
    expect(OPERATIONS.trim_video).toBe(trimVideoOperation);
    expect(OPERATIONS.trim_video.usesServerPlan).toBe(true);
    expect(OPERATIONS.comfy_showcase.toStep).toBeUndefined();
  });

  it("implements trim_video draft, validation, settings, step, and summary rules", () => {
    const remembered = { max_seconds: 8, keep: "end" as const };
    expect(trimVideoOperation.toDraft(remembered, {})).toEqual({
      max_seconds: 8,
      keep: "end",
      reset_trim: false,
    });

    expect(
      trimVideoOperation.fromRun({ max_seconds: 3, keep: "middle", reset_trim: true }, {}),
    ).toEqual({
      max_seconds: 3,
      keep: "middle",
      reset_trim: true,
    });

    expect(
      trimVideoOperation.problem({ max_seconds: 0.5, keep: "start", reset_trim: false }, {}),
    ).toBeNull();
    expect(
      trimVideoOperation.problem({ max_seconds: 3600, keep: "start", reset_trim: false }, {}),
    ).toBeNull();
    expect(
      trimVideoOperation.problem({ max_seconds: 0.4, keep: "start", reset_trim: false }, {}),
    ).toBe("Longest length must be 0.5 to 3600 s.");
    expect(
      trimVideoOperation.problem({ max_seconds: 3601, keep: "start", reset_trim: false }, {}),
    ).toBe("Longest length must be 0.5 to 3600 s.");
    expect(
      trimVideoOperation.problem({ max_seconds: Number.NaN, keep: "start", reset_trim: false }, {}),
    ).toBe("Longest length must be 0.5 to 3600 s.");
    expect(
      trimVideoOperation.problem({ max_seconds: 0, keep: "start", reset_trim: true }, {}),
    ).toBeNull();

    // Clearing a trim preserves remembered length/keep instead of overwriting them.
    expect(
      trimVideoOperation.toSettings(
        { max_seconds: 0, keep: "middle", reset_trim: true },
        { saved: { trim_video: remembered } },
      ),
    ).toEqual({ max_seconds: 8, keep: "end", reset_trim: true });

    // Without saved values, an out-of-range draft max_seconds still produces a valid wire payload.
    expect(
      trimVideoOperation.toSettings({ max_seconds: 0, keep: "middle", reset_trim: true }, {}),
    ).toEqual({ max_seconds: 5, keep: "middle", reset_trim: true });

    expect(
      trimVideoOperation.toStep?.({ max_seconds: 4, keep: "middle", reset_trim: false }, {}),
    ).toEqual({ max_seconds: 4, keep: "middle", reset_trim: false });

    expect(
      trimVideoOperation.summary(
        { max_seconds: 3.5, keep: "middle", reset_trim: false },
        { thinkingChoices: [] },
      ),
    ).toBe("Up to 3.5 s, keeps the middle");
    expect(
      trimVideoOperation.summary(
        { max_seconds: 5, keep: "start", reset_trim: true },
        { thinkingChoices: [] },
      ),
    ).toBe("Clears the trim");
  });

  it("dispatches generic helpers and passes thinking choices into step summaries", () => {
    const settings = emptyAutomationSettings(HOME_PATH);
    const drafts = createInitialJobDrafts(settings);
    drafts.trim_video = { max_seconds: 0.25, keep: "start", reset_trim: false };

    expect(operationProblem("trim_video", drafts, {})).toBe(
      "Longest length must be 0.5 to 3600 s.",
    );

    drafts.trim_video = { max_seconds: 6, keep: "end", reset_trim: false };
    expect(operationToSettings("trim_video", drafts, { saved: settings })).toEqual({
      max_seconds: 6,
      keep: "end",
      reset_trim: false,
    });
    expect(operationToStep("trim_video", drafts, {})).toEqual({
      max_seconds: 6,
      keep: "end",
      reset_trim: false,
    });

    const captionStep: WorkflowStep = {
      on_failed_files: "stop",
      job_type: "auto_caption",
      settings: {
        thinking: "max",
        preserve_thinking: true,
        caption_audio: false,
        caption_format: "text",
      },
    };
    expect(operationSummary(captionStep, { thinkingChoices: ["off", "on"] })).toBe("Thinking on");

    const trimStep: WorkflowStep = {
      on_failed_files: "stop",
      job_type: "trim_video",
      settings: { max_seconds: 4, keep: "start", reset_trim: false },
    };
    expect(operationSummary(trimStep, { thinkingChoices: [] })).toBe("Up to 4 s, keeps the start");
  });

  it("adapts a server OperationPlan (legend once, per-file effect) into a JobOutcomePlan", () => {
    const clip = mediaItem("Clip.MP4", HOME_PATH, { media_type: "video", duration: 9 });
    const still = mediaItem("photo.png", HOME_PATH, { media_type: "image" });
    const audio = mediaItem("voice.wav", HOME_PATH, { media_type: "audio" });
    const serverPlan: OperationPlan = {
      problem: null,
      files: [
        { name: "clip.mp4", effect: "write", text: "Trim 9 s -> 5 s" },
        { name: "photo.png", effect: "skip", text: null },
        { name: "voice.wav", effect: "audio", text: null },
      ],
      legend: [
        { key: "write", tone: "run", label: "Shorten", count: 1, active: true },
        { key: "skip", tone: "dim", label: "Not a video", count: 1, active: false },
        { key: "audio", tone: "dim", label: "Skip, audio", count: 1, active: false },
      ],
      action_count: 1,
      makes: 0,
      generates: false,
      verb: null,
      note: "Server note",
    };

    const adapted = operationPlanToOutcomePlan(serverPlan, [clip, still, audio], true);
    expect(adapted.actionCount).toBe(1);
    expect(adapted.loading).toBe(true);
    expect(adapted.note).toBe("Server note");
    expect(adapted.activeItems).toEqual([clip]);
    expect(adapted.legend).toEqual([
      { key: "write", tone: "run", label: "Shorten", count: 1 },
      { key: "skip", tone: "dim", label: "Not a video", count: 1 },
      { key: "audio", tone: "dim", label: "Skip, audio", count: 1 },
    ]);

    const clipTick = adapted.tick(clip, 0);
    expect(clipTick.tone).toBe("run");
    expect(clipTick.height).toBe(0.95);
    expect(clipTick.detail).toBe("Trim 9 s -> 5 s");

    const stillTick = adapted.tick(still, 1);
    expect(stillTick.tone).toBe("dim");
    expect(stillTick.height).toBe(0.35);
    expect(stillTick.detail).toBe("Not a video");

    const empty = emptyOutcomePlan(true);
    expect(empty.actionCount).toBe(0);
    expect(empty.loading).toBe(true);
    expect(empty.legend).toEqual([]);
  });
});
