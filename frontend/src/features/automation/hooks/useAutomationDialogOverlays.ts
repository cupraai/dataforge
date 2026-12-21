import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { ComfyRunSettings } from "@/features/automation/components/ComfyRunDialog";
import type { ReplaceCaptionsSettings } from "@/features/automation/components/ReplaceCaptionsDialog";
import {
  loadAutomationSettings,
  type AutomationSettings,
  type JobSettingsByType,
} from "@/features/automation/preferences/automationPreferences";
import type { AutomationDialogsState, EmbeddedGenerateWorkflow } from "@/features/automation/types";
import { GENERATING_JOBS, MAY_GENERATE_JOBS } from "@/features/jobs/lib/generatingJobs";
import { formatApiError } from "@/shared/api/http";
import { useNotify } from "@/shared/notifications/notifications";
import type { JobStartBodies, JobStartBody } from "@/shared/api/jobStartBodies";
import type { DialogScopeInfo } from "@/shared/ui/DialogScope";
import { estimateLabel, type JobEstimator } from "@/features/jobs/lib/jobEstimate";
import type { InstructionKind } from "@/shared/api/folderInstructions";
import {
  snapshotBulkScope,
  type BulkScopeKind,
  type BulkScopeSnapshot,
} from "@/features/automation/lib/bulkScope";
import type {
  AutoAdjustRunSettings,
  CaptionFormat,
  ComfyShowcaseJobSettings,
  DuplicateThreshold,
  GalleryItem,
  EditCaptionsRunSettings,
  JobType,
  ResizeRunSettings,
  TrimVideoRunSettings,
} from "@/shared/types";
import { useLatestRef } from "@/shared/hooks/useLatestRef";
import { useChanged } from "@/shared/hooks/useChanged";

type UseAutomationDialogOverlaysOptions = {
  folderPath: string | undefined;
  folderLabel: string;
  /** What a job started now waits for; see `DialogScopeInfo.queuedAfter`. */
  queuedAfter?: string;
  startingJobType: JobType | null;
  /** Files a job will touch, before job-specific eligibility checks. */
  itemCount: number;
  /** Every file in the folder, for jobs the selection cannot narrow. */
  folderItemCount: number;
  /** The folder's media, for dialogs that pick files themselves. */
  folderItems?: readonly GalleryItem[];
  scopeKind?: BulkScopeKind;
  /** Paces the scope row's estimate from past runs; absent while editing workflow steps. */
  estimate?: JobEstimator;
  /** Opens Folder instructions over a dialog whose job needs them; absent for workflow steps. */
  onEditInstructions?: (kind: InstructionKind) => void;
  /** Folder instructions are open above, so the job dialog waits inert. */
  instructionsOpen?: boolean;
  startJob: (
    jobType: JobType,
    folder: string,
    body?: JobStartBody,
    paths?: string[],
  ) => Promise<unknown>;
  getJobPaths?: () => string[] | undefined;
  /** Edit a workflow step: confirming hands the body to `startJob` under this label. */
  stepMode?: { confirmLabel: string; note: string };
};

/** Jobs the selection cannot narrow: they read no files at all. */
const FOLDER_WIDE_JOBS: ReadonlySet<JobType> = GENERATING_JOBS;

/** Opens on an empty scope: generating needs none, and the dialog refuses an edit itself. */
const OPENS_WITHOUT_FILES: ReadonlySet<JobType> = new Set<JobType>([
  ...FOLDER_WIDE_JOBS,
  ...MAY_GENERATE_JOBS,
]);

const NO_ITEMS: readonly GalleryItem[] = [];

/** What `openDialogForJobType` can preset: the scope, and a workflow step's own settings. */
export interface DialogOpenOverride extends Partial<BulkScopeSnapshot> {
  /** Shown instead of the folder's remembered settings, in the dialog's own settings shape. */
  initialSettings?: unknown;
  /** Run ComfyUI workflow generates with this file's own workflow instead of a preset. */
  embedded?: EmbeddedGenerateWorkflow;
}

