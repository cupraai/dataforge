import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  fetchWatermarkImageInfo,
  previewAutoCaption,
  previewCaptionReplacements,
  previewCaptionRestore,
  uploadWatermarkImage,
} from "@/features/automation/api/jobs";
import { comfyLorasQueryOptions } from "@/features/automation/api/showcase";
import {
  VISION_MODEL_QUERY_KEY,
  fetchVisionLlmInfo,
  visionModelLabel,
} from "@/features/automation/api/visionLlm";
import {
  AutoCaptionSample,
  BatchRenameSample,
  EditCaptionsDryRunSample,
  ReplaceCaptionsSample,
  RestoreCaptionsSample,
} from "@/features/automation/components/jobSheet/JobFormsGroupA";
import {
  AutoAdjustSample,
  ComfyRunSample,
  ComfyShowcaseSample,
  ResizeSample,
  TrimVideoSample,
  WatermarkSample,
  type PickedWatermarkPng,
} from "@/features/automation/components/jobSheet/JobFormsGroupB";
import { JobFormSwitch } from "@/features/automation/components/jobSheet/JobFormSwitch";
import { JobList } from "@/features/automation/components/jobSheet/JobList";
import { JobOutcome } from "@/features/automation/components/jobSheet/JobOutcome";
import { JobServiceLine } from "@/features/automation/components/jobSheet/JobSheetPrimitives";
import type { ServiceState } from "@/features/automation/components/ServiceStatus";
import type { ShowcaseLoras } from "@/features/automation/hooks/useShowcaseLoras";
import { comfyPresetsQueryOptions } from "@/features/automation/lib/automationQueries";
import { parseInput } from "@/features/automation/lib/comfyInputs";
import {
  JOB_SHEET_META,
  comfyDraftFromSaved,
  createInitialJobDrafts,
  planAutoAdjust,
  planAutoCaption,
  planBackupCaptions,
  planBatchRename,
  planCheckCaptionRules,
  planCheckQuality,
  planComfyRun,
  planComfyShowcase,
  planEditCaptions,
  planFindDuplicates,
  planReplaceCaptions,
  planResize,
  planRestoreCaptions,
  planSetCaptions,
  planSplitVideo,
  planStripMetadata,
  planTrimVideo,
  planVerifyCaptions,
  planWatermark,
  undoKindNote,
  validateJobDraft,
  type JobDraftMap,
  type JobOutcomePlan,
} from "@/features/automation/lib/jobSheetRegistry";
import { SERVICE_POLL_MS } from "@/features/automation/lib/servicePoll";
import { UNKNOWN_THINKING_CHOICES, supportedThinking } from "@/features/automation/lib/thinking";
import type { AutomationSettings } from "@/features/automation/preferences/automationPreferences";
import type { EmbeddedGenerateWorkflow } from "@/features/automation/types";
import { folderKey, folderLeafName } from "@/features/folder/lib/folderPath";
import { type JobEstimator } from "@/features/jobs/lib/jobEstimate";
import { jobTypeLabelFor } from "@/features/jobs/lib/jobMeta";
import { formatDuration } from "@/features/jobs/lib/jobs";
import type { SettingsPageTarget } from "@/features/settings/lib/settingsSections";
import { instructionApplies, type InstructionKind } from "@/shared/api/folderInstructions";
import { formatApiError } from "@/shared/api/http";
import type { JobStartBody } from "@/shared/api/jobStartBodies";
import { useDebouncedValue } from "@/shared/hooks/useDebouncedValue";
import { useDiscardChanges } from "@/shared/hooks/useDiscardChanges";
import { useFolderInstructions } from "@/shared/hooks/useFolderInstructions";
import { iconFolder, iconInfo, iconX } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { formatCount } from "@/shared/lib/format";
import { SHORTCUTS, matchesShortcut } from "@/shared/lib/shortcuts";
import type { ComfyInputValue, ComfyLora, GalleryItem, JobType } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { DialogShell } from "@/shared/ui/DialogShell";
import { DiscardChangesDialog } from "@/shared/ui/DiscardChangesDialog";
import { Icon } from "@/shared/ui/Icon";
import { IconButton } from "@/shared/ui/IconButton";
import { SegmentedControl, type SegmentOption } from "@/shared/ui/SegmentedControl";

type ScopeChoice = "selected" | "view" | "folder";

let lastUsedJobType: JobType = "auto_caption";

const WATERMARK_IMAGE_INFO_KEY = ["watermark-image-info"] as const;

