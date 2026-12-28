import { THINKING_LABELS, supportedThinking } from "@/entities/service/thinking";
import { SYSPROMPT_FILENAME } from "@/shared/constants";
import type { SyspromptPlacement, Thinking } from "@/shared/types";

const SUMMARY_TEXT_LIMIT = 40;

/** Label used in workflow step summaries for operations with no configurable settings. */
export const NO_OPERATION_SETTINGS = "No settings";

export function formatBackupStamp(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function quotedSummaryText(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const short =
    flat.length > SUMMARY_TEXT_LIMIT ? `${flat.slice(0, SUMMARY_TEXT_LIMIT - 1).trimEnd()}…` : flat;
  return `"${short}"`;
}

export function thinkingSummary(choice: Thinking, offered: readonly Thinking[]): string {
  return `Thinking ${THINKING_LABELS[supportedThinking(choice, offered)].toLowerCase()}`;
}

export function syspromptPlacementSummary(placement: SyspromptPlacement): string | null {
  return placement === "off" ? null : `${SYSPROMPT_FILENAME} ${placement}`;
}

export function joinSummaryParts(parts: Array<string | null | false | undefined>): string {
  return parts.filter(Boolean).join(" · ");
}

export function hasControlChars(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 32 || code === 127) return true;
  }
  return false;
}
