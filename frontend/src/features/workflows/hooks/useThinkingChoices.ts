import { useQuery } from "@tanstack/react-query";
import { visionModelQueryOptions } from "@/features/automation/lib/automationQueries";
import { JOB_SHEET_META } from "@/features/automation/lib/jobSheetRegistry";
import { UNKNOWN_THINKING_CHOICES } from "@/features/automation/lib/thinking";
import type { Thinking, WorkflowStep } from "@/shared/types";

/** The thinking choices the steps' forms offer; undefined until the vision server has answered. */
export function useThinkingChoices(
  steps: readonly WorkflowStep[],
): readonly Thinking[] | undefined {
  const { data, isPending } = useQuery({
    ...visionModelQueryOptions(),
    enabled: steps.some((step) => JOB_SHEET_META[step.job_type].needs === "vision"),
  });
  return isPending ? undefined : (data?.thinkingChoices ?? UNKNOWN_THINKING_CHOICES);
}
