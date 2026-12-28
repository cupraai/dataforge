import { useMemo } from "react";
import { queryOptions, useQueries, useQuery, type UseQueryResult } from "@tanstack/react-query";
import { planOperation } from "@/entities/operation/api/operations";
import { emptyAutomationSettings } from "@/entities/operation/automationPreferences";
import { operationPlanQueryKey } from "@/entities/operation/operationCatalog";
import { stepDialogSettings } from "@/entities/operation/workflowSteps";
import { comfyPresetsQueryOptions } from "@/entities/service/automationQueries";
import { resizePreviewOptions } from "@/features/operations/jobPreviews";
import {
  createInitialJobDrafts,
  planJob,
  type LegacyOperationId,
} from "@/features/operations/jobSheetRegistry";
import { OPERATIONS } from "@/features/operations/registry";
import type { GalleryItem, OperationId, OperationPlan, WorkflowStep } from "@/shared/types";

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

type ServerPlannedStep = Exclude<WorkflowStep, { job_type: LegacyOperationId }>;

function isServerPlannedStep(step: WorkflowStep): step is ServerPlannedStep {
  return Boolean(OPERATIONS[step.job_type].usesServerPlan);
}

function stepPlanQueryOptions(
  step: ServerPlannedStep,
  folder: string,
  paths: string[] | undefined,
) {
  const id: OperationId = step.job_type;
  return queryOptions<OperationPlan>({
    queryKey: operationPlanQueryKey(id, folder, step.settings, paths) as readonly unknown[],
    queryFn: ({ signal }) => planOperation(id, folder, step.settings, paths, signal),
    staleTime: 0,
  });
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

  const serverPlanData = useQueries({
    combine: dataOf<OperationPlan>,
    queries: steps
      .filter(isServerPlannedStep)
      .map((step) => stepPlanQueryOptions(step, folder, paths)),
  });

  const hasEditedFiles = Boolean(scope?.items.some((item) => item.has_backup));
  const resize = useQuery({
    ...resizePreviewOptions(folder, paths),
    enabled: hasEditedFiles && steps.some((step) => step.job_type === "resize"),
  });

  const resizeData = resize.data;

  return useMemo(() => {
    if (!scope) return [];
    let serverIndex = 0;
    return steps.map((step) => {
      if (isServerPlannedStep(step)) {
        return serverPlanData[serverIndex++]?.action_count;
      }
      const waiting =
        (step.job_type === "resize" && hasEditedFiles && !resizeData) ||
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
      return planJob(step.job_type, scope.items, drafts, {
        resize: resizeData,
        comfyPreset: preset,
      }).actionCount;
    });
  }, [folder, hasEditedFiles, presets, resizeData, scope, serverPlanData, steps]);
}