export interface JobSheetProps {
  folderPath: string;
  folderLabel: string;
  /** All job-eligible media in the open folder. */
  folderItems: readonly GalleryItem[];
  /** Filtered media currently shown in the gallery. */
  viewItems: readonly GalleryItem[];
  /** Selected media currently shown in the gallery. */
  selectedItems: readonly GalleryItem[];
  /** Explicit paths pinned by Retry failed; locks the scope until closed. */
  pinnedPaths?: readonly string[];
  /** Null opens in picker mode (`Run a job`); a job type opens focused with `All jobs`. */
  initialJob: JobType | null;
  /** Optional settings from a finished job (Run again / Retry failed). */
  initialSettings?: unknown;
  /** File-embedded workflow for `comfy_run` generation. */
  embedded?: EmbeddedGenerateWorkflow;
  settings: AutomationSettings;
  syspromptApplies: boolean;
  hasCaptionBackup: boolean;
  queuedAfter?: string;
  startingJobType: JobType | null;
  estimate?: JobEstimator;
  onStartJob: (
    jobType: JobType,
    body: JobStartBody,
    paths: string[] | undefined,
  ) => Promise<boolean>;
  onOpenSettingsPage?: (target: SettingsPageTarget) => void;
  onOpenInstructions?: (kind: InstructionKind) => void;
  onClose: () => void;
}

function loraFolder(name: string): string | undefined {
  const cut = Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\"));
  return cut > 0 ? name.slice(0, cut) : undefined;
}

function pluralFiles(n: number): string {
  return `${formatCount(n)} ${n === 1 ? "file" : "files"}`;
}

