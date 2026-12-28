import { useQuery } from "@tanstack/react-query";
import { visionModelQueryOptions } from "@/entities/service/automationQueries";
import { UNKNOWN_THINKING_CHOICES } from "@/entities/service/thinking";
import { operationNeeds } from "@/features/operations/registry";
import type { Thinking, WorkflowStep } from "@/shared/types";

/** The thinking choices the steps' forms offer; undefined until the vision server has answered. */
export function useThinkingChoices(
  steps: readonly WorkflowStep[],
): readonly Thinking[] | undefined {
  const { data, isPending } = useQuery({
    ...visionModelQueryOptions(),
    enabled: steps.some((step) => operationNeeds(step.job_type) === "vision"),
  });
  return isPending ? undefined : (data?.thinkingChoices ?? UNKNOWN_THINKING_CHOICES);
}
