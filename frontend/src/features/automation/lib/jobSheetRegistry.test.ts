import { describe, expect, it } from "vite-plus/test";
import {
  createBlankShowcaseItem,
  createInitialJobDrafts,
  formatRenameTarget,
  planAutoAdjust,
  planAutoCaption,
  planBackupCaptions,
  planBatchRename,
  planCheckQuality,
  planComfyRun,
  planComfyShowcase,
  planFindDuplicates,
  planJob,
  planReplaceCaptions,
  planResize,
  planRestoreCaptions,
  planSetCaptions,
  planSplitVideo,
  planStripMetadata,
  planTrimVideo,
  planWatermark,
  renamePreviewOrder,
  validateJobDraft,
  type JobValidationContext,
} from "@/features/automation/lib/jobSheetRegistry";
import { emptyAutomationSettings } from "@/features/automation/preferences/automationPreferences";
import { JOB_TYPES } from "@/features/jobs/lib/jobMeta";
import { mediaItem } from "@/test/fixtures";
import type { ComfyPresetSummary, GalleryItem, JobType, ResizeSource } from "@/shared/types";

const FOLDER = "C:\\Photos";

function item(name: string, overrides: Partial<GalleryItem> = {}): GalleryItem {
  return mediaItem(name, FOLDER, overrides);
}

const BASE_CTX: JobValidationContext = {
  folderName: "Photos",
  syspromptReady: true,
  rulesReady: true,
  hasCaptionBackup: true,
  visionReady: true,
  visionUnreachable: false,
  comfyReady: true,
  comfyPreset: null,
  comfyEmbedded: false,
  comfyGenerating: false,
  comfyPresetMissing: false,
  watermarkImageReady: false,
};

describe("createInitialJobDrafts", () => {
  it("resets never-remembered flags while preserving remembered folder preferences", () => {
    const saved = emptyAutomationSettings(FOLDER);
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
  });

  it("applies job-specific override settings for retry and run-again", () => {
    const drafts = createInitialJobDrafts(emptyAutomationSettings(FOLDER), undefined, {
      jobType: "set_captions",
      initialSettings: { caption: "Retry text", overwrite: true, caption_format: "ideogram" },
    });

    expect(drafts.set_captions).toEqual({
      caption: "Retry text",
      overwrite: true,
      caption_format: "ideogram",
    });
  });

  it("falls back safely when incoming automation settings omit newer job fields", () => {
    const partial = {
      folder_path: FOLDER,
      resize: { megapixels: 1, multiple: 16, mode: "larger" as const },
    } as ReturnType<typeof emptyAutomationSettings>;

    const drafts = createInitialJobDrafts(partial);

    expect(drafts.resize.megapixels).toBe(1);
    expect(drafts.resize.frame_rate).toBeNull();
    expect(drafts.split_video.mode).toBe("scenes");
    expect(drafts.trim_video.max_seconds).toBe(5);
    // The form shows a first item, so the draft holds it too.
    expect(drafts.comfy_showcase.items).toEqual([createBlankShowcaseItem()]);
  });
});

describe("validateJobDraft", () => {
  it("reports missing prerequisites and invalid inputs accurately", () => {
    const drafts = createInitialJobDrafts(emptyAutomationSettings(FOLDER));

    expect(
      validateJobDraft("auto_caption", drafts, { ...BASE_CTX, syspromptReady: false }),
    ).toMatch(/system prompt/i);
    expect(
      validateJobDraft("auto_caption", drafts, {
        ...BASE_CTX,
        syspromptReady: false,
        editingStep: true,
      }),
    ).toBeNull();
    expect(
      validateJobDraft("check_caption_rules", drafts, { ...BASE_CTX, rulesReady: false }),
    ).toMatch(/caption rules/i);
    expect(
      validateJobDraft("restore_captions", drafts, { ...BASE_CTX, hasCaptionBackup: false }),
    ).toMatch(/backup/i);

    expect(validateJobDraft("replace_captions", drafts, BASE_CTX)).toMatch(/search for/i);
    expect(
      validateJobDraft(
        "replace_captions",
        {
          ...drafts,
          replace_captions: { ...drafts.replace_captions, mode: "append", replacement: "   " },
        },
        BASE_CTX,
      ),
    ).toMatch(/text to add/i);

    expect(validateJobDraft("edit_captions", drafts, BASE_CTX)).toMatch(/instruction/i);
    expect(validateJobDraft("batch_rename", drafts, BASE_CTX)).toMatch(/name stem/i);
    expect(
      validateJobDraft(
        "batch_rename",
        { ...drafts, batch_rename: { stem: "bad:name", start_number: 1 } },
        BASE_CTX,
      ),
    ).toMatch(/cannot contain/i);
    expect(
      validateJobDraft(
        "batch_rename",
        { ...drafts, batch_rename: { stem: "ok\u0007name", start_number: 1 } },
        BASE_CTX,
      ),
    ).toMatch(/cannot contain/i);

    expect(
      validateJobDraft(
        "watermark",
        {
          ...drafts,
          watermark: { ...drafts.watermark, text_enabled: false, image_enabled: false },
        },
        BASE_CTX,
      ),
    ).toMatch(/text or the image/i);
    expect(
      validateJobDraft(
        "watermark",
        { ...drafts, watermark: { ...drafts.watermark, text_enabled: false, image_enabled: true } },
        { ...BASE_CTX, watermarkImageReady: false },
      ),
    ).toMatch(/Choose a PNG/i);

    expect(
      validateJobDraft(
        "split_video",
        {
          ...drafts,
          split_video: {
            ...drafts.split_video,
            mode: "scenes",
            longest_seconds: 3,
            shortest_seconds: 5,
          },
        },
        BASE_CTX,
      ),
    ).toMatch(/shortest clip is longer/i);

    const showcaseOverLimit = {
      ...drafts,
      comfy_showcase: {
        ...drafts.comfy_showcase,
        preset: "Portrait",
        subject_loras: Array.from({ length: 10 }, (_, i) => `lora_${i}.safetensors`),
        items: Array.from({ length: 7 }, (_, i) => ({
          label: `Prompt ${i}`,
          prompt_text: "test",
          subject_strength: 1,
          seed: null,
          source_path: null,
          loras: [],
          inputs: {},
          enabled: true,
        })),
        make_sheet: true,
      },
    };
    expect(validateJobDraft("comfy_showcase", showcaseOverLimit, BASE_CTX)).toMatch(/64 cells/i);
  });
});

