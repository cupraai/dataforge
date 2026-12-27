import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { planOperation } from "@/entities/operation/api/operations";
import { fetchWatermarkImageInfo, uploadWatermarkImage } from "@/entities/operation/api/startJob";
import { useOperationCatalog } from "@/entities/operation/operationCatalog";
import { comfyLorasQueryOptions } from "@/entities/comfy/showcase";
import { visionModelLabel } from "@/entities/service/visionLlm";
import {
  AutoCaptionSample,
  BatchRenameSample,
  EditCaptionsDryRunSample,
  ReplaceCaptionsSample,
  RestoreCaptionsSample,
} from "@/features/operations/sheet/JobFormsGroupA";
import {
  AutoAdjustSample,
  ComfyRunSample,
  ComfyShowcaseSample,
  ResizeSample,
  WatermarkSample,
} from "@/features/operations/sheet/JobFormsGroupB";
import { JobList } from "@/features/operations/sheet/JobList";
import { JobOutcome } from "@/features/operations/sheet/JobOutcome";
import { JobServiceLine } from "@/features/operations/sheet/JobSheetPrimitives";
import {
  OperationFormHost,
  OperationSampleHost,
} from "@/features/operations/sheet/OperationFormHost";
import type { ServiceState } from "@/features/operations/ServiceStatus";
import type { ShowcaseLoras } from "@/entities/comfy/useShowcaseLoras";
import {
  comfyPresetsQueryOptions,
  visionModelQueryOptions,
} from "@/entities/service/automationQueries";
import {
  autoCaptionPreviewOptions,
  replacePreviewOptions,
  resizePreviewOptions,
  restorePreviewOptions,
} from "@/features/operations/jobPreviews";
import type {
  DraftContext,
  OperationDrafts,
  OperationFormContext,
  PickedWatermarkPng,
} from "@/features/operations/defineOperation";
import {
  JOB_SHEET_META,
  comfyDraftFromSaved,
  comfyPresetLoads,
  createInitialJobDrafts,
  planJob,
  undoKindNote,
  validateJobDraft,
  type LegacyOperationId,
} from "@/features/operations/jobSheetRegistry";
import {
  emptyOutcomePlan,
  operationPlanToOutcomePlan,
  type JobOutcomePlan,
} from "@/features/operations/operationPlan";
import {
  OPERATIONS,
  isOperationId,
  operationProblem,
  operationToSettings,
} from "@/features/operations/registry";
import { SERVICE_POLL_MS } from "@/entities/service/servicePoll";
import { UNKNOWN_THINKING_CHOICES } from "@/entities/service/thinking";
import type { AutomationSettings } from "@/entities/operation/automationPreferences";
import type { EmbeddedGenerateWorkflow } from "@/entities/operation/types";
import { folderLeafName } from "@/shared/lib/folderPath";
import { type JobEstimator } from "@/entities/operation/jobEstimate";
import { jobTypeLabelFor } from "@/entities/operation/jobMeta";
import { formatDuration } from "@/entities/operation/jobs";
import type { SettingsPageTarget } from "@/entities/preferences/settingsSections";
import { instructionApplies, type InstructionKind } from "@/entities/caption/folderInstructions";
import { jobEligibleItems } from "@/entities/asset/model/itemKind";
import { formatApiError } from "@/shared/api/http";
import { readStored, writeStored } from "@/shared/lib/storage";
import type { JobStartBody } from "@/entities/operation/api/jobStartBodies";
import { useDebouncedValue } from "@/shared/hooks/useDebouncedValue";
import { useDiscardChanges } from "@/shared/hooks/useDiscardChanges";
import { useFolderInstructions } from "@/entities/caption/useFolderInstructions";
import { iconFolder, iconInfo, iconX } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { formatCount } from "@/shared/lib/format";
import { SHORTCUTS, matchesShortcut } from "@/shared/lib/shortcuts";
import type {
  ComfyLora,
  GalleryItem,
  JobType,
  OperationSettings,
  ReplaceCaptionsPreviewRequest,
} from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { DialogShell } from "@/shared/ui/DialogShell";
import { DiscardChangesDialog } from "@/shared/ui/DiscardChangesDialog";
import { Icon } from "@/shared/ui/Icon";
import { IconButton } from "@/shared/ui/IconButton";
import { SegmentedControl, type SegmentOption } from "@/shared/ui/SegmentedControl";