export function useAutomationDialogOverlays({
  folderPath,
  folderLabel,
  queuedAfter,
  startingJobType,
  itemCount,
  folderItemCount,
  folderItems = NO_ITEMS,
  scopeKind = "folder",
  startJob,
  getJobPaths,
  stepMode,
  estimate,
  onEditInstructions,
  instructionsOpen = false,
}: UseAutomationDialogOverlaysOptions) {
  // At most one dialog is ever open, so one job type beats a boolean per dialog.
  const [openJobType, setOpenJobType] = useState<JobType | null>(null);
  // This folder's saved settings, loaded before any dialog opens.
  const queryClient = useQueryClient();
  const notify = useNotify();
  const [settings, setSettings] = useState<AutomationSettings | null>(null);
  const [stepSettings, setStepSettings] = useState<unknown>(undefined);
  const [embedded, setEmbedded] = useState<EmbeddedGenerateWorkflow | undefined>(undefined);
  const [snapshot, setSnapshot] = useState<BulkScopeSnapshot | null>(null);
  const editingStep = stepMode !== undefined;
  const folderRef = useLatestRef(folderPath);
  const openRevisionRef = useRef(0);

  const closeDialog = useCallback(() => {
    setOpenJobType(null);
    setSettings(null);
    setStepSettings(undefined);
    setEmbedded(undefined);
    setSnapshot(null);
    openRevisionRef.current += 1;
  }, []);

  if (useChanged(folderPath)) {
    setOpenJobType(null);
    setSettings(null);
    setEmbedded(undefined);
    setSnapshot(null);
  }
  useEffect(() => {
    openRevisionRef.current += 1;
  }, [folderPath]);

  /** Keeps the dialog open until a real run is accepted, so a refusal preserves typed inputs. */
  const startJobFromDialog = useCallback(
    <T extends JobType>(
      jobType: T,
      body?: JobStartBodies[T],
      folderWide = FOLDER_WIDE_JOBS.has(jobType),
    ) => {
      if (!folderPath || (!editingStep && !folderWide && snapshot?.paths?.length === 0)) return;
      if (editingStep) {
        closeDialog();
        startJob(jobType, folderPath, body, folderWide ? undefined : snapshot?.paths).catch(
          () => {},
        );
        return;
      }
      const revision = openRevisionRef.current;
      void startJob(jobType, folderPath, body, folderWide ? undefined : snapshot?.paths)
        .then((job) => {
          if (job && revision === openRevisionRef.current) closeDialog();
        })
        .catch(() => {});
    },
    [closeDialog, editingStep, folderPath, snapshot, startJob],
  );

  // Live, not snapshotted: the job ahead can finish while the dialog is open.
  const scope = useMemo<DialogScopeInfo>(() => {
    const base = snapshot?.scope ?? { itemCount, folderLabel, kind: scopeKind };
    // ComfyUI's dialog paces its own, by preset and mode.
    const paced = openJobType && openJobType !== "comfy_run" && !FOLDER_WIDE_JOBS.has(openJobType);
    const seconds = paced ? (estimate?.({ jobType: openJobType }, base.itemCount) ?? null) : null;
    return { ...base, queuedAfter, estimate: estimateLabel(seconds) };
  }, [estimate, folderLabel, itemCount, openJobType, queuedAfter, scopeKind, snapshot]);

  const generateScope = useMemo<DialogScopeInfo>(
    () => ({ itemCount: folderItemCount, folderLabel, kind: "destination", queuedAfter }),
    [folderItemCount, folderLabel, queuedAfter],
  );

  // What the run takes, for the dialogs that count it; a step's scope is not known yet.
  const scopeItems = useMemo(() => {
    if (editingStep) return undefined;
    const paths = snapshot?.paths;
    if (!paths) return folderItems;
    const inScope = new Set(paths);
    return folderItems.filter((item) => inScope.has(item.path));
  }, [editingStep, folderItems, snapshot]);

  const stepNote = stepMode?.note;
  const stepScope = useMemo<DialogScopeInfo>(
    () =>
      stepNote ? { ...scope, note: stepNote, queuedAfter: undefined, estimate: undefined } : scope,
    [scope, stepNote],
  );

  const dialogs = useMemo<AutomationDialogsState>(() => {
    const shared = <K extends keyof AutomationSettings & JobType>(jobType: K) => {
      const base = {
        scope: stepScope,
        busy: startingJobType === jobType,
        confirmLabel: stepMode?.confirmLabel,
        onCancel: closeDialog,
      };
      return openJobType === jobType && settings !== null
        ? {
            ...base,
            open: true as const,
            // Every dialog starts from its last run's settings; a workflow step brings its own.
            initialSettings:
              (stepSettings as AutomationSettings[K] | undefined) ?? settings[jobType],
          }
        : { ...base, open: false as const, initialSettings: null };
    };

    return {
      setCaptions: {
        ...shared("set_captions"),
        scopeItems,
        onConfirm: (caption: string, overwrite: boolean, captionFormat: CaptionFormat) =>
          startJobFromDialog("set_captions", { caption, overwrite, caption_format: captionFormat }),
      },
      replaceCaptions: {
        ...shared("replace_captions"),
        folderPath: folderPath ?? "",
        // The same selection the job will run on, so the preview counts what it edits.
        selectedPaths: snapshot?.paths ?? getJobPaths?.(),
        onConfirm: (edit: ReplaceCaptionsSettings) =>
          startJobFromDialog("replace_captions", {
            mode: edit.mode,
            search: edit.search,
            replacement: edit.replacement,
            use_regex: edit.useRegex,
            case_sensitive: edit.caseSensitive,
            backup: edit.backup,
          }),
      },
      backupCaptions: {
        ...shared("backup_captions"),
        onConfirm: () => startJobFromDialog("backup_captions"),
      },
      autoCaption: {
        ...shared("auto_caption"),
        editingStep,
        suspended: instructionsOpen,
        onEditInstructions: onEditInstructions && (() => onEditInstructions("sysprompt")),
        folderPath: folderPath ?? "",
        selectedPaths: snapshot?.paths ?? getJobPaths?.(),
        onConfirm: (settings: JobSettingsByType["auto_caption"]) =>
          startJobFromDialog("auto_caption", settings),
      },
      verifyCaptions: {
        ...shared("verify_captions"),
        editingStep,
        folderPath: folderPath ?? "",
        onConfirm: (settings: JobSettingsByType["verify_captions"]) =>
          startJobFromDialog("verify_captions", settings),
      },
      editCaptions: {
        ...shared("edit_captions"),
        editingStep,
        folderPath: folderPath ?? "",
        selectedPaths: snapshot?.paths ?? getJobPaths?.(),
        onConfirm: (settings: EditCaptionsRunSettings) =>
          startJobFromDialog("edit_captions", settings),
      },
      findDuplicates: {
        ...shared("find_duplicates"),
        onConfirm: (threshold: DuplicateThreshold) =>
          startJobFromDialog("find_duplicates", { threshold }),
      },
      checkQuality: {
        ...shared("check_quality"),
        onConfirm: (settings: JobSettingsByType["check_quality"]) =>
          startJobFromDialog("check_quality", settings),
      },
      batchRename: {
        ...shared("batch_rename"),
        onConfirm: (stem: string, startNumber: number) =>
          startJobFromDialog("batch_rename", { stem, start_number: startNumber }),
      },
      watermark: {
        ...shared("watermark"),
        onConfirm: (settings: JobSettingsByType["watermark"]) =>
          startJobFromDialog("watermark", settings),
      },
      comfyRun: {
        ...shared("comfy_run"),
        destinationScope: generateScope,
        editOnly: editingStep,
        embedded,
        folderItems,
        estimate,
        onConfirm: (draft: ComfyRunSettings) => {
          const edit = {
            // A file's own workflow has no preset; its stem only names it in the dialog.
            preset: embedded ? "" : draft.preset,
            seed: draft.seed,
            prompt_text: draft.promptText,
            inputs: draft.inputs,
            overwrite_candidates: draft.overwriteCandidates,
          };
          // A step keeps exactly what it runs with; a job sends the rest so it is remembered.
          startJobFromDialog(
            "comfy_run",
            editingStep
              ? edit
              : {
                  ...edit,
                  ...(embedded && {
                    source: { path: embedded.mediaPath, node_id: embedded.nodeId },
                  }),
                  mode: draft.mode,
                  start_path: draft.startPath,
                  count: draft.count,
                  name_prefix: draft.namePrefix,
                  caption_from_prompt: draft.captionFromPrompt,
                },
            draft.generates,
          );
        },
      },
      comfyShowcase: {
        ...shared("comfy_showcase"),
        scope: generateScope,
        folderItems,
        estimate,
        // Stays open until the job is accepted: a refusal must not cost a list of prompts.
        onConfirm: (body: ComfyShowcaseJobSettings) => {
          if (!folderPath) return;
          void startJob("comfy_showcase", folderPath, body).then((job) => {
            if (job) closeDialog();
          });
        },
      },
      resize: {
        ...shared("resize"),
        scopeItems,
        onConfirm: (settings: ResizeRunSettings) => startJobFromDialog("resize", settings),
      },
      splitVideo: {
        ...shared("split_video"),
        onConfirm: (settings: JobSettingsByType["split_video"]) =>
          startJobFromDialog("split_video", settings),
      },
      trimVideo: {
        ...shared("trim_video"),
        scopeItems,
        onConfirm: (settings: TrimVideoRunSettings) => startJobFromDialog("trim_video", settings),
      },
      autoAdjust: {
        open: openJobType === "auto_adjust",
        scope: stepScope,
        busy: startingJobType === "auto_adjust",
        confirmLabel: stepMode?.confirmLabel,
        initialSettings: stepSettings as AutoAdjustRunSettings | undefined,
        onCancel: closeDialog,
        onConfirm: (replaceAdjustments: boolean, resetAdjustments: boolean) =>
          startJobFromDialog("auto_adjust", {
            replace_adjustments: replaceAdjustments,
            reset_adjustments: resetAdjustments,
          }),
      },
      checkCaptionRules: {
        open: openJobType === "check_caption_rules",
        scope: stepScope,
        suspended: instructionsOpen,
        onEditInstructions: onEditInstructions && (() => onEditInstructions("caption_rules")),
        busy: startingJobType === "check_caption_rules",
        confirmLabel: stepMode?.confirmLabel,
        folderPath: folderPath ?? "",
        onCancel: closeDialog,
        onConfirm: () => startJobFromDialog("check_caption_rules"),
      },
      restoreCaptions: {
        open: openJobType === "restore_captions",
        scope: stepScope,
        busy: startingJobType === "restore_captions",
        confirmLabel: stepMode?.confirmLabel,
        folderPath: folderPath ?? "",
        // The same selection the job will run on, so the preview compares what it restores.
        selectedPaths: snapshot?.paths ?? getJobPaths?.(),
        // A workflow step only describes a restore; it writes nothing while it is edited.
        canRestoreOne: !editingStep,
        onCancel: closeDialog,
        onConfirm: () => startJobFromDialog("restore_captions"),
      },
    };
  }, [
    closeDialog,
    editingStep,
    folderPath,
    getJobPaths,
    openJobType,
    settings,
    startJob,
    startJobFromDialog,
    startingJobType,
    stepMode?.confirmLabel,
    stepScope,
    stepSettings,
    generateScope,
    embedded,
    snapshot,
    folderItems,
    scopeItems,
    estimate,
    instructionsOpen,
    onEditInstructions,
  ]);

  /** Shows a job type's dialog, loading this folder's saved settings first. */
  const openDialogForJobType = useCallback(
    (jobType: JobType, override?: DialogOpenOverride) => {
      if (!folderPath) return;
      const paths = override?.paths ?? getJobPaths?.();
      if (!editingStep && !OPENS_WITHOUT_FILES.has(jobType) && paths?.length === 0) return;
      setSnapshot(
        snapshotBulkScope(override?.scope ?? { itemCount, folderLabel, kind: scopeKind }, paths),
      );
      const revision = ++openRevisionRef.current;
      void (async () => {
        let loaded: AutomationSettings;
        try {
          loaded = await loadAutomationSettings(folderPath, queryClient);
        } catch (error) {
          if (folderRef.current !== folderPath || revision !== openRevisionRef.current) return;
          setSnapshot(null);
          notify({
            variant: "danger",
            message: `Could not load the job settings: ${formatApiError(error)}`,
          });
          return;
        }
        if (folderRef.current !== folderPath || revision !== openRevisionRef.current) return;
        setSettings(loaded);
        setStepSettings(override?.initialSettings);
        setEmbedded(override?.embedded);
        setOpenJobType(jobType);
      })();
    },
    [
      editingStep,
      folderLabel,
      folderPath,
      folderRef,
      getJobPaths,
      itemCount,
      notify,
      queryClient,
      scopeKind,
    ],
  );

  return { dialogs, openDialogForJobType };
}
