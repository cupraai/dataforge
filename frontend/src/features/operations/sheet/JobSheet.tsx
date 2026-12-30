import { Suspense, lazy, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { captionBackupSummaryQueryOptions } from "@/entities/caption/captionBackupQueries";
import { planOperation, type OperationStartSettings } from "@/entities/operation/api/operations";
import {
  fetchWatermarkImageInfo,
  uploadWatermarkImage,
} from "@/entities/operation/api/watermarkImage";
import { useOperationCatalog } from "@/entities/operation/operationCatalog";
import { comfyLorasQueryOptions } from "@/entities/comfy/showcase";
import { fetchComfyPresets } from "@/entities/service/comfyPresets";
import {
  VISION_MODEL_QUERY_KEY,
  fetchVisionLlmInfo,
  formatModelName,
} from "@/entities/service/visionLlm";
import { comfyPresetLoads } from "@/features/operations/forms/comfyRunHelpers";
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
import type {
  DraftContext,
  OperationDrafts,
  OperationFormContext,
  PickedWatermarkPng,
} from "@/features/operations/defineOperation";
import {
  emptyOutcomePlan,
  operationPlanToOutcomePlan,
  type JobOutcomePlan,
} from "@/features/operations/operationPlan";
import {
  OPERATIONS,
  blocksServerPlan,
  createInitialJobDrafts,
  isOperationId,
  operationNeeds,
  operationProblem,
  operationToSettings,
  operationUndoKind,
  undoKindNote,
} from "@/features/operations/registry";
import { SERVICE_POLL_MS } from "@/entities/service/servicePoll";
import { UNKNOWN_THINKING_CHOICES } from "@/entities/service/thinking";
import type { AutomationSettings } from "@/entities/operation/automationPreferences";
import type { EmbeddedGenerateWorkflow } from "@/entities/operation/types";
import { type JobEstimator } from "@/entities/operation/jobEstimate";
import { jobTypeLabelFor } from "@/entities/operation/jobMeta";
import { formatDuration } from "@/entities/operation/jobs";
import type { SettingsPageTarget } from "@/entities/preferences/settingsPage";
import { instructionApplies, type InstructionKind } from "@/entities/caption/folderInstructions";
import { jobEligibleItems } from "@/entities/asset/model/itemKind";
import { formatApiError } from "@/shared/api/http";
import { useOptionalStreamConnected } from "@/shared/events/serverEvents";
import { readStored, writeStored } from "@/shared/lib/storage";
import { useChanged } from "@/shared/hooks/useChanged";
import { useDebouncedValue } from "@/shared/hooks/useDebouncedValue";
import { useDiscardChanges } from "@/shared/hooks/useDiscardChanges";
import { useLatestRef } from "@/shared/hooks/useLatestRef";
import { useFolderInstructions } from "@/entities/caption/useFolderInstructions";
import { iconFolder, iconInfo, iconX } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { formatCount } from "@/shared/lib/format";
import { SHORTCUTS, matchesShortcut } from "@/shared/lib/shortcuts";
import type { ComfyLora, GalleryItem, OperationId, OperationSettings } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { DialogShell } from "@/shared/ui/DialogShell";
import { DiscardChangesDialog } from "@/shared/ui/DiscardChangesDialog";
import { Icon } from "@/shared/ui/Icon";
import { IconButton } from "@/shared/ui/IconButton";
import { SegmentedControl, type SegmentOption } from "@/shared/ui/SegmentedControl";

type ScopeChoice = "selected" | "view" | "folder";

const LAST_JOB_KEY = "last-job";

function lastUsedJob(): OperationId {
  const stored = readStored(LAST_JOB_KEY);
  return stored !== null && isOperationId(stored) ? stored : "auto_caption";
}

const WATERMARK_IMAGE_INFO_KEY = ["watermark-image-info"] as const;
const WATERMARK_PNG_REQUIRED = "Choose a PNG for the watermark.";

const LazyRestoreCaptionsDialog = lazy(() =>
  import("@/features/operations/restore/RestoreCaptionsDialog").then((module) => ({
    default: module.RestoreCaptionsDialog,
  })),
);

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
  initialJob: OperationId | null;
  /** Optional settings from a finished job (Run again / Retry failed). */
  initialSettings?: unknown;
  /** File-embedded workflow for `comfy_run` generation. */
  embedded?: EmbeddedGenerateWorkflow;
  settings: AutomationSettings;
  syspromptApplies: boolean;
  hasCaptionBackup: boolean;
  queuedAfter?: string;
  startingJobType: OperationId | null;
  estimate?: JobEstimator;
  onStartJob: (
    jobType: OperationId,
    body: OperationStartSettings,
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
  const [activeJob, setActiveJob] = useState<OperationId>(() => initialJob ?? lastUsedJob());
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
        // The remembered ones belong to a preset's loaders, which may share a name with these.
        references: {},
      };
    }
    return base;
  });
  const [drafts, setDrafts] = useState<OperationDrafts>(() => initialDrafts);

  const [pickedPng, setPickedPng] = useState<PickedWatermarkPng | null>(null);
  const [uploadingPng, setUploadingPng] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [comparingBackup, setComparingBackup] = useState(false);

  if (useChanged(`${folderPath}:${activeJob}`) && comparingBackup) {
    setComparingBackup(false);
  }

  const pickedPngUrlRef = useRef<string | null>(null);
  useEffect(() => {
    return () => {
      if (pickedPngUrlRef.current) URL.revokeObjectURL(pickedPngUrlRef.current);
    };
  }, []);

  const patchDraft = useCallback(
    <K extends OperationId>(jobType: K, patch: Partial<OperationDrafts[K]>) => {
      setSubmitError(null);
      setDrafts((current) => ({ ...current, [jobType]: { ...current[jobType], ...patch } }));
    },
    [],
  );

  const catalog = useOperationCatalog();
  const operation = OPERATIONS[activeJob];
  const catalogEntry = catalog.byId[activeJob];
  const activeLabel = catalogEntry?.label ?? jobTypeLabelFor(activeJob);
  const activeNeeds = catalogEntry ? (catalogEntry.needs ?? undefined) : operationNeeds(activeJob);
  const activeUndoKind = catalogEntry?.undo_kind ?? operationUndoKind(activeJob);
  const activeUndoNote = catalogEntry?.undo_note ?? undoKindNote(activeUndoKind);
  const needsVision = activeNeeds === "vision";
  const needsComfy = activeNeeds === "comfy";

  /* ---------- Scope resolution ---------- */

  const pinnedItems = useMemo(() => {
    if (!pinnedPaths) return null;
    const set = new Set(pinnedPaths);
    return folderItems.filter((item) => set.has(item.file.path));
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
    return jobEligibleItems(activeItems).map((item) => item.file.path);
  }, [activeItems, effectiveScope, pinnedPaths]);

  /* ---------- Service queries (only enabled for jobs that need them) ---------- */

  const streamConnected = useOptionalStreamConnected();

  const visionQuery = useQuery({
    ...visionModelQueryOptions(),
    enabled: needsVision,
    refetchInterval: needsVision && !streamConnected ? SERVICE_POLL_MS : false,
  });

  const visionUnreachable = visionQuery.data?.reachable === false;
  const visionReady = !needsVision || !visionQuery.isPending;
  const visionInfo = visionReady && visionQuery.data ? visionQuery.data : null;
  const visionServiceState: ServiceState = !visionReady
    ? "checking"
    : !visionQuery.data
      ? "warning"
      : visionUnreachable
        ? "offline"
        : visionQuery.data.detail || !visionQuery.data.loaded
          ? "warning"
          : "ready";
  const visionIssue =
    visionReady && !visionQuery.data
      ? "Could not reach the backend."
      : visionQuery.data?.detail
        ? visionQuery.data.detail
        : visionQuery.data && visionQuery.data.reachable && !visionQuery.data.loaded
          ? visionQuery.data.servedModel
            ? `No model loaded (${formatModelName(visionQuery.data.servedModel)} loads on request)`
            : "No model is loaded on the server"
          : null;

  const presetsQuery = useQuery({
    ...comfyPresetsQueryOptions(),
    enabled: needsComfy,
    refetchInterval: needsComfy && !streamConnected ? SERVICE_POLL_MS : false,
  });

  const allComfyPresets = useMemo(() => presetsQuery.data?.presets ?? [], [presetsQuery.data]);
  const comfyServiceState: ServiceState = !presetsQuery.data
    ? presetsQuery.isError
      ? "warning"
      : "checking"
    : presetsQuery.data.available
      ? "ready"
      : "offline";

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

  /* ---------- Instructions, Watermark PNG & Backup metadata queries ---------- */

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
  const watermarkImageReady =
    pickedPng !== null
      ? true
      : watermarkInfoQuery.data !== undefined
        ? watermarkInfoQuery.data.available
        : undefined;

  const backupSummaryQuery = useQuery({
    ...captionBackupSummaryQueryOptions(folderPath),
    enabled:
      hasCaptionBackup &&
      Boolean(folderPath) &&
      (activeJob === "restore_captions" || activeJob === "backup_captions"),
    retry: false,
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
    () => operationProblem(activeJob, resolvedDrafts, draftContext),
    [activeJob, draftContext, resolvedDrafts],
  );

  const planBlocked = blocksServerPlan(activeJob, resolvedDrafts);
  const replaceSettingsJson = useMemo(
    () =>
      JSON.stringify(
        OPERATIONS.replace_captions.toSettings(resolvedDrafts.replace_captions, draftContext),
      ),
    [draftContext, resolvedDrafts.replace_captions],
  );
  const debouncedReplaceSettingsJson = useDebouncedValue(replaceSettingsJson, 250);
  const replacePlanSettled = replaceSettingsJson === debouncedReplaceSettingsJson;

  const serverPlanSettings = useMemo(() => {
    if (planBlocked) return null;
    if (activeJob === "replace_captions") {
      return JSON.parse(debouncedReplaceSettingsJson) as OperationSettings["replace_captions"];
    }
    return operationToSettings(activeJob, resolvedDrafts, draftContext);
  }, [activeJob, debouncedReplaceSettingsJson, draftContext, planBlocked, resolvedDrafts]);

  const generatingOp =
    activeJob === "comfy_showcase" || (activeJob === "comfy_run" && comfyRunGenerating);

  // Scoped plan requests include audio so the server classifies skipped audio in its legend.
  const serverPlanPaths = useMemo<string[] | undefined>(() => {
    if (generatingOp) return undefined;
    if (pinnedPaths) return [...pinnedPaths];
    if (effectiveScope === "folder") return undefined;
    return activeItems.map((item) => item.file.path);
  }, [activeItems, effectiveScope, generatingOp, pinnedPaths]);

  const serverPlanHasScope =
    generatingOp || serverPlanPaths === undefined || serverPlanPaths.length > 0;
  const serverPlanEnabled = Boolean(
    !planBlocked && serverPlanSettings !== null && serverPlanHasScope,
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

  // Refresh `/plan` whenever a needed service settles from "checking" or changes reachability.
  const activeServiceState: ServiceState | null = needsVision
    ? visionServiceState
    : needsComfy
      ? comfyServiceState
      : null;
  const prevServiceStateRef = useRef<ServiceState | null>(activeServiceState);
  useEffect(() => {
    const previous = prevServiceStateRef.current;
    prevServiceStateRef.current = activeServiceState;
    if (
      activeServiceState !== null &&
      previous !== activeServiceState &&
      activeServiceState !== "checking"
    ) {
      void queryClient.invalidateQueries({
        queryKey: ["operations", "plan", activeJob, folderPath],
      });
    }
  }, [activeJob, activeServiceState, folderPath, queryClient]);

  const [retryingService, setRetryingService] = useState<"vision" | "comfy" | null>(null);
  const retryTokenRef = useRef(0);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const retryService = useCallback(
    async (service: "vision" | "comfy") => {
      const token = retryTokenRef.current + 1;
      retryTokenRef.current = token;
      setRetryingService(service);
      try {
        if (service === "vision") {
          const fresh = await fetchVisionLlmInfo({ refresh: true });
          if (!mountedRef.current || retryTokenRef.current !== token) return;
          queryClient.setQueryData(VISION_MODEL_QUERY_KEY, fresh);
        } else {
          const fresh = await fetchComfyPresets(undefined, { refresh: true });
          if (!mountedRef.current || retryTokenRef.current !== token) return;
          queryClient.setQueryData(comfyPresetsQueryOptions().queryKey, fresh);
        }
        void queryClient.invalidateQueries({
          queryKey: ["operations", "plan", activeJob, folderPath],
        });
      } catch {
        // Leave existing status in place when the backend itself is unreachable.
      } finally {
        if (mountedRef.current && retryTokenRef.current === token) {
          setRetryingService(null);
        }
      }
    },
    [activeJob, folderPath, queryClient],
  );
  const retryServiceRef = useLatestRef(retryService);

  // Recheck once on open/switch when cached offline, without duplicating cold fetches.
  const autoRetriedRef = useRef(new Set<string>());
  useEffect(() => {
    if (!activeNeeds || autoRetriedRef.current.has(activeNeeds)) return;
    if (activeServiceState === "checking") {
      autoRetriedRef.current.add(activeNeeds);
      return;
    }
    autoRetriedRef.current.add(activeNeeds);
    if (activeServiceState === "offline") {
      void retryServiceRef.current(activeNeeds);
    }
  }, [activeNeeds, activeServiceState, retryServiceRef]);

  const plan = useMemo<JobOutcomePlan>(() => {
    if (!serverPlanHasScope) return emptyOutcomePlan(false);
    if (serverPlanQuery.data) {
      return operationPlanToOutcomePlan(
        serverPlanQuery.data,
        activeItems,
        serverPlanQuery.isFetching,
      );
    }
    return emptyOutcomePlan(serverPlanEnabled && serverPlanQuery.isPending);
  }, [
    activeItems,
    serverPlanEnabled,
    serverPlanHasScope,
    serverPlanQuery.data,
    serverPlanQuery.isFetching,
    serverPlanQuery.isPending,
  ]);

  /* ---------- Validation, time estimate & submit ---------- */

  const serverPlanData = serverPlanQuery.data;
  const replacePlanPending =
    activeJob === "replace_captions" && (!replacePlanSettled || serverPlanQuery.isPlaceholderData);
  const rawServerPlanProblem = replacePlanPending ? null : (serverPlanData?.problem ?? null);
  // A freshly picked local PNG is uploaded right before `/start`, so suppress the missing-PNG note.
  const serverPlanProblem =
    activeJob === "watermark" &&
    pickedPng !== null &&
    rawServerPlanProblem === WATERMARK_PNG_REQUIRED
      ? null
      : rawServerPlanProblem;
  const serverPlanErrorMessage =
    serverPlanEnabled && serverPlanQuery.isError && !serverPlanQuery.isFetching
      ? formatApiError(serverPlanQuery.error)
      : null;

  const validationError = useMemo(() => {
    if (localProblem !== null) return localProblem;
    if (serverPlanProblem) return serverPlanProblem;
    return serverPlanErrorMessage;
  }, [localProblem, serverPlanErrorMessage, serverPlanProblem]);

  const busy = startingJobType === activeJob || uploadingPng;
  const canSubmit =
    !busy && !replacePlanPending && validationError === null && plan.actionCount > 0;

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
        generates: generatingOp,
      },
      plan.actionCount,
    );
  }, [
    activeJob,
    effectiveComfyRunPresetName,
    effectiveShowcasePresetName,
    estimate,
    generatingOp,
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
        if (loadable.length < eligible.length) paths = loadable.map((item) => item.file.path);
      }
    } else if (activeJob === "comfy_showcase") {
      paths = undefined;
    }

    const body = operationToSettings(activeJob, resolvedDrafts, draftContext);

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
  const submitRef = useLatestRef(handleSubmit);

  const handleStartRestoreFromCompare = useCallback(
    async (chosenPaths: string[] | undefined): Promise<boolean> => {
      setSubmitError(null);
      writeStored(LAST_JOB_KEY, "restore_captions");
      const accepted = await onStartJob("restore_captions", {}, chosenPaths);
      if (accepted) {
        setComparingBackup(false);
        onClose();
      }
      return accepted;
    },
    [onClose, onStartJob],
  );

  const handleCloseCompareBackup = useCallback(() => {
    setComparingBackup(false);
    void queryClient.invalidateQueries({
      queryKey: ["operations", "plan", "restore_captions", folderPath],
    });
    void queryClient.invalidateQueries({
      queryKey: ["caption-backup-compare", folderPath],
    });
    void queryClient.invalidateQueries({
      queryKey: ["caption-backup-diff"],
    });
  }, [folderPath, queryClient]);

  const restoreDiffCount =
    activeJob === "restore_captions"
      ? !serverPlanHasScope
        ? 0
        : serverPlanQuery.isPending
          ? undefined
          : plan.actionCount
      : undefined;

  const openCompareBackup = useCallback(() => {
    setComparingBackup(true);
  }, []);

  /* ---------- Form context & right-column sample ---------- */

  const formContext = useMemo<OperationFormContext>(
    () => ({
      folderPath,
      folderItems,
      scopedItems: activeItems,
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
      backupSummary: backupSummaryQuery.data,
      restoreDiffCount,
      onCompareCaptionBackup: hasCaptionBackup ? openCompareBackup : undefined,
      replacePreviewError:
        activeJob === "replace_captions" && localProblem === null ? serverPlanProblem : null,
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
      activeJob,
      activePaths,
      allComfyPresets,
      backupSummaryQuery.data,
      comfyPresetMissing,
      embedded,
      folderItems,
      folderPath,
      handleClearPickedPng,
      handlePickPng,
      hasCaptionBackup,
      localProblem,
      onClose,
      onOpenInstructions,
      openCompareBackup,
      pickedPng,
      restoreDiffCount,
      rulesFile?.state.relative_path,
      rulesFile?.text,
      rulesReady,
      selectedComfyRunPreset,
      serverPlanProblem,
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

  const sample = operation.Sample ? (
    <OperationSampleHost
      id={activeJob}
      drafts={resolvedDrafts}
      activeItems={plan.activeItems}
      context={formContext}
      plan={plan}
      disabled={busy}
    />
  ) : null;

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
  const serviceWarning = activeServiceState === "warning";
  const serviceLabel = needsVision
    ? visionInfo?.reachable && visionInfo.loaded && visionInfo.servedModel
      ? formatModelName(visionInfo.servedModel)
      : "Vision server"
    : "ComfyUI";

  return (
    <>
      <DialogShell
        block="dialog"
        panelClassName={classNames("job-sheet", picking && "job-sheet--picking")}
        labelledById={titleId}
        onClose={requestClose}
        busy={busy}
        suspended={discard.confirming || comparingBackup}
        scrollLock="dialog-open"
        backdropLabel="Close job sheet"
        initialFocusRef={picking ? jobSearchRef : undefined}
        onKeyDown={(event) => {
          if (event.defaultPrevented || event.nativeEvent.isComposing) return;
          if (!matchesShortcut(event.nativeEvent, SHORTCUTS.runJob)) return;
          if (document.querySelector(".menu, .select__menu, .search-select__panel")) return;
          event.preventDefault();
          // The same key press may just have applied a number that was being typed.
          void submitRef.current();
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
                  retrying={retryingService === activeNeeds}
                  onRetry={() => void retryService(activeNeeds)}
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
            ) : plan.actionCount > 0 ? (
              <>
                <b
                  className={classNames(
                    "job-sheet__est-main",
                    serviceWarning && "job-sheet__est-main--warn",
                  )}
                >
                  {queuedAfter
                    ? serviceWarning
                      ? `Queues ${queuedAfter} · check server status above`
                      : `Queues ${queuedAfter}`
                    : serviceWarning
                      ? `${pluralFiles(plan.makes > 0 ? plan.makes : plan.actionCount)} · check server status above`
                      : estimatedSeconds !== null
                        ? `About ${formatDuration(estimatedSeconds)}`
                        : plan.makes > 0
                          ? `Creates ${pluralFiles(plan.makes)}`
                          : `Ready for ${pluralFiles(plan.actionCount)}`}
                </b>
                <span className="job-sheet__est-sub">{activeUndoNote}</span>
              </>
            ) : serverPlanEnabled && serverPlanQuery.isPending ? (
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

      {comparingBackup && activeJob === "restore_captions" && hasCaptionBackup && (
        <Suspense fallback={null}>
          <LazyRestoreCaptionsDialog
            folderPath={folderPath}
            folderLabel={folderLabel}
            scopeLabel={
              pinnedItems
                ? `${pluralFiles(pinnedItems.length)} (retrying)`
                : effectiveScope === "selected"
                  ? `Selected (${formatCount(activeItems.length)})`
                  : effectiveScope === "view"
                    ? `In view (${formatCount(activeItems.length)})`
                    : "Whole folder"
            }
            paths={activePaths}
            queuedAfter={queuedAfter}
            busy={busy}
            onStartRestore={handleStartRestoreFromCompare}
            onClose={handleCloseCompareBackup}
          />
        </Suspense>
      )}

      {discard.promptProps && <DiscardChangesDialog {...discard.promptProps} />}
    </>
  );
}
