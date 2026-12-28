import type { StudioProjectSummary } from "@/shared/types";

/** What the summaries of every kind of project have in common. */
export type ProjectSummary = Omit<StudioProjectSummary, "prompt_count">;
