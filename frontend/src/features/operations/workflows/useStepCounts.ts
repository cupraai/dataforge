import { useMemo } from "react";
import { useQueries, useQuery, type UseQueryResult } from "@tanstack/react-query";
import { operationPlanQueryOptions } from "@/entities/operation/operationCatalog";
import {
  autoCaptionPreviewOptions,
  replacePreviewOptions,
  resizePreviewOptions,
  restorePreviewOptions,
} from "@/features/operations/jobPreviews";
import { comfyPresetsQueryOptions } from "@/entities/service/automationQueries";
import { createInitialJobDrafts, planJob } from "@/features/operations/jobSheetRegistry";
import { emptyAutomationSettings } from "@/entities/operation/automationPreferences";
import { stepDialogSettings } from "@/entities/operation/workflowSteps";
import type { GalleryItem, OperationPlan, WorkflowStep } from "@/shared/types";

const NO_STEPS: readonly WorkflowStep[] = [];

/** Only the data, which TanStack keeps as one array while nothing in it changes. */
function dataOf<Data>(queries: UseQueryResult<Data>[]): (Data | undefined)[] {
  return queries.map((query) => query.data);
}

export interface StepCountScope {
  steps: readonly WorkflowStep[];
  items: readonly GalleryItem[];
  /** Null for the whole folder. */
  paths: string[] | null;
}

/**
 * How many files each step would take from the folder as it is now, by the job sheet's own rules.
 * A step is undefined until its count is known.
 */
export function useStepCounts(
  folder: string,
  scope: StepCountScope | null,
): readonly (number | undefined)[] {
  const steps = scope?.steps ?? NO_STEPS;
  const paths = scope?.paths ?? undefined;

  const presets = useQuery({
    ...comfyPresetsQueryOptions(),
    enabled: steps.some((step) => step.job_type === "comfy_run"),
  }).data?.presets;

  const autoCaptionData = useQueries({
    combine: dataOf,
    queries: steps
      .filter((step) => step.job_type === "auto_caption")
      .map((step) => autoCaptionPreviewOptions(folder, paths, step.settings.caption_format)),
  });
  const replaceData = useQueries({
    combine: dataOf,
    queries: steps
      .filter((step) => step.job_type === "replace_captions")
      .map(({ settings }) => {
        const { mode, search, replacement, use_regex, case_sensitive } = settings;
        return replacePreviewOptions(folder, {
          mode,
          search,
          replacement,
          use_regex,
          case_sensitive,
          paths,
        });
      }),
  });
  const trimVideoData = useQueries({
    combine: dataOf<OperationPlan>,
    queries: steps
      .filter((step): step is Extract<WorkflowStep, { job_type: "trim_video" }> => {
        return step.job_type === "trim_video";
      })
      .map((step) => operationPlanQueryOptions("trim_video", folder, step.settings, paths)),
  });
  const restore = useQuery({
    ...restorePreviewOptions(folder, paths),
    enabled: steps.some((step) => step.job_type === "restore_captions"),
  });

  const hasEditedFiles = Boolean(scope?.items.some((item) => item.has_backup));
  const resize = useQuery({
    ...resizePreviewOptions(folder, paths),
    enabled: hasEditedFiles && steps.some((step) => step.job_type === "resize"),
  });

  const restoreData = restore.data;
  const resizeData = resize.data;

  return useMemo(() => {
    if (!scope) return [];
    let autoIndex = 0;
    let replaceIndex = 0;
    let trimIndex = 0;
    return steps.map((step) => {
      if (step.job_type === "trim_video") {
        const serverPlan = trimVideoData[trimIndex++];
        return serverPlan?.action_count;
      }
      const preview = {
        autoCaption: step.job_type === "auto_caption" ? autoCaptionData[autoIndex++] : undefined,
        replace: step.job_type === "replace_captions" ? replaceData[replaceIndex++] : undefined,
        restore: restoreData,
        resize: resizeData,
      };
      const waiting =
        (step.job_type === "auto_caption" && !preview.autoCaption) ||
        (step.job_type === "replace_captions" && !preview.replace) ||
        (step.job_type === "restore_captions" && !preview.restore) ||
        (step.job_type === "resize" && hasEditedFiles && !preview.resize) ||
        (step.job_type === "comfy_run" && !presets);
      if (waiting) return undefined;
      const drafts = createInitialJobDrafts(emptyAutomationSettings(folder), undefined, {
        jobType: step.job_type,
        initialSettings: stepDialogSettings(step),
      });
      const preset =
        step.job_type === "comfy_run"
          ? (presets?.find((entry) => entry.name === step.settings.preset) ?? null)
          : null;
      return planJob(step.job_type, scope.items, drafts, { ...preview, comfyPreset: preset })
        .actionCount;
    });
  }, [
    autoCaptionData,
    folder,
    hasEditedFiles,
    presets,
    replaceData,
    resizeData,
    restoreData,
    scope,
    steps,
    trimVideoData,
  ]);
}
