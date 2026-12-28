import { useMemo } from "react";
import { queryOptions, useQueries, type UseQueryResult } from "@tanstack/react-query";
import { planOperation } from "@/entities/operation/api/operations";
import { operationPlanQueryKey } from "@/entities/operation/operationCatalog";
import type {
  GalleryItem,
  OperationId,
  OperationPlan,
  OperationSettings,
  WorkflowStep,
} from "@/shared/types";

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

function stepPlanSettings(step: WorkflowStep): OperationSettings[typeof step.job_type] {
  if (step.job_type === "comfy_run") {
    return {
      ...step.settings,
      mode: "edit",
      start_path: null,
      references: {},
      count: 1,
      name_prefix: "",
      caption_from_prompt: false,
    };
  }
  return step.settings;
}

function stepPlanQueryOptions(step: WorkflowStep, folder: string, paths: string[] | undefined) {
  const id: OperationId = step.job_type;
  const settings = stepPlanSettings(step);
  return queryOptions<OperationPlan>({
    queryKey: operationPlanQueryKey(id, folder, settings, paths) as readonly unknown[],
    queryFn: ({ signal }) => planOperation(id, folder, settings, paths, signal),
    staleTime: 0,
  });
}

/**
 * How many files each step would take from the folder as it is now, from server `/plan`.
 * A step is undefined until its count is known.
 */
export function useStepCounts(
  folder: string,
  scope: StepCountScope | null,
): readonly (number | undefined)[] {
  const steps = scope?.steps ?? NO_STEPS;
  const paths = scope?.paths ?? undefined;

  const serverPlanData = useQueries({
    combine: dataOf<OperationPlan>,
    queries: steps.map((step) => stepPlanQueryOptions(step, folder, paths)),
  });

  return useMemo(() => {
    if (!scope) return [];
    return serverPlanData.map((plan) => plan?.action_count);
  }, [scope, serverPlanData]);
}