type ScopeChoice = "selected" | "view" | "folder";

const LAST_JOB_KEY = "last-job";

function lastUsedJob(): JobType {
  const stored = readStored(LAST_JOB_KEY);
  return stored !== null && isOperationId(stored) ? stored : "auto_caption";
}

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
  const jobSearchRef = useRef<HTMLInputElement>(null);

  const [picking, setPicking] = useState(initialJob === null);
  const [activeJob, setActiveJob] = useState<JobType>(() => initialJob ?? lastUsedJob());
  const [filter, setFilter] = useState("");
  const [scope, setScope] = useState<ScopeChoice>(() => {
    if (selectedItems.length > 0) return "selected";
    if (viewItems.length > 0 && viewItems.length < folderItems.length) return "view";
    return "folder";
  });

  const [initialDrafts] = useState<OperationDrafts>(() => {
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
  const [drafts, setDrafts] = useState<OperationDrafts>(() => initialDrafts);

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
    <K extends JobType>(jobType: K, patch: Partial<OperationDrafts[K]>) => {
      setSubmitError(null);
      setDrafts((current) => {
        // Switching ComfyUI presets loads that preset's remembered values cleanly.
        if (jobType === "comfy_run" && "preset" in patch) {
          const nextPreset = (patch as Partial<OperationDrafts["comfy_run"]>).preset;
          if (nextPreset && nextPreset !== current.comfy_run.preset) {
            const loaded = comfyDraftFromSaved(settings.comfy_run, nextPreset, folderItems);
            return {
              ...current,
              comfy_run: {
                ...current.comfy_run,
                ...loaded,
                ...(patch as Partial<OperationDrafts["comfy_run"]>),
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

  const catalog = useOperationCatalog();
  const operation = OPERATIONS[activeJob];
  const catalogEntry = catalog.byId[activeJob];
  const activeLabel = catalogEntry?.label ?? jobTypeLabelFor(activeJob);
  const activeNeeds = catalogEntry
    ? (catalogEntry.needs ?? undefined)
    : JOB_SHEET_META[activeJob].needs;
  const activeUndoKind = catalogEntry?.undo_kind ?? JOB_SHEET_META[activeJob].undoKind;
  const activeUndoNote = catalogEntry?.undo_note ?? undoKindNote(activeUndoKind);
  const usesServerPlan = Boolean(operation.usesServerPlan);
  const needsVision = activeNeeds === "vision";
  const needsComfy = activeNeeds === "comfy";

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
    return jobEligibleItems(activeItems).map((item) => item.path);
  }, [activeItems, effectiveScope, pinnedPaths]);

  /* ---------- Service queries (only enabled for jobs that need them) ---------- */

  const visionQuery = useQuery({
    ...visionModelQueryOptions(),
    enabled: needsVision,
    refetchInterval: needsVision ? SERVICE_POLL_MS : false,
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
  const comfyRunGenerating = Boolean(
    embedded || selectedComfyRunPreset?.generates === true || drafts.comfy_run.mode === "generate",
  );

  const effectiveShowcasePresetName =
    drafts.comfy_showcase.preset ||
    allComfyPresets.find((preset) => preset.accepts_loras !== false)?.name ||
    "";
  const selectedShowcasePreset =
    allComfyPresets.find((preset) => preset.name === effectiveShowcasePresetName) ?? null;

  // A remembered preset whose file is gone; nothing else runs in its place.
  const comfyPresetMissing =
    presetsQuery.data !== undefined &&
    (activeJob === "comfy_showcase"
      ? Boolean(drafts.comfy_showcase.preset) && selectedShowcasePreset === null
      : !embedded && Boolean(drafts.comfy_run.preset) && selectedComfyRunPreset === null);

  const resolvedDrafts = useMemo<OperationDrafts>(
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
    ...autoCaptionPreviewOptions(
      folderPath,
      activePaths,
      resolvedDrafts.auto_caption.caption_format,
    ),
    enabled: activeJob === "auto_caption" && activeItems.length > 0,
    placeholderData: keepPreviousData,
  });

  const replaceDraft = resolvedDrafts.replace_captions;
  const replaceHasQuery =
    replaceDraft.mode === "replace"
      ? Boolean(replaceDraft.search)
      : Boolean(replaceDraft.replacement.trim());
  // Settled as text: the draft's fields are new objects on every render.
  const debouncedReplaceBody = useDebouncedValue(
    JSON.stringify({
      mode: replaceDraft.mode,
      search: replaceDraft.search,
      replacement: replaceDraft.replacement,
      use_regex: replaceDraft.use_regex,
      case_sensitive: replaceDraft.case_sensitive,
      paths: activePaths,
    } satisfies ReplaceCaptionsPreviewRequest),
    250,
  );
  const replacePreviewQuery = useQuery({
    ...replacePreviewOptions(
      folderPath,
      JSON.parse(debouncedReplaceBody) as ReplaceCaptionsPreviewRequest,
    ),
    enabled: activeJob === "replace_captions" && activeItems.length > 0 && replaceHasQuery,
    placeholderData: keepPreviousData,
  });

  const restorePreviewPaths = activeJob === "restore_captions" ? activePaths : undefined;
  const restorePreviewQuery = useQuery({
    ...restorePreviewOptions(folderPath, restorePreviewPaths),
    enabled:
      hasCaptionBackup && (activeJob === "restore_captions" || activeJob === "backup_captions"),
  });

  const resizePreviewQuery = useQuery({
    ...resizePreviewOptions(folderPath, activePaths),
    enabled: activeJob === "resize" && activeItems.some((item) => item.has_backup),
  });

  /* ---------- Draft context, server plan & outcome plan ---------- */

  const draftContext = useMemo<DraftContext>(
    () => ({
      saved: settings,
      thinkingChoices: visionInfo?.thinkingChoices ?? UNKNOWN_THINKING_CHOICES,
      folderItems,
      comfyPreset: selectedComfyRunPreset,
      comfyEmbedded: embedded,
      comfyGenerating: comfyRunGenerating,
      comfyPresetMissing,
      showcasePreset: selectedShowcasePreset,
      watermarkImageReady,
    }),
    [
      comfyPresetMissing,
      comfyRunGenerating,
      embedded,
      folderItems,
      selectedComfyRunPreset,
      selectedShowcasePreset,
      settings,
      visionInfo?.thinkingChoices,
      watermarkImageReady,
    ],
  );

  const localProblem = useMemo(
    () => (usesServerPlan ? operationProblem(activeJob, resolvedDrafts, draftContext) : null),
    [activeJob, draftContext, resolvedDrafts, usesServerPlan],
  );

  const serverPlanSettings = useMemo(
    () =>
      usesServerPlan && localProblem === null
        ? operationToSettings(activeJob, resolvedDrafts, draftContext)
        : null,
    [activeJob, draftContext, localProblem, resolvedDrafts, usesServerPlan],
  );

  // Scoped plan requests include audio so the server classifies skipped audio in its legend.
  const serverPlanPaths = useMemo<string[] | undefined>(() => {
    if (pinnedPaths) return [...pinnedPaths];
    if (effectiveScope === "folder") return undefined;
    return activeItems.map((item) => item.path);
  }, [activeItems, effectiveScope, pinnedPaths]);

  const serverPlanHasScope = serverPlanPaths === undefined || serverPlanPaths.length > 0;
  const serverPlanEnabled = Boolean(
    usesServerPlan && localProblem === null && serverPlanSettings !== null && serverPlanHasScope,
  );

  const serverPlanQuery = useQuery({
    queryKey: [
      "operations",
      "plan",
      activeJob,
      folderPath,
      serverPlanPaths ?? null,
      serverPlanSettings,
    ] as const,
    queryFn: ({ signal }) =>
      planOperation(
        activeJob,
        folderPath,
        serverPlanSettings as OperationSettings[typeof activeJob],
        serverPlanPaths,
        signal,
      ),
    enabled: serverPlanEnabled,
    staleTime: 0,
    placeholderData: (previousData, previousQuery) => {
      const prevKey = previousQuery?.queryKey;
      if (
        Array.isArray(prevKey) &&
        prevKey[0] === "operations" &&
        prevKey[1] === "plan" &&
        prevKey[2] === activeJob &&
        prevKey[3] === folderPath
      ) {
        return previousData;
      }
      return undefined;
    },
  });

  const plan = useMemo<JobOutcomePlan>(() => {
    if (usesServerPlan) {
      if (!serverPlanHasScope) return emptyOutcomePlan(false);
      if (serverPlanQuery.data) {
        return operationPlanToOutcomePlan(
          serverPlanQuery.data,
          activeItems,
          serverPlanQuery.isFetching,
        );
      }
      return emptyOutcomePlan(serverPlanEnabled && serverPlanQuery.isPending);
    }
    return planJob(activeJob as LegacyOperationId, activeItems, resolvedDrafts, {
      autoCaption: autoCaptionPreviewQuery.data,
      replace: replaceHasQuery ? replacePreviewQuery.data : undefined,
      restore: restorePreviewQuery.data,
      resize: resizePreviewQuery.data,
      loading: replacePreviewQuery.isFetching || restorePreviewQuery.isFetching,
      comfyPreset: selectedComfyRunPreset,
      comfyGenerates: comfyRunGenerating,
    });
  }, [
    activeItems,
    activeJob,
    autoCaptionPreviewQuery.data,
    comfyRunGenerating,
    replaceHasQuery,
    replacePreviewQuery.data,
    replacePreviewQuery.isFetching,
    resizePreviewQuery.data,
    resolvedDrafts,
    restorePreviewQuery.data,
    restorePreviewQuery.isFetching,
    selectedComfyRunPreset,
    serverPlanEnabled,
    serverPlanHasScope,
    serverPlanQuery.data,
    serverPlanQuery.isFetching,
    serverPlanQuery.isPending,
    usesServerPlan,
  ]);

  /* ---------- Validation, time estimate & submit ---------- */

  const serverPlanData = serverPlanQuery.data;
  const serverPlanProblem = serverPlanData?.problem ?? null;
  const serverPlanErrorMessage =
    serverPlanEnabled && serverPlanQuery.isError && !serverPlanQuery.isFetching
      ? formatApiError(serverPlanQuery.error)
      : null;

  const validationError = useMemo(() => {
    if (usesServerPlan) {
      if (localProblem !== null) return localProblem;
      if (serverPlanProblem) return serverPlanProblem;
      return serverPlanErrorMessage;
    }
    return validateJobDraft(activeJob as LegacyOperationId, resolvedDrafts, {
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
    });
  }, [
    activeJob,
    comfyPresetMissing,
    comfyReady,
    comfyRunGenerating,
    embedded,
    folderPath,
    hasCaptionBackup,
    localProblem,
    replaceHasQuery,
    replacePreviewQuery.data?.error,
    resolvedDrafts,
    rulesReady,
    selectedComfyRunPreset,
    serverPlanErrorMessage,
    serverPlanProblem,
    syspromptReady,
    usesServerPlan,
    visionReady,
    visionUnreachable,
    watermarkImageReady,
  ]);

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

    let paths: string[] | undefined = activePaths;

    if (activeJob === "watermark" && resolvedDrafts.watermark.image_enabled && pickedPng) {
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

    if (activeJob === "comfy_run") {
      if (comfyRunGenerating) {
        paths = undefined;
      } else {
        const eligible = jobEligibleItems(activeItems);
        const loadable = eligible.filter((item) => comfyPresetLoads(selectedComfyRunPreset, item));
        if (loadable.length < eligible.length) paths = loadable.map((item) => item.path);
      }
    } else if (activeJob === "comfy_showcase") {
      paths = undefined;
    }

    const body = operationToSettings(activeJob, resolvedDrafts, draftContext) as JobStartBody;

    writeStored(LAST_JOB_KEY, activeJob);
    const accepted = await onStartJob(activeJob, body, paths);
    if (accepted) onClose();
  }, [
    activeItems,
    activeJob,
    activePaths,
    canSubmit,
    comfyRunGenerating,
    draftContext,
    onClose,
    onStartJob,
    pickedPng,
    queryClient,
    resolvedDrafts,
    selectedComfyRunPreset,
  ]);

  /* ---------- Form context & right-column sample ---------- */

  const formContext = useMemo<OperationFormContext>(
    () => ({
      folderPath,
      folderItems,
      paths: activePaths,
      scopeItemCount: jobEligibleItems(activeItems).length,
      saved: settings,
      visionInfo,
      visionReady,
      visionUnreachable,
      syspromptReady,
      syspromptPath: syspromptFile?.state.relative_path ?? null,
      rulesReady,
      rulesText: rulesFile?.text ?? null,
      rulesPath: rulesFile?.state.relative_path ?? null,
      hasCaptionBackup,
      backupPreview: restorePreviewQuery.data,
      replacePreviewError: replaceHasQuery ? (replacePreviewQuery.data?.error ?? null) : null,
      watermarkStoredImage: watermarkInfoQuery.data,
      pickedPng,
      onPickPng: handlePickPng,
      onClearPickedPng: handleClearPickedPng,
      comfyPresets: allComfyPresets,
      selectedComfyPreset: selectedComfyRunPreset,
      comfyPresetMissing,
      embedded,
      showcaseLoras,
      onOpenInstructions: onOpenInstructions
        ? (kind) => {
            onClose();
            onOpenInstructions(kind);
          }
        : undefined,
    }),
    [
      activeItems,
      activePaths,
      allComfyPresets,
      comfyPresetMissing,
      embedded,
      folderItems,
      folderPath,
      handleClearPickedPng,
      handlePickPng,
      hasCaptionBackup,
      onClose,
      onOpenInstructions,
      pickedPng,
      replaceHasQuery,
      replacePreviewQuery.data?.error,
      restorePreviewQuery.data,
      rulesFile?.state.relative_path,
      rulesFile?.text,
      rulesReady,
      selectedComfyRunPreset,
      settings,
      showcaseLoras,
      syspromptFile?.state.relative_path,
      syspromptReady,
      visionInfo,
      visionReady,
      visionUnreachable,
      watermarkInfoQuery.data,
    ],
  );

  let sample: ReactNode = null;
  if (operation.Sample) {
    sample = (
      <OperationSampleHost
        id={activeJob}
        drafts={resolvedDrafts}
        activeItems={plan.activeItems}
        context={formContext}
        plan={plan}
        disabled={busy}
      />
    );
  } else if (activeJob === "auto_caption" && plan.actionCount > 0) {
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
    sample = (
      <ResizeSample
        activeItems={plan.activeItems}
        value={resolvedDrafts.resize}
        sources={resizePreviewQuery.data?.sources}
      />
    );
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

  const generating = Boolean(plan.generates);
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
    : plan.generates
      ? `Make ${pluralFiles(plan.makes)}`
      : allowRestoreOnError
        ? "Restore captions"
        : (plan.verb ?? `Run on ${pluralFiles(plan.actionCount)}`);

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
        initialFocusRef={picking ? jobSearchRef : undefined}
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
            {picking ? "Run a job" : activeLabel}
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
              variant="ghost"
              tooltip={false}
              disabled={busy}
              onClick={requestClose}
            />
          </div>
        </header>

        <div className="job-sheet__body">
          {picking && (
            <JobList
              searchRef={jobSearchRef}
              value={activeJob}
              filter={filter}
              onFilterChange={setFilter}
              catalogById={catalog.byId}
              onPick={(next) => {
                setActiveJob(next);
                setSubmitError(null);
              }}
            />
          )}

          <div className="job-sheet__main">
            <div className="job-sheet__head">
              <h3 className="job-sheet__job-name">{activeLabel}</h3>
              <p className="job-sheet__desc">{operation.description}</p>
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
              {activeNeeds && (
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

              <OperationFormHost
                id={activeJob}
                drafts={resolvedDrafts}
                onPatchDraft={patchDraft}
                disabled={busy}
                context={formContext}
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
                <span className="job-sheet__est-sub">{activeUndoNote}</span>
              </>
            ) : usesServerPlan && serverPlanEnabled && serverPlanQuery.isPending ? (
              <span className="job-sheet__est-sub">Checking files...</span>
            ) : (
              <span className="job-sheet__est-sub">Nothing to do for these files.</span>
            )}
          </div>

          <Button disabled={busy} onClick={requestClose}>
            Cancel
          </Button>
          <Button
            variant={activeUndoKind === "irreversible" ? "danger-solid" : "primary"}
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