/** Unified sheet hosting all 19 jobs with switchable scope, live outcomes, and fixed footer. */
export function JobSheet({
  folderPath,
  folderLabel,
  folderItems,
  viewItems,
  selectedItems,
  pinnedPaths,
  initialJob,
  initialSettings,
  embedded,
  settings,
  syspromptApplies,
  hasCaptionBackup,
  queuedAfter,
  startingJobType,
  estimate,
  onStartJob,
  onOpenSettingsPage,
  onOpenInstructions,
  onClose,
}: JobSheetProps) {
  const titleId = useId();
  const queryClient = useQueryClient();

  const [picking, setPicking] = useState(initialJob === null);
  const [activeJob, setActiveJob] = useState<JobType>(initialJob ?? lastUsedJobType);
  const [filter, setFilter] = useState("");
  const [scope, setScope] = useState<ScopeChoice>(() => {
    if (selectedItems.length > 0) return "selected";
    if (viewItems.length > 0 && viewItems.length < folderItems.length) return "view";
    return "folder";
  });

  const [initialDrafts] = useState<JobDraftMap>(() => {
    const base = createInitialJobDrafts(
      settings,
      folderItems,
      initialJob ? { jobType: initialJob, initialSettings } : undefined,
    );
    if (embedded) {
      base.comfy_run = {
        ...base.comfy_run,
        mode: "generate",
        prompt_text: embedded.generation.prompt_text ?? "",
      };
    }
    return base;
  });
  const [drafts, setDrafts] = useState<JobDraftMap>(() => initialDrafts);

  const [pickedPng, setPickedPng] = useState<PickedWatermarkPng | null>(null);
  const [uploadingPng, setUploadingPng] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const pickedPngUrlRef = useRef<string | null>(null);
  useEffect(() => {
    return () => {
      if (pickedPngUrlRef.current) URL.revokeObjectURL(pickedPngUrlRef.current);
    };
  }, []);

  const patchDraft = useCallback(
    <K extends JobType>(jobType: K, patch: Partial<JobDraftMap[K]>) => {
      setSubmitError(null);
      setDrafts((current) => {
        // Switching ComfyUI presets loads that preset's remembered values cleanly.
        if (jobType === "comfy_run" && "preset" in patch) {
          const nextPreset = (patch as Partial<JobDraftMap["comfy_run"]>).preset;
          if (nextPreset && nextPreset !== current.comfy_run.preset) {
            const loaded = comfyDraftFromSaved(settings.comfy_run, nextPreset, folderItems);
            return {
              ...current,
              comfy_run: {
                ...current.comfy_run,
                ...loaded,
                ...(patch as Partial<JobDraftMap["comfy_run"]>),
                preset: nextPreset,
              },
            };
          }
        }
        return { ...current, [jobType]: { ...current[jobType], ...patch } };
      });
    },
    [folderItems, settings.comfy_run],
  );

  const meta = JOB_SHEET_META[activeJob];
  const needsVision = meta.needs === "vision";
  const needsComfy = meta.needs === "comfy";

  /* ---------- Scope resolution ---------- */

  const pinnedItems = useMemo(() => {
    if (!pinnedPaths) return null;
    const set = new Set(pinnedPaths);
    return folderItems.filter((item) => set.has(item.path));
  }, [folderItems, pinnedPaths]);

  const effectiveScope: ScopeChoice =
    scope === "selected" && selectedItems.length === 0
      ? viewItems.length > 0 && viewItems.length < folderItems.length
        ? "view"
        : "folder"
      : scope === "view" && viewItems.length === 0
        ? "folder"
        : scope;

  const activeItems = useMemo(() => {
    if (pinnedItems) return pinnedItems;
    if (effectiveScope === "selected") return selectedItems;
    if (effectiveScope === "view") return viewItems;
    return folderItems;
  }, [effectiveScope, folderItems, pinnedItems, selectedItems, viewItems]);

  const activePaths = useMemo<string[] | undefined>(() => {
    if (pinnedPaths) return [...pinnedPaths];
    if (effectiveScope === "folder") return undefined;
    return activeItems.map((item) => item.path);
  }, [activeItems, effectiveScope, pinnedPaths]);

  /* ---------- Service queries (only enabled for jobs that need them) ---------- */

  const visionQuery = useQuery({
    queryKey: VISION_MODEL_QUERY_KEY,
    queryFn: fetchVisionLlmInfo,
    enabled: needsVision,
    staleTime: (query) => (query.state.data?.reachable === false ? 0 : Infinity),
    retry: false,
    refetchInterval: needsVision ? SERVICE_POLL_MS : false,
    refetchOnWindowFocus: false,
  });

  const visionUnreachable = visionQuery.data?.reachable === false;
  const visionReady =
    !needsVision ||
    (!visionQuery.isPending && !(visionUnreachable && !visionQuery.isFetchedAfterMount));
  const visionInfo = visionReady && visionQuery.data ? visionQuery.data : null;
  const visionServiceState: ServiceState = !visionReady
    ? "checking"
    : !visionQuery.data
      ? "warning"
      : visionUnreachable
        ? "offline"
        : visionQuery.data.detail
          ? "warning"
          : "ready";
  const visionIssue =
    visionReady && !visionQuery.data
      ? "Could not reach the backend."
      : (visionQuery.data?.detail ?? null);

  const presetsQuery = useQuery({
    ...comfyPresetsQueryOptions(),
    enabled: needsComfy,
    refetchInterval: needsComfy ? SERVICE_POLL_MS : false,
  });

  const allComfyPresets = useMemo(() => presetsQuery.data?.presets ?? [], [presetsQuery.data]);
  const comfyServiceState: ServiceState = !presetsQuery.data
    ? presetsQuery.isError
      ? "warning"
      : "checking"
    : !presetsQuery.isFetchedAfterMount
      ? "checking"
      : presetsQuery.data.available
        ? "ready"
        : "offline";
  const comfyReady = comfyServiceState === "ready";

  const {
    data: lorasData,
    error: lorasError,
    isError: lorasIsError,
    isPending: lorasIsPending,
    refetch: refetchLoras,
  } = useQuery({
    ...comfyLorasQueryOptions(),
    enabled: activeJob === "comfy_showcase",
  });
  const showcaseLoras = useMemo<ShowcaseLoras>(() => {
    const list: readonly ComfyLora[] = lorasData?.loras ?? [];
    let note = lorasData?.error ?? null;
    if (lorasIsError) note = formatApiError(lorasError);
    else if (lorasData && !lorasData.available) {
      note = "ComfyUI is not answering, so its LoRAs cannot be listed.";
    }
    return {
      options: list.map((lora) => ({
        value: lora.name,
        label: lora.stem,
        detail: loraFolder(lora.name),
      })),
      loading: lorasIsPending,
      note,
      refresh: () => void refetchLoras(),
    };
  }, [lorasData, lorasError, lorasIsError, lorasIsPending, refetchLoras]);

  // Resolve effective ComfyUI preset without mutating drafts on load.
  const effectiveComfyRunPresetName =
    drafts.comfy_run.preset ||
    allComfyPresets.find((preset) =>
      drafts.comfy_run.mode === "generate" ? true : preset.generates !== true,
    )?.name ||
    allComfyPresets[0]?.name ||
    "";
  const selectedComfyRunPreset =
    allComfyPresets.find((preset) => preset.name === effectiveComfyRunPresetName) ?? null;
  const comfyPresetMissing =
    !embedded &&
    Boolean(drafts.comfy_run.preset) &&
    presetsQuery.data !== undefined &&
    selectedComfyRunPreset === null;
  const comfyRunGenerating = Boolean(
    embedded || selectedComfyRunPreset?.generates === true || drafts.comfy_run.mode === "generate",
  );

  const effectiveShowcasePresetName =
    drafts.comfy_showcase.preset ||
    allComfyPresets.find((preset) => preset.accepts_loras !== false)?.name ||
    "";

  const resolvedDrafts = useMemo<JobDraftMap>(
    () => ({
      ...drafts,
      comfy_run:
        drafts.comfy_run.preset === effectiveComfyRunPresetName
          ? drafts.comfy_run
          : { ...drafts.comfy_run, preset: effectiveComfyRunPresetName },
      comfy_showcase:
        drafts.comfy_showcase.preset === effectiveShowcasePresetName
          ? drafts.comfy_showcase
          : { ...drafts.comfy_showcase, preset: effectiveShowcasePresetName },
    }),
    [drafts, effectiveComfyRunPresetName, effectiveShowcasePresetName],
  );

  /* ---------- Instructions & Watermark PNG queries ---------- */

  const needsInstructions = activeJob === "auto_caption" || activeJob === "check_caption_rules";
  const instructionsState = useFolderInstructions(needsInstructions ? folderPath : "");
  const syspromptFile =
    instructionsState.state.status === "ready"
      ? instructionsState.state.instructions.sysprompt
      : null;
  const rulesFile =
    instructionsState.state.status === "ready"
      ? instructionsState.state.instructions.caption_rules
      : null;
  const syspromptReady = syspromptFile ? instructionApplies(syspromptFile) : syspromptApplies;
  const rulesReady = rulesFile ? instructionApplies(rulesFile) : false;

  const watermarkInfoQuery = useQuery({
    queryKey: WATERMARK_IMAGE_INFO_KEY,
    queryFn: ({ signal }) => fetchWatermarkImageInfo(signal),
    enabled: activeJob === "watermark",
    staleTime: 0,
  });
  const watermarkImageReady = Boolean(pickedPng || watermarkInfoQuery.data?.available);

  /* ---------- Backend preview queries (Auto-caption, Replace, Restore/Backup) ---------- */

  const autoCaptionPreviewQuery = useQuery({
    queryKey: [
      "job-sheet-auto-caption-preview",
      folderKey(folderPath),
      activePaths ?? "all",
      resolvedDrafts.auto_caption.caption_format,
    ],
    queryFn: ({ signal }) =>
      previewAutoCaption(
        folderPath,
        activePaths,
        resolvedDrafts.auto_caption.caption_format,
        signal,
      ),
    enabled: activeJob === "auto_caption" && activeItems.length > 0,
    placeholderData: keepPreviousData,
  });

  const replaceDraft = resolvedDrafts.replace_captions;
  const replaceHasQuery =
    replaceDraft.mode === "replace"
      ? Boolean(replaceDraft.search)
      : Boolean(replaceDraft.replacement.trim());
  const debouncedReplaceKey = useDebouncedValue(
    JSON.stringify({
      mode: replaceDraft.mode,
      search: replaceDraft.search,
      replacement: replaceDraft.replacement,
      use_regex: replaceDraft.use_regex,
      case_sensitive: replaceDraft.case_sensitive,
      paths: activePaths ?? null,
    }),
    250,
  );
  const replacePreviewQuery = useQuery({
    queryKey: ["job-sheet-replace-preview", folderKey(folderPath), debouncedReplaceKey],
    queryFn: ({ signal }) => {
      const parsed = JSON.parse(debouncedReplaceKey) as {
        mode: JobDraftMap["replace_captions"]["mode"];
        search: string;
        replacement: string;
        use_regex: boolean;
        case_sensitive: boolean;
        paths: string[] | null;
      };
      return previewCaptionReplacements(
        folderPath,
        {
          paths: parsed.paths ?? undefined,
          mode: parsed.mode,
          search: parsed.search,
          replacement: parsed.replacement,
          use_regex: parsed.use_regex,
          case_sensitive: parsed.case_sensitive,
        },
        signal,
      );
    },
    enabled: activeJob === "replace_captions" && activeItems.length > 0 && replaceHasQuery,
    placeholderData: keepPreviousData,
  });

  const restorePreviewPaths = activeJob === "restore_captions" ? activePaths : undefined;
  const restorePreviewQuery = useQuery({
    queryKey: ["job-sheet-restore-preview", folderKey(folderPath), restorePreviewPaths ?? "all"],
    queryFn: ({ signal }) => previewCaptionRestore(folderPath, restorePreviewPaths, signal),
    enabled:
      hasCaptionBackup && (activeJob === "restore_captions" || activeJob === "backup_captions"),
    retry: false,
  });

  /* ---------- Outcome plan + Live sample ---------- */

  const plan = useMemo<JobOutcomePlan>(() => {
    switch (activeJob) {
      case "auto_caption":
        return planAutoCaption(
          activeItems,
          autoCaptionPreviewQuery.data,
          resolvedDrafts.auto_caption.caption_format,
        );
      case "set_captions":
        return planSetCaptions(activeItems, resolvedDrafts.set_captions);
      case "replace_captions":
        return planReplaceCaptions(
          activeItems,
          replaceHasQuery ? replacePreviewQuery.data : undefined,
          replacePreviewQuery.isFetching,
        );
      case "edit_captions":
        return planEditCaptions(activeItems);
      case "check_caption_rules":
        return planCheckCaptionRules(activeItems);
      case "verify_captions":
        return planVerifyCaptions(activeItems);
      case "find_duplicates":
        return planFindDuplicates(activeItems);
      case "check_quality":
        return planCheckQuality(activeItems, resolvedDrafts.check_quality);
      case "auto_adjust":
        return planAutoAdjust(activeItems, resolvedDrafts.auto_adjust);
      case "resize":
        return planResize(activeItems, resolvedDrafts.resize);
      case "trim_video":
        return planTrimVideo(activeItems, resolvedDrafts.trim_video);
      case "split_video":
        return planSplitVideo(activeItems);
      case "watermark":
        return planWatermark(activeItems);
      case "batch_rename":
        return planBatchRename(activeItems);
      case "strip_metadata":
        return planStripMetadata(activeItems);
      case "backup_captions":
        return planBackupCaptions(activeItems);
      case "restore_captions":
        return planRestoreCaptions(
          activeItems,
          restorePreviewQuery.data,
          restorePreviewQuery.isFetching,
        );
      case "comfy_run":
        return planComfyRun(
          activeItems,
          resolvedDrafts.comfy_run,
          selectedComfyRunPreset,
          comfyRunGenerating,
        );
      case "comfy_showcase":
        return planComfyShowcase(resolvedDrafts.comfy_showcase);
    }
  }, [
    activeItems,
    activeJob,
    autoCaptionPreviewQuery.data,
    comfyRunGenerating,
    replaceHasQuery,
    replacePreviewQuery.data,
    replacePreviewQuery.isFetching,
    resolvedDrafts,
    restorePreviewQuery.data,
    restorePreviewQuery.isFetching,
    selectedComfyRunPreset,
  ]);

  /* ---------- Validation, time estimate & submit ---------- */

  const validationError = useMemo(
    () =>
      validateJobDraft(activeJob, resolvedDrafts, {
        folderName: folderLeafName(folderPath),
        syspromptReady,
        rulesReady,
        hasCaptionBackup,
        visionReady,
        visionUnreachable,
        comfyReady,
        comfyPreset: selectedComfyRunPreset,
        comfyEmbedded: Boolean(embedded),
        comfyGenerating: comfyRunGenerating,
        comfyPresetMissing,
        watermarkImageReady,
        replacePreviewError: replaceHasQuery ? (replacePreviewQuery.data?.error ?? null) : null,
      }),
    [
      activeJob,
      comfyPresetMissing,
      comfyReady,
      comfyRunGenerating,
      embedded,
      folderPath,
      hasCaptionBackup,
      replaceHasQuery,
      replacePreviewQuery.data?.error,
      resolvedDrafts,
      rulesReady,
      selectedComfyRunPreset,
      syspromptReady,
      visionReady,
      visionUnreachable,
      watermarkImageReady,
    ],
  );

  const busy = startingJobType === activeJob || uploadingPng;
  const allowRestoreOnError =
    activeJob === "restore_captions" &&
    hasCaptionBackup &&
    (restorePreviewQuery.isPending || restorePreviewQuery.isError);
  const canSubmit =
    !busy && validationError === null && (plan.actionCount > 0 || allowRestoreOnError);

  const estimatedSeconds = useMemo(() => {
    if (!estimate || plan.actionCount <= 0) return null;
    const preset =
      activeJob === "comfy_run"
        ? effectiveComfyRunPresetName
        : activeJob === "comfy_showcase"
          ? effectiveShowcasePresetName
          : undefined;
    return estimate(
      {
        jobType: activeJob,
        preset,
        generates:
          activeJob === "comfy_showcase" || (activeJob === "comfy_run" && comfyRunGenerating),
      },
      plan.actionCount,
    );
  }, [
    activeJob,
    comfyRunGenerating,
    effectiveComfyRunPresetName,
    effectiveShowcasePresetName,
    estimate,
    plan.actionCount,
  ]);

  const handlePickPng = useCallback((file: File) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      if (pickedPngUrlRef.current) URL.revokeObjectURL(pickedPngUrlRef.current);
      pickedPngUrlRef.current = url;
      setPickedPng({ file, url, width: img.naturalWidth, height: img.naturalHeight });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
    };
    img.src = url;
  }, []);

  const handleClearPickedPng = useCallback(() => {
    if (pickedPngUrlRef.current) {
      URL.revokeObjectURL(pickedPngUrlRef.current);
      pickedPngUrlRef.current = null;
    }
    setPickedPng(null);
  }, []);

  const handleSubmit = useCallback(async () => {
    if (!canSubmit) return;
    setSubmitError(null);
    const choices = visionInfo?.thinkingChoices ?? UNKNOWN_THINKING_CHOICES;

    let body: JobStartBody = {};
    let paths: string[] | undefined = activePaths;

    switch (activeJob) {
      case "auto_caption": {
        const v = resolvedDrafts.auto_caption;
        body = {
          ...v,
          thinking: supportedThinking(v.thinking, choices),
        };
        break;
      }
      case "set_captions": {
        const v = resolvedDrafts.set_captions;
        body = {
          caption: v.caption,
          overwrite: Boolean(v.overwrite),
          caption_format: v.caption_format,
        };
        break;
      }
      case "replace_captions": {
        const v = resolvedDrafts.replace_captions;
        body = {
          mode: v.mode,
          search: v.search,
          replacement: v.replacement,
          use_regex: v.use_regex,
          case_sensitive: v.case_sensitive,
          backup: v.backup ?? true,
        };
        break;
      }
      case "edit_captions": {
        const v = resolvedDrafts.edit_captions;
        body = {
          ...v,
          thinking: supportedThinking(v.thinking, choices),
          instruction: v.instruction.trim(),
          backup: v.backup ?? true,
        };
        break;
      }
      case "check_caption_rules":
      case "strip_metadata":
      case "backup_captions":
      case "restore_captions":
        body = {};
        break;
      case "verify_captions": {
        const v = resolvedDrafts.verify_captions;
        body = {
          ...v,
          thinking: supportedThinking(v.thinking, choices),
        };
        break;
      }
      case "find_duplicates":
        body = { threshold: resolvedDrafts.find_duplicates.threshold };
        break;
      case "check_quality":
        body = { ...resolvedDrafts.check_quality };
        break;
      case "auto_adjust": {
        const v = resolvedDrafts.auto_adjust;
        body = {
          replace_adjustments: !v.reset_adjustments && v.replace_adjustments,
          reset_adjustments: v.reset_adjustments,
        };
        break;
      }
      case "resize": {
        const v = resolvedDrafts.resize;
        body = v.reset_size
          ? {
              megapixels: settings.resize.megapixels,
              multiple: settings.resize.multiple,
              mode: settings.resize.mode,
              frame_rate: settings.resize.frame_rate ?? null,
              reset_size: true,
            }
          : { ...v, reset_size: false };
        break;
      }
      case "trim_video": {
        const v = resolvedDrafts.trim_video;
        body = v.reset_trim
          ? {
              max_seconds: settings.trim_video.max_seconds,
              keep: settings.trim_video.keep,
              reset_trim: true,
            }
          : { ...v, reset_trim: false };
        break;
      }
      case "split_video": {
        const v = resolvedDrafts.split_video;
        body = {
          ...v,
          longest_seconds:
            v.mode === "scenes" ? v.longest_seconds : settings.split_video.longest_seconds,
          interval_seconds:
            v.mode === "interval" ? v.interval_seconds : settings.split_video.interval_seconds,
        };
        break;
      }
      case "watermark": {
        const v = resolvedDrafts.watermark;
        if (v.image_enabled && pickedPng) {
          setUploadingPng(true);
          try {
            const uploaded = await uploadWatermarkImage(pickedPng.file);
            queryClient.setQueryData(WATERMARK_IMAGE_INFO_KEY, uploaded);
          } catch (err) {
            setSubmitError(formatApiError(err));
            setUploadingPng(false);
            return;
          }
          setUploadingPng(false);
        }
        body = { ...v, text: v.text.trim() };
        break;
      }
      case "batch_rename": {
        const v = resolvedDrafts.batch_rename;
        body = { stem: v.stem.trim(), start_number: v.start_number };
        break;
      }
      case "comfy_run": {
        const v = resolvedDrafts.comfy_run;
        const parsedInputs: Record<string, ComfyInputValue> = {};
        if (selectedComfyRunPreset) {
          for (const input of selectedComfyRunPreset.inputs) {
            const parsed = parseInput(input, v.inputs[input.name] ?? "");
            if (parsed !== null && parsed !== undefined) parsedInputs[input.name] = parsed;
          }
        }
        const parsedSeed =
          v.seed.trim() && /^\d+$/.test(v.seed.trim()) ? Number(v.seed.trim()) : null;
        if (comfyRunGenerating) paths = undefined;
        body = {
          preset: embedded ? "" : v.preset,
          ...(embedded && { source: { path: embedded.mediaPath, node_id: embedded.nodeId } }),
          seed: parsedSeed,
          prompt_text: v.prompt_text,
          inputs: parsedInputs,
          overwrite_candidates: v.overwrite_candidates,
          mode: comfyRunGenerating ? "generate" : "edit",
          start_path: comfyRunGenerating ? v.start_path : null,
          count: v.count,
          name_prefix: v.name_prefix.trim(),
          caption_from_prompt: v.caption_from_prompt,
        };
        break;
      }
      case "comfy_showcase": {
        const v = resolvedDrafts.comfy_showcase;
        paths = undefined;
        body = { ...v, name_prefix: v.name_prefix.trim() };
        break;
      }
    }

    lastUsedJobType = activeJob;
    const accepted = await onStartJob(activeJob, body, paths);
    if (accepted) onClose();
  }, [
    activeJob,
    activePaths,
    canSubmit,
    comfyRunGenerating,
    embedded,
    onClose,
    onStartJob,
    pickedPng,
    queryClient,
    resolvedDrafts,
    selectedComfyRunPreset,
    settings.resize,
    settings.split_video,
    settings.trim_video,
    visionInfo?.thinkingChoices,
  ]);

  /* ---------- Right-column sample ---------- */

  let sample: ReactNode = null;
  if (activeJob === "auto_caption" && plan.actionCount > 0) {
    sample = <AutoCaptionSample activeItems={plan.activeItems} />;
  } else if (activeJob === "replace_captions" && plan.actionCount > 0) {
    sample = <ReplaceCaptionsSample preview={replacePreviewQuery.data} />;
  } else if (activeJob === "edit_captions" && plan.actionCount > 0) {
    sample = (
      <EditCaptionsDryRunSample
        folderPath={folderPath}
        paths={activePaths}
        value={resolvedDrafts.edit_captions}
        visionReady={visionReady}
        visionUnreachable={visionUnreachable}
        disabled={busy}
      />
    );
  } else if (activeJob === "auto_adjust" && plan.actionCount > 0) {
    sample = (
      <AutoAdjustSample
        activeItems={plan.activeItems}
        reset={resolvedDrafts.auto_adjust.reset_adjustments}
      />
    );
  } else if (activeJob === "resize" && plan.actionCount > 0) {
    sample = <ResizeSample activeItems={plan.activeItems} value={resolvedDrafts.resize} />;
  } else if (activeJob === "trim_video" && plan.actionCount > 0) {
    sample = <TrimVideoSample activeItems={plan.activeItems} value={resolvedDrafts.trim_video} />;
  } else if (activeJob === "watermark" && plan.actionCount > 0) {
    sample = (
      <WatermarkSample
        activeItems={plan.activeItems}
        value={resolvedDrafts.watermark}
        storedImage={watermarkInfoQuery.data}
        pickedPng={pickedPng}
      />
    );
  } else if (activeJob === "batch_rename" && plan.actionCount > 0) {
    sample = (
      <BatchRenameSample activeItems={plan.activeItems} value={resolvedDrafts.batch_rename} />
    );
  } else if (activeJob === "restore_captions" && hasCaptionBackup) {
    sample = (
      <RestoreCaptionsSample
        folderPath={folderPath}
        preview={restorePreviewQuery.data}
        loading={restorePreviewQuery.isFetching}
        error={restorePreviewQuery.isError ? formatApiError(restorePreviewQuery.error) : null}
        canRestoreOne={!busy}
        onRetry={() => void restorePreviewQuery.refetch()}
        onRestoredOne={() => void restorePreviewQuery.refetch()}
      />
    );
  } else if (activeJob === "comfy_run") {
    sample = (
      <ComfyRunSample
        value={resolvedDrafts.comfy_run}
        selectedPreset={selectedComfyRunPreset}
        embedded={embedded}
        generating={comfyRunGenerating}
      />
    );
  } else if (activeJob === "comfy_showcase") {
    sample = <ComfyShowcaseSample value={resolvedDrafts.comfy_showcase} />;
  }

  /* ---------- Scope options & primary button copy ---------- */

  const generating =
    activeJob === "comfy_showcase" || (activeJob === "comfy_run" && comfyRunGenerating);
  const scopeOptions: SegmentOption<ScopeChoice>[] = [
    {
      value: "selected",
      label: "Selected",
      count: selectedItems.length,
      disabled: selectedItems.length === 0,
    },
    {
      value: "view",
      label: "In view",
      count: viewItems.length,
      disabled: viewItems.length === 0,
    },
    {
      value: "folder",
      label: "Whole folder",
      count: folderItems.length,
    },
  ];

  const primaryLabel = queuedAfter
    ? "Add to queue"
    : plan.makes > 0
      ? `Make ${pluralFiles(plan.makes)}`
      : allowRestoreOnError
        ? "Restore captions"
        : `Run on ${pluralFiles(plan.actionCount)}`;

  const dirty = useMemo(() => {
    if (activeJob === "watermark" && pickedPng !== null) return true;
    return JSON.stringify(drafts[activeJob]) !== JSON.stringify(initialDrafts[activeJob]);
  }, [activeJob, drafts, initialDrafts, pickedPng]);

  const discard = useDiscardChanges({
    unsavedChanges: dirty,
    busy,
    onNavigationDiscard: onClose,
    description: "The changes to these job settings are not saved.",
  });
  const requestClose = useCallback(() => {
    void discard.request(onClose);
  }, [discard, onClose]);

  const footerError = submitError ?? validationError;
  const serviceLabel = needsVision
    ? (visionInfo ? visionModelLabel(visionInfo) : "") || "Vision server"
    : "ComfyUI";

  return (
    <>
      <DialogShell
        block="dialog"
        panelClassName={classNames("job-sheet", picking && "job-sheet--picking")}
        labelledById={titleId}
        onClose={requestClose}
        busy={busy}
        suspended={discard.confirming}
        scrollLock="dialog-open"
        backdropLabel="Close job sheet"
        onKeyDown={(event) => {
          if (event.defaultPrevented || event.nativeEvent.isComposing) return;
          if (!matchesShortcut(event.nativeEvent, SHORTCUTS.runJob)) return;
          if (document.querySelector(".menu, .select__menu, .search-select__panel")) return;
          event.preventDefault();
          void handleSubmit();
        }}
      >
        <header className="job-sheet__header">
          <h2 id={titleId} className="job-sheet__title">
            {picking ? "Run a job" : jobTypeLabelFor(activeJob)}
          </h2>
          <div className="job-sheet__header-actions">
            {!picking && !embedded && (
              <Button size="sm" variant="text" onClick={() => setPicking(true)}>
                All jobs
              </Button>
            )}
            <IconButton
              icon={iconX}
              label="Close"
              tooltip={false}
              disabled={busy}
              onClick={requestClose}
            />
          </div>
        </header>

        <div className="job-sheet__body">
          {picking && (
            <JobList
              value={activeJob}
              filter={filter}
              onFilterChange={setFilter}
              onPick={(next) => {
                setActiveJob(next);
                setSubmitError(null);
              }}
            />
          )}

          <div className="job-sheet__main">
            <div className="job-sheet__head">
              <h3 className="job-sheet__job-name">{jobTypeLabelFor(activeJob)}</h3>
              <p className="job-sheet__desc">{meta.description}</p>
            </div>

            <div className="job-sheet__scope">
              {generating ? (
                <p className="job-sheet__into">
                  <Icon icon={iconFolder} className="job-sheet__into-icon" />
                  <span>
                    New files go into <b>{folderLabel}</b>
                  </span>
                </p>
              ) : pinnedItems ? (
                <p className="job-sheet__into">
                  <Icon icon={iconFolder} className="job-sheet__into-icon" />
                  <span>
                    Retrying <b>{pluralFiles(pinnedItems.length)}</b> in <b>{folderLabel}</b>
                  </span>
                </p>
              ) : (
                <SegmentedControl
                  label="Files"
                  value={effectiveScope}
                  options={scopeOptions}
                  stretch
                  disabled={busy}
                  onChange={setScope}
                />
              )}
            </div>

            <div className="job-sheet__form">
              {meta.needs && (
                <JobServiceLine
                  state={needsVision ? visionServiceState : comfyServiceState}
                  label={serviceLabel}
                  issue={needsVision ? visionIssue : null}
                  onOpenSettings={
                    onOpenSettingsPage
                      ? () => {
                          onClose();
                          onOpenSettingsPage(
                            needsVision
                              ? { section: "vision", page: "server" }
                              : { section: "integrations", page: "integrations" },
                          );
                        }
                      : undefined
                  }
                />
              )}

              <JobFormSwitch
                jobType={activeJob}
                drafts={resolvedDrafts}
                onPatchDraft={patchDraft}
                folderPath={folderPath}
                folderItems={folderItems}
                scopeItemCount={activeItems.length}
                visionInfo={visionInfo}
                visionReady={visionReady}
                syspromptReady={syspromptReady}
                syspromptPath={syspromptFile?.state.relative_path ?? null}
                rulesReady={rulesReady}
                rulesText={rulesFile?.text ?? null}
                rulesPath={rulesFile?.state.relative_path ?? null}
                hasCaptionBackup={hasCaptionBackup}
                backupPreview={restorePreviewQuery.data}
                replacePreviewError={
                  replaceHasQuery ? (replacePreviewQuery.data?.error ?? null) : null
                }
                watermarkStoredImage={watermarkInfoQuery.data}
                pickedPng={pickedPng}
                onPickPng={handlePickPng}
                onClearPickedPng={handleClearPickedPng}
                comfyPresets={allComfyPresets}
                selectedComfyPreset={selectedComfyRunPreset}
                comfyPresetMissing={comfyPresetMissing}
                embedded={embedded}
                showcaseLoras={showcaseLoras}
                disabled={busy}
                onOpenInstructions={
                  onOpenInstructions
                    ? (kind) => {
                        onClose();
                        onOpenInstructions(kind);
                      }
                    : undefined
                }
              />
            </div>
          </div>

          <JobOutcome items={activeItems} plan={plan} sample={sample} />
        </div>

        <footer className="job-sheet__footer">
          <div className="job-sheet__est" aria-live="polite">
            {footerError ? (
              <span className="job-sheet__warn">
                <Icon icon={iconInfo} className="job-sheet__warn-icon" />
                <span>{footerError}</span>
              </span>
            ) : plan.actionCount > 0 || allowRestoreOnError ? (
              <>
                <b className="job-sheet__est-main">
                  {queuedAfter
                    ? `Queues ${queuedAfter}`
                    : estimatedSeconds !== null
                      ? `About ${formatDuration(estimatedSeconds)}`
                      : plan.makes > 0
                        ? `Creates ${pluralFiles(plan.makes)}`
                        : `Ready for ${pluralFiles(plan.actionCount)}`}
                </b>
                <span className="job-sheet__est-sub">{undoKindNote(meta.undoKind)}</span>
              </>
            ) : (
              <span className="job-sheet__est-sub">Nothing to do for these files.</span>
            )}
          </div>

          <Button disabled={busy} onClick={requestClose}>
            Cancel
          </Button>
          <Button
            variant={meta.undoKind === "irreversible" ? "danger-solid" : "primary"}
            className="job-sheet__run-btn"
            shortcut={SHORTCUTS.runJob}
            busy={busy}
            busyLabel={uploadingPng ? "Uploading..." : "Starting..."}
            disabled={!canSubmit}
            onClick={() => void handleSubmit()}
          >
            {primaryLabel}
          </Button>
        </footer>
      </DialogShell>

      {discard.promptProps && <DiscardChangesDialog {...discard.promptProps} />}
    </>
  );
}
