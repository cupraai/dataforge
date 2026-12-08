import type { Thinking } from "@/shared/types";

/** What each choice is called in the dialogs and in workflow step summaries. */
export const THINKING_LABELS: Record<Thinking, string> = {
  off: "Off",
  on: "On",
  none: "None",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Max",
};

/** Offered while the loaded model's choices are unknown. */
export const UNKNOWN_THINKING_CHOICES: readonly Thinking[] = ["off", "low", "medium", "high"];

/** `choice` if the model offers it, else the strongest choice it offers. */
export function supportedThinking(choice: Thinking, offered: readonly Thinking[]): Thinking {
  return offered.length === 0 || offered.includes(choice) ? choice : offered[offered.length - 1];
}
