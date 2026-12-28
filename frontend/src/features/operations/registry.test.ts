import { describe, expect, expectTypeOf, it } from "vite-plus/test";
import { JOB_TYPES } from "@/entities/operation/jobMeta";
import {
  defineOperation,
  type ComfyRunSheetDraft,
  type OperationDraft,
} from "@/features/operations/defineOperation";
import {
  formatRenameTarget,
  renamePreviewOrder,
} from "@/features/operations/forms/batchRenamePreview";
import { createBlankShowcaseItem } from "@/features/operations/forms/comfyShowcaseHelpers";
import { trimVideoOperation } from "@/features/operations/forms/trimVideo";
import { emptyOutcomePlan, operationPlanToOutcomePlan } from "@/features/operations/operationPlan";
import {
  OPERATIONS,
  blocksServerPlan,
  createInitialJobDrafts,
  getOperation,
  isOperationId,
  operationNeeds,
  operationProblem,
  operationSummary,
  operationToSettings,
  operationToStep,
  operationUndoKind,
  undoKindNote,
} from "@/features/operations/registry";
import { emptyAutomationSettings } from "@/entities/operation/automationPreferences";
import { iconPencilSparkles, iconWorkflow } from "@/shared/icons";
import { HOME_PATH, mediaItem } from "@/test/fixtures";
import type {
  ComfyEditJobSettings,
  EditCaptionsRunSettings,
  OperationPlan,
  OperationSettings,
  StepSettings,
  TrimVideoRunSettings,
  WorkflowStep,
} from "@/shared/types";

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
    for (const id of JOB_TYPES) {
      expect(undoKindNote(operationUndoKind(id)).length).toBeGreaterThan(0);
    }
    expect(operationNeeds("auto_caption")).toBe("vision");
    expect(operationNeeds("comfy_run")).toBe("comfy");
    expect(operationNeeds("resize")).toBeUndefined();
    expect(OPERATIONS.comfy_showcase.toStep).toBeUndefined();
  });

  it("initializes drafts with never-remembered flags reset and partial settings filled", () => {
    const saved = emptyAutomationSettings(HOME_PATH);
    saved.set_captions.caption = "remembered caption";
    saved.resize.megapixels = 1.5;
    saved.batch_rename.stem = "alpine";
    saved.batch_rename.start_number = 10;

    const drafts = createInitialJobDrafts(saved);
    expect(drafts.set_captions.caption).toBe("remembered caption");
    expect(drafts.set_captions.overwrite).toBe(false);
    expect(drafts.replace_captions.backup).toBe(true);
    expect(drafts.edit_captions.backup).toBe(true);
    expect(drafts.auto_adjust).toEqual({
      replace_adjustments: false,
      reset_adjustments: false,
    });
    expect(drafts.resize.megapixels).toBe(1.5);
    expect(drafts.resize.reset_size).toBe(false);
    expect(drafts.trim_video.reset_trim).toBe(false);
    expect(drafts.batch_rename).toEqual({ stem: "alpine", start_number: 10 });

    const overridden = createInitialJobDrafts(emptyAutomationSettings(HOME_PATH), undefined, {
      jobType: "set_captions",
      initialSettings: { caption: "Retry text", overwrite: true, caption_format: "ideogram" },
    });
    expect(overridden.set_captions).toEqual({
      caption: "Retry text",
      overwrite: true,
      caption_format: "ideogram",
    });

    const partial = {
      folder_path: HOME_PATH,
      resize: { megapixels: 1, multiple: 16, mode: "larger" as const },
    } as ReturnType<typeof emptyAutomationSettings>;
    const hydrated = createInitialJobDrafts(partial);
    expect(hydrated.resize.frame_rate).toBeNull();
    expect(hydrated.split_video.mode).toBe("scenes");
    expect(hydrated.trim_video.max_seconds).toBe(5);
    expect(hydrated.comfy_showcase.items).toEqual([createBlankShowcaseItem()]);
  });

  it("orders and formats rename preview targets, skipping audio", () => {
    const files = [
      mediaItem("z.png", HOME_PATH, { file: { modified_at: "2026-01-01T00:00:00Z" } }),
      mediaItem("b.png", HOME_PATH, { file: { modified_at: "2026-01-02T00:00:00Z" } }),
      mediaItem("A.png", HOME_PATH, { file: { modified_at: "2026-01-02T00:00:00Z" } }),
      mediaItem("voice.wav", HOME_PATH, {
        file: { media_type: "audio", modified_at: "2025-01-01T00:00:00Z" },
      }),
    ];

    const ordered = renamePreviewOrder(files);
    expect(ordered.map((entry) => entry.file.name)).toEqual(["z.png", "A.png", "b.png"]);
    expect(formatRenameTarget("alpine", 1, 0, 3, "z.png")).toBe("alpine_001.png");
    expect(formatRenameTarget("alpine", 998, 2, 3, "B.JPG")).toBe("alpine_1000.jpg");
  });

  it("blocks /plan only for wire-schema numeric/length bounds, never for empty text fields", () => {
    const drafts = createInitialJobDrafts(emptyAutomationSettings(HOME_PATH));
    expect(blocksServerPlan("batch_rename", drafts)).toBe(false);
    expect(blocksServerPlan("set_captions", drafts)).toBe(false);
    expect(blocksServerPlan("replace_captions", drafts)).toBe(false);
    expect(blocksServerPlan("edit_captions", drafts)).toBe(false);
    expect(blocksServerPlan("watermark", drafts)).toBe(false);
    expect(
      blocksServerPlan("batch_rename", {
        ...drafts,
        batch_rename: { stem: "alpine", start_number: -1 },
      }),
    ).toBe(true);
    expect(
      blocksServerPlan("trim_video", {
        ...drafts,
        trim_video: { max_seconds: 0.25, keep: "start", reset_trim: false },
      }),
    ).toBe(true);
    expect(
      blocksServerPlan("trim_video", {
        ...drafts,
        trim_video: { max_seconds: 0.25, keep: "start", reset_trim: true },
      }),
    ).toBe(false);
    expect(
      blocksServerPlan("check_quality", {
        ...drafts,
        check_quality: { ...drafts.check_quality, min_seconds: 12, max_seconds: 5 },
      }),
    ).toBe(true);
    expect(
      blocksServerPlan("resize", {
        ...drafts,
        resize: { ...drafts.resize, megapixels: 0, reset_size: false },
      }),
    ).toBe(true);
    expect(
      blocksServerPlan("resize", {
        ...drafts,
        resize: { ...drafts.resize, megapixels: 0, reset_size: true },
      }),
    ).toBe(false);
    expect(
      blocksServerPlan("split_video", {
        ...drafts,
        split_video: { ...drafts.split_video, longest_seconds: 2, shortest_seconds: 5 },
      }),
    ).toBe(true);
    expect(
      blocksServerPlan("comfy_run", {
        ...drafts,
        comfy_run: { ...drafts.comfy_run, count: 0 },
      }),
    ).toBe(true);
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
    const clip = mediaItem("Clip.MP4", HOME_PATH, { file: { media_type: "video", duration: 9 } });
    const still = mediaItem("photo.png", HOME_PATH, { file: { media_type: "image" } });
    const audio = mediaItem("voice.wav", HOME_PATH, { file: { media_type: "audio" } });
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

  it("derives OperationDraft<Id> generically and supports comfy_run steps and edit_captions Sample", () => {
    expectTypeOf<OperationDraft<"trim_video">>().toEqualTypeOf<TrimVideoRunSettings>();
    expectTypeOf<OperationDraft<"edit_captions">>().toEqualTypeOf<EditCaptionsRunSettings>();
    expectTypeOf<OperationDraft<"comfy_run">>().toEqualTypeOf<ComfyRunSheetDraft>();
    expectTypeOf<OperationDraft<"auto_caption">>().toEqualTypeOf<
      OperationSettings["auto_caption"]
    >();

    // Workflow step settings (ComfyEditJobSettings) rehydrate comfy_run without casts.
    const comfyStep: StepSettings["comfy_run"] = {
      preset: "Upscale",
      seed: 42,
      prompt_text: "crisp lighting",
      inputs: { Steps: 20, Fast: true },
      overwrite_candidates: true,
    } satisfies ComfyEditJobSettings;
    const saved = emptyAutomationSettings(HOME_PATH);
    saved.comfy_run.count = 3;
    const comfyDraft = OPERATIONS.comfy_run.fromRun(comfyStep, { saved });
    expect(comfyDraft.preset).toBe("Upscale");
    expect(comfyDraft.seed).toBe("42");
    expect(comfyDraft.inputs).toEqual({ Steps: "20", Fast: "on" });
    expect(comfyDraft.count).toBe(3);

    // Contract compile check: both comfy_run and edit_captions fit defineOperation cleanly.
    const comfySpec = defineOperation({
      id: "comfy_run",
      icon: iconWorkflow,
      group: "integrations",
      description: "Runs a preset.",
      Form: ({ context }) => (context.saved?.comfy_run ? null : null),
      Sample: ({ value, context, plan, disabled }) =>
        value.preset && context.selectedComfyPreset && plan.generates && disabled ? null : null,
      toDraft: (remembered, context) => OPERATIONS.comfy_run.toDraft(remembered, context),
      fromRun: (settings, context) => OPERATIONS.comfy_run.fromRun(settings, context),
      problem: (draft, context) => OPERATIONS.comfy_run.problem(draft, context),
      toSettings: (draft, context) => OPERATIONS.comfy_run.toSettings(draft, context),
      toStep: (draft, context) => OPERATIONS.comfy_run.toStep!(draft, context),
      summary: (settings, context) => OPERATIONS.comfy_run.summary(settings, context),
    });

    const editCaptionsSpec = defineOperation({
      id: "edit_captions",
      icon: iconPencilSparkles,
      group: "captions",
      description: "Rewrites captions.",
      Form: () => null,
      Sample: ({ value, activeItems, context, plan, disabled }) =>
        value.instruction &&
        activeItems.length > 0 &&
        context.folderPath &&
        context.paths &&
        context.visionReady &&
        !context.visionUnreachable &&
        plan.actionCount > 0 &&
        !disabled
          ? null
          : null,
      toDraft: (remembered) => ({ ...remembered, backup: true }),
      fromRun: (settings) => ({
        ...emptyAutomationSettings("").edit_captions,
        backup: true,
        ...settings,
      }),
      problem: (draft) => (draft.instruction.trim() ? null : "Enter an instruction."),
      toSettings: (draft) => ({ ...draft, instruction: draft.instruction.trim() }),
      toStep: (draft) => ({ ...draft }),
      summary: (settings, context) => OPERATIONS.edit_captions.summary(settings, context),
    });

    expect(comfySpec.fromRun(comfyStep, {}).preset).toBe("Upscale");
    expect(
      editCaptionsSpec.problem({ ...emptyAutomationSettings("").edit_captions, backup: true }, {}),
    ).toBe("Enter an instruction.");
  });
});
