import { formatCount } from "@/shared/lib/format";
import type { StudioProjectSummary } from "@/shared/types";

/** What the summaries of every kind of project have in common. */
export type ProjectSummary = Omit<StudioProjectSummary, "prompt_count" | "to_render_count">;

/** "22 prompts · 3 to render" */
export function studioProjectDetail({
  prompt_count,
  to_render_count,
}: StudioProjectSummary): string {
  const prompts = `${formatCount(prompt_count)} ${prompt_count === 1 ? "prompt" : "prompts"}`;
  return to_render_count > 0 ? `${prompts} · ${formatCount(to_render_count)} to render` : prompts;
}
