import { act, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";
import type { JobType } from "@/shared/types";
import type { EmbeddedGenerateWorkflow } from "@/features/automation/types";
import {
  emptyAutomationSettings,
  loadAutomationSettings,
} from "@/features/automation/preferences/automationPreferences";
import { useAutomationDialogOverlays } from "./useAutomationDialogOverlays";

import type * as AutomationPreferences from "@/features/automation/preferences/automationPreferences";
import { createTestQueryClient, renderHookWithQueryClient } from "@/test/queryClient";
import type { JobStartBody } from "@/shared/api/jobStartBodies";
import { NetworkError } from "@/shared/api/http";

import type * as Notifications from "@/shared/notifications/notifications";

const notify = vi.hoisted(() => vi.fn<ReturnType<typeof Notifications.useNotify>>());
vi.mock("@/shared/notifications/notifications", async (importOriginal) => ({
  ...(await importOriginal<typeof Notifications>()),
  useNotify: () => notify,
}));

vi.mock("@/features/automation/preferences/automationPreferences", async (importOriginal) => {
  const actual = await importOriginal<typeof AutomationPreferences>();
  return {
    ...actual,
    loadAutomationSettings: vi.fn<typeof loadAutomationSettings>(async (folderPath: string) => ({
      ...actual.emptyAutomationSettings(folderPath),
      verify_captions: {
        mode: "instruct" as const,
        reasoning_effort: "medium" as const,
        preserve_thinking: true,
        instruction: "Outdoor portraits.",
        sysprompt_placement: "off" as const,
      },
      watermark: {
        text_enabled: true,
        text: "Sample Studio",
        size: "large" as const,
        opacity: 75 as const,
        position: "top_left" as const,
        image_enabled: false,
        image_size: "medium" as const,
        image_opacity: 100 as const,
        image_position: "top_right" as const,
        strip_metadata: false,
      },
      find_duplicates: { threshold: "loose" as const },
    })),
  };
});

function setupOverlays(
  startingJobType: JobType | null = null,
  scope: { itemCount?: number; folderItemCount?: number; selectionActive?: boolean } = {},
) {
  const startJob = vi
    .fn<
      (jobType: JobType, folder: string, body?: JobStartBody, paths?: string[]) => Promise<unknown>
    >()
    .mockResolvedValue({ id: "job-1" });
  const { itemCount = 3, folderItemCount = 3, selectionActive = false } = scope;

  const { result } = renderHookWithQueryClient(() =>
    useAutomationDialogOverlays({
      folderPath: "C:\\Photos",
      folderLabel: "Photos",
      startingJobType,
      itemCount,
      folderItemCount,
      scopeKind: selectionActive ? "selected" : "folder",
      startJob,
    }),
  );

  return { result, startJob };
}

describe("useAutomationDialogOverlays showcase", () => {
  it("keeps the dialog and its items until the job is accepted", async () => {
    const { result, startJob } = setupOverlays();
    await act(async () => result.current.openDialogForJobType("comfy_showcase"));
    const body = emptyAutomationSettings("C:\\Photos").comfy_showcase;

    // The context answers null once it has reported a refusal.
    startJob.mockResolvedValueOnce(null);
    await act(async () => result.current.dialogs.comfyShowcase.onConfirm(body));
    expect(result.current.dialogs.comfyShowcase.open).toBe(true);

    await act(async () => result.current.dialogs.comfyShowcase.onConfirm(body));
    expect(startJob).toHaveBeenLastCalledWith("comfy_showcase", "C:\\Photos", body);
    expect(result.current.dialogs.comfyShowcase.open).toBe(false);
  });
});

describe("useAutomationDialogOverlays scope", () => {
  it("freezes target paths and preview counts before loading the dialog", async () => {
    const paths = ["C:\\Photos\\one.png"];
    const startJob = vi
      .fn<
        (
          jobType: JobType,
          folder: string,
          body?: JobStartBody,
          paths?: string[],
        ) => Promise<unknown>
      >()
      .mockResolvedValue({ id: "job-1" });
    const { result, rerender } = renderHookWithQueryClient(() =>
      useAutomationDialogOverlays({
        folderPath: "C:\\Photos",
        folderLabel: "Photos",
        startingJobType: null,
        itemCount: paths.length,
        folderItemCount: 3,
        scopeKind: "visible",
        startJob,
        getJobPaths: () => paths,
      }),
    );
    await act(async () => result.current.openDialogForJobType("replace_captions"));
    paths.push("C:\\Photos\\two.png");
    rerender();
    expect(result.current.dialogs.replaceCaptions.scope.itemCount).toBe(1);
    expect(result.current.dialogs.replaceCaptions.selectedPaths).toEqual(["C:\\Photos\\one.png"]);
    await act(async () =>
      result.current.dialogs.replaceCaptions.onConfirm({
        mode: "replace",
        search: "lake",
        replacement: "river",
        useRegex: false,
        caseSensitive: false,
        backup: false,
      }),
    );
    expect(startJob.mock.calls[0][3]).toEqual(["C:\\Photos\\one.png"]);
    expect(startJob.mock.calls[0][2]).toEqual({
      mode: "replace",
      search: "lake",
      replacement: "river",
      use_regex: false,
      case_sensitive: false,
      backup: false,
    });
  });

  it("does not open an ordinary bulk dialog for an empty target", async () => {
    const startJob =
      vi.fn<
        (
          jobType: JobType,
          folder: string,
          body?: JobStartBody,
          paths?: string[],
        ) => Promise<unknown>
      >();
    const { result } = renderHookWithQueryClient(() =>
      useAutomationDialogOverlays({
        folderPath: "C:\\Photos",
        folderLabel: "Photos",
        startingJobType: null,
        itemCount: 0,
        folderItemCount: 3,
        scopeKind: "visible",
        startJob,
        getJobPaths: () => [],
      }),
    );
    await act(async () => result.current.openDialogForJobType("set_captions"));
    expect(result.current.dialogs.setCaptions.open).toBe(false);
    expect(startJob).not.toHaveBeenCalled();
  });

  it("submits whole-folder training without a filtered path list", async () => {
    const startJob = vi
      .fn<
        (
          jobType: JobType,
          folder: string,
          body?: JobStartBody,
          paths?: string[],
        ) => Promise<unknown>
      >()
      .mockResolvedValue({ id: "job-1" });
    const { result } = renderHookWithQueryClient(() =>
      useAutomationDialogOverlays({
        folderPath: "C:\\Photos",
        folderLabel: "Photos",
        startingJobType: null,
        itemCount: 1,
        folderItemCount: 3,
        scopeKind: "visible",
        startJob,
        getJobPaths: () => ["C:\\Photos\\one.png"],
      }),
    );
    await act(async () => result.current.openDialogForJobType("train_lora"));
    expect(result.current.dialogs.trainLora.scope.kind).toBe("folder");
    expect(result.current.dialogs.trainLora.scope.itemCount).toBe(3);
    await act(async () =>
      result.current.dialogs.trainLora.onConfirm({
        loraName: "sample_train_v1",
        triggerWord: "",
        prompts: ["a lake"],
        model: "h3_fl2va",
        template: null,
      }),
    );
    expect(startJob.mock.calls[0][3]).toBeUndefined();
  });
  it("reports the selection when one is narrowing the jobs", () => {
    const { result } = setupOverlays(null, {
      itemCount: 23,
      folderItemCount: 2473,
      selectionActive: true,
    });

    expect(result.current.dialogs.setCaptions.scope).toMatchObject({
      itemCount: 23,
      folderLabel: "Photos",
      kind: "selected" as const,
    });
  });

  it("reports the whole folder when nothing is selected", () => {
    const { result } = setupOverlays(null, { itemCount: 2473, folderItemCount: 2473 });

    expect(result.current.dialogs.setCaptions.scope).toMatchObject({
      itemCount: 2473,
      kind: "folder" as const,
    });
  });

  /** train_lora drops selected paths; a selection here would promise a narrowing it never does. */
  it("keeps LoRA training on the folder and says why while a selection is active", () => {
    const { result } = setupOverlays(null, {
      itemCount: 23,
      folderItemCount: 2473,
      selectionActive: true,
    });

    expect(result.current.dialogs.trainLora.scope).toMatchObject({
      itemCount: 2473,
      kind: "folder" as const,
    });
    expect(result.current.dialogs.trainLora.scope.note).toMatch(/whole folder/i);
  });

  it("names generation's destination and never sends the selection", async () => {
    const startJob = vi
      .fn<
        (
          jobType: JobType,
          folder: string,
          body?: JobStartBody,
          paths?: string[],
        ) => Promise<unknown>
      >()
      .mockResolvedValue({ id: "job-1" });
    const { result } = renderHookWithQueryClient(() =>
      useAutomationDialogOverlays({
        folderPath: "C:Photos",
        folderLabel: "Photos",
        startingJobType: null,
        // Filters that match nothing still leave a folder to generate into.
        itemCount: 0,
        folderItemCount: 0,
        scopeKind: "visible",
        startJob,
        getJobPaths: () => [],
      }),
    );

    await act(async () => result.current.openDialogForJobType("comfy_run"));
    expect(result.current.dialogs.comfyRun.open).toBe(true);
    expect(result.current.dialogs.comfyRun.destinationScope).toMatchObject({
      kind: "destination",
      folderLabel: "Photos",
    });

    await act(async () =>
      result.current.dialogs.comfyRun.onConfirm({
        preset: "txt2img",
        seed: null,
        promptText: "a lake",
        inputs: { Steps: 8 },
        generates: true,
        overwriteCandidates: false,
        count: 3,
        namePrefix: "lake",
        captionFromPrompt: true,
        mode: "generate",
        startPath: null,
      }),
    );
    expect(startJob).toHaveBeenCalledWith(
      "comfy_run",
      "C:Photos",
      {
        preset: "txt2img",
        seed: null,
        prompt_text: "a lake",
        inputs: { Steps: 8 },
        overwrite_candidates: false,
        mode: "generate",
        start_path: null,
        count: 3,
        name_prefix: "lake",
        caption_from_prompt: true,
      },
      undefined,
    );
  });

  it("runs an editing preset on the selection it opened with", async () => {
    const startJob = vi
      .fn<
        (
          jobType: JobType,
          folder: string,
          body?: JobStartBody,
          paths?: string[],
        ) => Promise<unknown>
      >()
      .mockResolvedValue({ id: "job-1" });
    const { result } = renderHookWithQueryClient(() =>
      useAutomationDialogOverlays({
        folderPath: "C:Photos",
        folderLabel: "Photos",
        startingJobType: null,
        itemCount: 1,
        folderItemCount: 3,
        scopeKind: "selected",
        startJob,
        getJobPaths: () => ["C:Photos/a.png"],
      }),
    );

    await act(async () => result.current.openDialogForJobType("comfy_run"));
    expect(result.current.dialogs.comfyRun.editOnly).toBe(false);
    await act(async () =>
      result.current.dialogs.comfyRun.onConfirm({
        preset: "upscale",
        seed: 7,
        promptText: "",
        inputs: {},
        generates: false,
        overwriteCandidates: true,
        count: 1,
        namePrefix: "",
        captionFromPrompt: false,
        mode: "edit",
        startPath: null,
      }),
    );
    expect(startJob).toHaveBeenCalledWith(
      "comfy_run",
      "C:Photos",
      expect.objectContaining({ preset: "upscale", seed: 7, overwrite_candidates: true }),
      ["C:Photos/a.png"],
    );
  });

  it("keeps only an edit's settings in a workflow step", async () => {
    const startJob = vi
      .fn<
        (
          jobType: JobType,
          folder: string,
          body?: JobStartBody,
          paths?: string[],
        ) => Promise<unknown>
      >()
      .mockResolvedValue(null);
    const { result } = renderHookWithQueryClient(() =>
      useAutomationDialogOverlays({
        folderPath: "C:Photos",
        folderLabel: "Photos",
        startingJobType: null,
        itemCount: 1,
        folderItemCount: 1,
        startJob,
        stepMode: { confirmLabel: "Save step", note: "Runs on the workflow's files." },
      }),
    );

    await act(async () => result.current.openDialogForJobType("comfy_run"));
    expect(result.current.dialogs.comfyRun.editOnly).toBe(true);
    await act(async () =>
      result.current.dialogs.comfyRun.onConfirm({
        preset: "upscale",
        seed: null,
        promptText: "sharp",
        inputs: {},
        generates: false,
        overwriteCandidates: false,
        count: 4,
        namePrefix: "x",
        captionFromPrompt: true,
        mode: "edit",
        startPath: null,
      }),
    );
    expect(startJob).toHaveBeenCalledWith(
      "comfy_run",
      "C:Photos",
      {
        preset: "upscale",
        seed: null,
        prompt_text: "sharp",
        inputs: {},
        overwrite_candidates: false,
      },
      undefined,
    );
  });

  it("runs a file's own workflow as the job's source, never as a preset", async () => {
    const startJob = vi
      .fn<
        (
          jobType: JobType,
          folder: string,
          body?: JobStartBody,
          paths?: string[],
        ) => Promise<unknown>
      >()
      .mockResolvedValue({ id: "job-1" });
    const embedded: EmbeddedGenerateWorkflow = {
      mediaPath: "C:Photos/render_.png",
      mediaName: "render_.png",
      nodeId: "9",
      generation: { accepts_prompt: true, accepts_seed: true, inputs: [] },
      branch: {
        node_id: "9",
        class_type: "SaveImage",
        label: "Render",
        is_preview: false,
        matches_filename: true,
        mismatches: [],
        prompts: [],
        parameters: [],
        loras: [],
        stages: [],
        shared: [],
        map: [],
      },
    };
    const { result } = renderHookWithQueryClient(() =>
      useAutomationDialogOverlays({
        folderPath: "C:Photos",
        folderLabel: "Photos",
        startingJobType: null,
        itemCount: 1,
        folderItemCount: 1,
        startJob,
      }),
    );

    await act(async () => result.current.openDialogForJobType("comfy_run", { embedded }));
    expect(result.current.dialogs.comfyRun.embedded).toBe(embedded);

    await act(async () =>
      result.current.dialogs.comfyRun.onConfirm({
        preset: "render_",
        seed: null,
        promptText: "",
        inputs: {},
        generates: true,
        overwriteCandidates: false,
        count: 1,
        namePrefix: "",
        captionFromPrompt: false,
        mode: "generate",
        startPath: "C:Photos/start.png",
      }),
    );
    expect(startJob).toHaveBeenCalledWith(
      "comfy_run",
      "C:Photos",
      expect.objectContaining({
        preset: "",
        source: { path: "C:Photos/render_.png", node_id: "9" },
        start_path: "C:Photos/start.png",
      }),
      undefined,
    );
    expect(result.current.dialogs.comfyRun.embedded).toBeUndefined();
  });

  it("always explains that search and filters do not narrow LoRA training", () => {
    const { result } = setupOverlays(null, { itemCount: 2473, folderItemCount: 2473 });

    expect(result.current.dialogs.trainLora.scope.note).toContain("Search, filters, and selection");
  });
});

describe("useAutomationDialogOverlays", () => {
  it("hands the auto-caption dialog the folder whose system prompt it names", async () => {
    const { result } = setupOverlays();

    await act(async () => {
      result.current.openDialogForJobType("auto_caption");
    });
    await waitFor(() => expect(result.current.dialogs.autoCaption.open).toBe(true));

    expect(result.current.dialogs.autoCaption.folderPath).toBe("C:\\Photos");
  });

  it("opens dialogs and starts jobs after confirm", async () => {
    const { result, startJob } = setupOverlays();

    await act(async () => {
      result.current.openDialogForJobType("set_captions");
    });
    expect(result.current.dialogs.setCaptions.open).toBe(true);

    await act(async () => {
      result.current.dialogs.setCaptions.onConfirm("A sunny day", true);
    });

    expect(result.current.dialogs.setCaptions.open).toBe(false);
    expect(startJob).toHaveBeenCalledWith(
      "set_captions",
      "C:\\Photos",
      { caption: "A sunny day", overwrite: true },
      undefined,
    );
  });

  it("sends the auto-caption mode and audio choice", async () => {
    const { result, startJob } = setupOverlays();

    await act(async () => {
      result.current.openDialogForJobType("auto_caption");
    });

    await act(async () => {
      result.current.dialogs.autoCaption.onConfirm({
        mode: "instruct",
        caption_audio: true,
        reasoning_effort: "xhigh",
        preserve_thinking: false,
      });
    });

    expect(result.current.dialogs.autoCaption.open).toBe(false);
    expect(startJob).toHaveBeenCalledWith(
      "auto_caption",
      "C:\\Photos",
      {
        mode: "instruct",
        caption_audio: true,
        reasoning_effort: "xhigh",
        preserve_thinking: false,
      },
      undefined,
    );
  });

  it("fetches preferences before opening verify captions dialog", async () => {
    const { result, startJob } = setupOverlays();

    await act(async () => {
      result.current.openDialogForJobType("verify_captions");
    });
    expect(result.current.dialogs.verifyCaptions.open).toBe(true);
    expect(result.current.dialogs.verifyCaptions.initialSettings).toEqual({
      mode: "instruct",
      reasoning_effort: "medium",
      preserve_thinking: true,
      instruction: "Outdoor portraits.",
      sysprompt_placement: "off",
    });

    await act(async () => {
      result.current.dialogs.verifyCaptions.onConfirm({
        mode: "thinking",
        instruction: "Outdoor portraits.",
        reasoning_effort: "low",
        preserve_thinking: true,
        sysprompt_placement: "off",
      });
    });

    expect(result.current.dialogs.verifyCaptions.open).toBe(false);
    expect(startJob).toHaveBeenCalledWith(
      "verify_captions",
      "C:\\Photos",
      {
        mode: "thinking",
        instruction: "Outdoor portraits.",
        reasoning_effort: "low",
        preserve_thinking: true,
        sysprompt_placement: "off",
      },
      undefined,
    );
  });

  it("starts a resize with the chosen budget and grid", async () => {
    const { result, startJob } = setupOverlays();

    await act(async () => {
      result.current.openDialogForJobType("resize");
    });
    expect(result.current.dialogs.resize.initialSettings).toEqual({
      megapixels: 2,
      multiple: 32,
      mode: "larger",
    });

    await act(async () => {
      result.current.dialogs.resize.onConfirm({
        megapixels: 1.5,
        multiple: 8,
        mode: "smaller",
        reset_size: false,
        frame_rate: 16,
      });
    });

    expect(result.current.dialogs.resize.open).toBe(false);
    expect(startJob).toHaveBeenCalledWith(
      "resize",
      "C:\\Photos",
      { megapixels: 1.5, multiple: 8, mode: "smaller", reset_size: false, frame_rate: 16 },
      undefined,
    );
  });

  it("starts a trim with the chosen length and part to keep", async () => {
    const { result, startJob } = setupOverlays();

    await act(async () => {
      result.current.openDialogForJobType("trim_video");
    });
    expect(result.current.dialogs.trimVideo.initialSettings).toEqual({
      max_seconds: 5,
      keep: "start",
    });

    await act(async () => {
      result.current.dialogs.trimVideo.onConfirm({
        max_seconds: 3,
        keep: "end",
        reset_trim: false,
      });
    });

    expect(result.current.dialogs.trimVideo.open).toBe(false);
    expect(startJob).toHaveBeenCalledWith(
      "trim_video",
      "C:\\Photos",
      { max_seconds: 3, keep: "end", reset_trim: false },
      undefined,
    );
  });

  it("fetches preferences before opening the watermark dialog", async () => {
    const { result, startJob } = setupOverlays();

    await act(async () => {
      result.current.openDialogForJobType("watermark");
    });
    expect(result.current.dialogs.watermark.open).toBe(true);
    const stored = {
      text_enabled: true,
      text: "Sample Studio",
      size: "large",
      opacity: 75,
      position: "top_left",
      image_enabled: false,
      image_size: "medium",
      image_opacity: 100,
      image_position: "top_right",
      strip_metadata: false,
    } as const;
    expect(result.current.dialogs.watermark.initialSettings).toEqual(stored);

    const draft = {
      ...stored,
      text_enabled: false,
      image_enabled: true,
      image_size: "large",
      image_opacity: 50,
      image_position: "bottom_left",
      strip_metadata: true,
    } as const;
    await act(async () => {
      result.current.dialogs.watermark.onConfirm(draft);
    });

    expect(result.current.dialogs.watermark.open).toBe(false);
    expect(startJob).toHaveBeenCalledWith("watermark", "C:\\Photos", draft, undefined);
  });

  it("starts auto-adjust with the choice to replace earlier adjustments", async () => {
    const { result, startJob } = setupOverlays();

    await act(async () => {
      result.current.openDialogForJobType("auto_adjust");
    });
    expect(result.current.dialogs.autoAdjust.open).toBe(true);

    await act(async () => {
      result.current.dialogs.autoAdjust.onConfirm(true, false);
    });

    expect(result.current.dialogs.autoAdjust.open).toBe(false);
    expect(startJob).toHaveBeenCalledWith(
      "auto_adjust",
      "C:\\Photos",
      { replace_adjustments: true, reset_adjustments: false },
      undefined,
    );
  });

  it("starts auto-adjust in reset mode", async () => {
    const { result, startJob } = setupOverlays();

    await act(async () => {
      result.current.openDialogForJobType("auto_adjust");
      result.current.dialogs.autoAdjust.onConfirm(false, true);
    });

    expect(startJob).toHaveBeenCalledWith(
      "auto_adjust",
      "C:\\Photos",
      { replace_adjustments: false, reset_adjustments: true },
      undefined,
    );
  });

  it("keeps at most one dialog open", async () => {
    const { result } = setupOverlays();

    await act(async () => {
      result.current.openDialogForJobType("batch_rename");
    });
    expect(result.current.dialogs.batchRename.open).toBe(true);

    await act(async () => {
      result.current.openDialogForJobType("auto_caption");
    });
    expect(result.current.dialogs.autoCaption.open).toBe(true);
    expect(result.current.dialogs.batchRename.open).toBe(false);
  });

  it("marks dialog busy from startingJobType", () => {
    const { result } = setupOverlays("set_captions");

    expect(result.current.dialogs.setCaptions.busy).toBe(true);
    expect(result.current.dialogs.batchRename.busy).toBe(false);
  });

  it("opens the LoRA training dialog and starts the job after confirm", async () => {
    const { result, startJob } = setupOverlays();

    await act(async () => {
      result.current.openDialogForJobType("train_lora");
    });
    expect(result.current.dialogs.trainLora.open).toBe(true);

    await act(async () => {
      result.current.dialogs.trainLora.onConfirm({
        loraName: "sample_train_v1",
        triggerWord: "",
        prompts: ["a mountain lake at sunrise"],
        model: "h3_fl2va",
        template: null,
      });
    });

    expect(result.current.dialogs.trainLora.open).toBe(false);
    expect(startJob).toHaveBeenCalledWith(
      "train_lora",
      "C:\\Photos",
      {
        lora_name: "sample_train_v1",
        trigger_word: "",
        prompts: ["a mountain lake at sunrise"],
        model: "h3_fl2va",
        template: null,
      },
      undefined,
    );
  });
});

describe("useAutomationDialogOverlays saved settings", () => {
  const DIALOG_JOB_TYPES = [
    ["setCaptions", "set_captions"],
    ["replaceCaptions", "replace_captions"],
    ["backupCaptions", "backup_captions"],
    ["autoCaption", "auto_caption"],
    ["verifyCaptions", "verify_captions"],
    ["editCaptions", "edit_captions"],
    ["findDuplicates", "find_duplicates"],
    ["batchRename", "batch_rename"],
    ["trainLora", "train_lora"],
    ["watermark", "watermark"],
    ["resize", "resize"],
    ["splitVideo", "split_video"],
    ["trimVideo", "trim_video"],
    ["comfyRun", "comfy_run"],
  ] as const;

  it("hands every dialog its own block of this folder's settings", async () => {
    const { result } = setupOverlays();
    const expected = await loadAutomationSettings("C:\\Photos", createTestQueryClient());

    for (const [dialog, jobType] of DIALOG_JOB_TYPES) {
      await act(async () => {
        result.current.openDialogForJobType(jobType);
      });

      expect(result.current.dialogs[dialog].initialSettings).toEqual(expected[jobType]);
    }
  });

  it("loads the settings once per open", async () => {
    const { result } = setupOverlays();
    vi.mocked(loadAutomationSettings).mockClear();

    await act(async () => {
      result.current.openDialogForJobType("watermark");
    });

    expect(loadAutomationSettings).toHaveBeenCalledTimes(1);
    expect(loadAutomationSettings).toHaveBeenCalledWith("C:\\Photos", expect.anything());
  });

  it("drops the settings again when a dialog is cancelled", async () => {
    const { result } = setupOverlays();

    await act(async () => {
      result.current.openDialogForJobType("find_duplicates");
    });
    expect(result.current.dialogs.findDuplicates.initialSettings).not.toBeNull();

    act(() => {
      result.current.dialogs.findDuplicates.onCancel();
    });

    expect(result.current.dialogs.findDuplicates.initialSettings).toBeNull();
  });

  it("falls back to the defaults when preferences cannot be read", async () => {
    vi.mocked(loadAutomationSettings).mockResolvedValueOnce(emptyAutomationSettings("C:\\Photos"));
    const { result } = setupOverlays();

    await act(async () => {
      result.current.openDialogForJobType("find_duplicates");
    });

    expect(result.current.dialogs.findDuplicates.initialSettings).toEqual({ threshold: "near" });
  });

  it("reports an unreachable backend instead of opening on the defaults", async () => {
    notify.mockClear();
    vi.mocked(loadAutomationSettings).mockRejectedValueOnce(new NetworkError());
    const { result } = setupOverlays();

    await act(async () => {
      result.current.openDialogForJobType("watermark");
    });

    expect(result.current.dialogs.watermark.open).toBe(false);
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({
        variant: "danger",
        message: expect.stringContaining("Backend unreachable"),
      }),
    );
  });
});

describe("useAutomationDialogOverlays edit captions", () => {
  it("sends the instruction, the model controls and the backup choice", async () => {
    const { result, startJob } = setupOverlays();

    await act(async () => {
      result.current.openDialogForJobType("edit_captions");
    });
    expect(result.current.dialogs.editCaptions.open).toBe(true);

    await act(async () => {
      result.current.dialogs.editCaptions.onConfirm({
        mode: "thinking",
        instruction: "Rewrite in present tense.",
        reasoning_effort: "low",
        preserve_thinking: false,
        vision: true,
        sysprompt_placement: "off",
        backup: false,
      });
    });

    expect(result.current.dialogs.editCaptions.open).toBe(false);
    expect(startJob).toHaveBeenCalledWith(
      "edit_captions",
      "C:\\Photos",
      {
        mode: "thinking",
        instruction: "Rewrite in present tense.",
        reasoning_effort: "low",
        preserve_thinking: false,
        vision: true,
        sysprompt_placement: "off",
        backup: false,
      },
      undefined,
    );
  });
});