describe("renamePreviewOrder and formatRenameTarget", () => {
  it("sorts by modified_at then case-insensitive name, excluding audio and models", () => {
    const files = [
      item("z.png", { modified_at: "2026-01-01T00:00:00Z" }),
      item("b.png", { modified_at: "2026-01-02T00:00:00Z" }),
      item("A.png", { modified_at: "2026-01-02T00:00:00Z" }),
      item("voice.wav", { media_type: "audio", modified_at: "2025-01-01T00:00:00Z" }),
    ];

    const ordered = renamePreviewOrder(files);
    expect(ordered.map((entry) => entry.name)).toEqual(["z.png", "A.png", "b.png"]);
    expect(formatRenameTarget("alpine", 1, 0, 3, "z.png")).toBe("alpine_001.png");
    expect(formatRenameTarget("alpine", 998, 2, 3, "B.JPG")).toBe("alpine_1000.jpg");
  });
});

describe("outcome planners", () => {
  const imgUncaptioned = item("raw.png", {
    width: 2048,
    height: 1536,
    has_description: false,
    has_caption_file: false,
    description: "",
  });
  const imgCaptioned = item("scene.jpg", {
    width: 1024,
    height: 1024,
    has_description: true,
    has_caption_file: true,
    description: "A mountain ridge under morning clouds.",
    has_backup: true,
  });
  const imgSmall = item("tiny.png", {
    width: 512,
    height: 512,
    has_description: true,
    has_caption_file: true,
    description: JSON.stringify({ high_level_description: "" }),
  });
  const clip = item("clip.mp4", {
    media_type: "video",
    width: 1280,
    height: 720,
    duration: 8.5,
    has_description: false,
    has_caption_file: false,
    description: "",
    has_backup: true,
  });
  const gif = item("loop.gif", {
    media_type: "gif",
    width: 480,
    height: 480,
    has_description: false,
    has_caption_file: false,
    description: "",
  });
  const audio = item("track.wav", {
    media_type: "audio",
    has_description: false,
    has_caption_file: false,
    description: "",
  });
  const all = [imgUncaptioned, imgCaptioned, imgSmall, clip, gif, audio];

  it("plans caption jobs with backend preview counts and same-stem deduplication", () => {
    const autoPlan = planAutoCaption(
      [imgUncaptioned, imgCaptioned, clip],
      {
        total: 3,
        from_scratch: 1,
        drafts: 1,
        long_enough: 0,
        complete: 0,
        videos: 1,
        unreadable: 0,
        outcomes: {
          [imgUncaptioned.path]: "from_scratch",
          [imgCaptioned.path]: "draft",
          [clip.path]: "video",
        },
      },
      "ideogram",
    );
    expect(autoPlan.actionCount).toBe(2);
    expect(autoPlan.tick(imgUncaptioned, 0).tone).toBe("run");
    expect(autoPlan.tick(imgCaptioned, 1).tone).toBe("attn");
    expect(autoPlan.tick(clip, 2).tone).toBe("dim");

    // Empty high_level_description JSON caption counts as empty; duplicate stems count once.
    const sameStem = item("raw.jpg", { has_description: false, description: "" });
    const setPlan = planSetCaptions([imgUncaptioned, sameStem, imgCaptioned, imgSmall], {
      caption: "test",
      caption_format: "text",
      overwrite: false,
    });
    expect(setPlan.actionCount).toBe(2);
    expect(setPlan.verb).toBeUndefined();

    const clearPlan = planSetCaptions([imgUncaptioned, sameStem, imgCaptioned, imgSmall], {
      caption: " ",
      caption_format: "text",
      overwrite: true,
    });
    expect(clearPlan.actionCount).toBe(1);
    expect(clearPlan.verb).toBe("Clear 1 caption");

    const replacePlan = planReplaceCaptions(
      [imgCaptioned, imgUncaptioned],
      {
        folder: FOLDER,
        total: 2,
        matched: 1,
        matched_paths: [imgCaptioned.path],
        samples: [{ name: imgCaptioned.name, before: "ridge", after: "peak" }],
      },
      false,
    );
    expect(replacePlan.actionCount).toBe(1);
    const drafts = createInitialJobDrafts(emptyAutomationSettings(FOLDER));
    for (const job of ["edit_captions", "check_caption_rules", "verify_captions"] as const) {
      expect(planJob(job, all, drafts, {}).actionCount).toBe(2);
    }
  });

  it("sets audio apart in every job, whatever its caption", () => {
    const drafts = createInitialJobDrafts(emptyAutomationSettings(FOLDER));
    const captioned = { has_description: true, has_caption_file: true, description: "A voice." };
    const files = [
      item("a.jpg", captioned),
      item("b.jpg", { has_description: false, has_caption_file: false }),
      item("voice.wav", { ...captioned, media_type: "audio" }),
    ];
    const legendOf = (job: JobType, items: GalleryItem[]) =>
      Object.fromEntries(
        planJob(job, items, drafts, {}).legend.map(({ label, count }) => [label, count]),
      );

    const jobs = JOB_TYPES.filter((type) => type !== "comfy_showcase");
    expect(jobs.filter((job) => legendOf(job, files)["Skip, audio"] !== 1)).toEqual([]);
    // No empty row in a folder without audio.
    const still = files.slice(0, 2);
    expect(jobs.filter((job) => "Skip, audio" in legendOf(job, still))).toEqual([]);
    for (const job of ["edit_captions", "check_caption_rules", "verify_captions"] as const) {
      expect(legendOf(job, files)["Skip, no caption"]).toBe(1);
    }
    expect(legendOf("backup_captions", files)["Skip, no caption"]).toBe(1);
  });

  it("warns that a resize may differ for files that are already edited", () => {
    const { resize } = createInitialJobDrafts(emptyAutomationSettings(FOLDER));
    const size = { width: 4000, height: 3000 };

    expect(planResize([item("a.jpg", size)], resize).note).toBeUndefined();
    expect(planResize([item("a.jpg", { ...size, has_backup: true })], resize).note).toBe(
      "Edited files may differ.",
    );
  });

  describe("resizing files that are already edited", () => {
    const { resize } = createInitialJobDrafts(emptyAutomationSettings(FOLDER));
    const draft = { ...resize, megapixels: 1, multiple: 16, mode: "larger" as const };
    // Listed as an earlier run left it; the original is larger.
    const shrunk = item("a.jpg", { width: 512, height: 512, has_backup: true });
    const source = (options: Partial<ResizeSource>) => ({
      [shrunk.path]: { width: 4096, height: 4096, fit: null, scale: 1, ...options },
    });
    const outcomeOf = (sources: Record<string, ResizeSource>, change: Partial<typeof draft> = {}) =>
      planResize([shrunk], { ...draft, ...change }, sources)
        .legend.filter(({ count }) => count > 0)
        .map(({ key }) => key);

    it("counts from the original, not from the size an earlier run left", () => {
      const plan = planResize(
        [shrunk],
        draft,
        source({ fit: { megapixels: 0.25, multiple: 16, mode: "larger" } }),
      );
      expect(plan.actionCount).toBe(1);
      expect(plan.note).toBeUndefined();
    });

    it("leaves a file that already has this fit", () => {
      expect(outcomeOf(source({ fit: { megapixels: 1, multiple: 16, mode: "larger" } }))).toEqual([
        "fits",
      ]);
    });

    it("leaves a file an earlier run resized when the new choice skips it", () => {
      expect(outcomeOf(source({ scale: 0.5 }), { megapixels: 20 })).toEqual(["fits"]);
    });

    it("resets only files that were resized, not every edited file", () => {
      expect(outcomeOf(source({}), { reset_size: true })).toEqual(["keep"]);
      expect(outcomeOf(source({ scale: 0.5 }), { reset_size: true })).toEqual(["shrink"]);
    });

    it("changes only the frame rate of a video that has this fit at another rate", () => {
      const clip = item("clip.mp4", { media_type: "video", has_backup: true });
      const fit = { megapixels: 1, multiple: 16, mode: "larger" as const };
      const stored = { [clip.path]: { width: 1920, height: 1080, fit, scale: 1, frame_rate: 24 } };
      const count = (frame_rate: 16 | 24) =>
        planResize([clip], { ...draft, frame_rate }, stored as Record<string, ResizeSource>)
          .actionCount;
      expect([count(16), count(24)]).toEqual([1, 0]);
    });

    it("takes a file the preview does not name as it is listed", () => {
      expect(outcomeOf({})).toEqual(["fits"]);
    });
  });

  it("plans check, media, file, and ComfyUI jobs accurately", () => {
    const defaults = emptyAutomationSettings(FOLDER);

    expect(planFindDuplicates(all).actionCount).toBe(5);
    const qualityPlan = planCheckQuality(all, defaults.check_quality);
    expect(qualityPlan.actionCount).toBe(5);
    expect(qualityPlan.legend.find((e) => e.key === "small")?.count).toBeGreaterThan(0);

    expect(
      planAutoAdjust(all, { replace_adjustments: false, reset_adjustments: false }).actionCount,
    ).toBe(4);
    expect(
      planAutoAdjust(all, { replace_adjustments: false, reset_adjustments: true }).actionCount,
    ).toBe(2);

    const resizePlan = planResize(all, {
      ...defaults.resize,
      megapixels: 1,
      mode: "both",
      reset_size: false,
    });
    expect(resizePlan.legend.find((e) => e.key === "shrink")?.count).toBe(1);
    expect(resizePlan.legend.find((e) => e.key === "grow")?.count).toBe(2);

    expect(
      planTrimVideo(all, { max_seconds: 5, keep: "start", reset_trim: false }).actionCount,
    ).toBe(1);
    expect(
      planTrimVideo(all, { max_seconds: 10, keep: "start", reset_trim: false }).actionCount,
    ).toBe(0);
    expect(planSplitVideo(all).actionCount).toBe(1);
    expect(planWatermark(all).actionCount).toBe(5);
    // Audio is counted, and shown as skipped.
    expect(planBatchRename(all).actionCount).toBe(5);
    expect(planBatchRename(all).legend.find((e) => e.key === "audio")?.count).toBe(1);
    expect(planStripMetadata(all).actionCount).toBe(4);
    expect(planBackupCaptions(all).actionCount).toBe(2);

    const restorePlan = planRestoreCaptions(
      [imgCaptioned, imgUncaptioned],
      {
        total: 2,
        changed: 1,
        missing: 0,
        unchanged: 1,
        unchanged_paths: [imgUncaptioned.path],
        orphaned: 1,
        updated_at: "2026-01-01T12:00:00Z",
        samples: [
          {
            name: imgCaptioned.name,
            path: imgCaptioned.path,
            current: "now",
            backup: "before",
            error: null,
          },
        ],
      },
      false,
    );
    expect(restorePlan.actionCount).toBe(1);
    expect(restorePlan.note).toMatch(/1 backup has no media/);

    const preset: ComfyPresetSummary = {
      name: "Upscale",
      source_kind: "image",
      generates: false,
      accepts_prompt: true,
      accepts_seed: true,
      accepts_generation_seed: true,
      accepts_loras: true,
      inputs: [],
    };
    const editComfy = planComfyRun(
      all,
      { ...createInitialJobDrafts(defaults).comfy_run, count: 4 },
      preset,
      false,
    );
    expect(editComfy.makes).toBe(0);
    expect(editComfy.actionCount).toBe(4);

    const genComfy = planComfyRun(
      all,
      { ...createInitialJobDrafts(defaults).comfy_run, count: 4 },
      preset,
      true,
    );
    expect(genComfy.makes).toBe(4);
    expect(genComfy.actionCount).toBe(4);

    const showcasePlan = planComfyShowcase({
      ...defaults.comfy_showcase,
      subject_loras: ["a.safetensors", "b.safetensors"],
      items: [
        {
          label: "One",
          prompt_text: "a",
          subject_strength: 1,
          seed: null,
          source_path: null,
          loras: [],
          inputs: {},
          enabled: true,
        },
        {
          label: "Two",
          prompt_text: "b",
          subject_strength: 1,
          seed: null,
          source_path: null,
          loras: [],
          inputs: {},
          enabled: false,
        },
        {
          label: "Three",
          prompt_text: "c",
          subject_strength: 1,
          seed: null,
          source_path: null,
          loras: [],
          inputs: {},
          enabled: true,
        },
      ],
    });
    expect(showcasePlan.makes).toBe(4);
    expect(showcasePlan.actionCount).toBe(4);
  });
});
