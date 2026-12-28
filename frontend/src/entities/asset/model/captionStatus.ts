import type { CaptionReadError, CaptionStatus, GalleryItem } from "@/shared/types";

export type CaptionStatusVariant = "success" | "warning" | "muted";

interface CaptionStatusDisplay {
  message: string;
  variant: CaptionStatusVariant;
}

function resolveCaptionStatus(item: GalleryItem): CaptionStatus {
  return item.caption.status ?? (item.caption.has_description ? "text" : "none");
}

const CARD_STATUS_MESSAGES: Partial<Record<CaptionStatus, CaptionStatusDisplay>> = {
  empty: {
    message: "Caption file has no description text",
    variant: "warning",
  },
  unreadable: {
    message: "Caption file could not be read",
    variant: "warning",
  },
  none: {
    message: "No caption",
    variant: "muted",
  },
};

/** Why the caption is not shown; never presented as an empty caption to type over. */
function unreadableCaptionMessage(reason: CaptionReadError, mediaLabel: string): string {
  return reason === "encoding"
    ? `The caption file for this ${mediaLabel} is not UTF-8 text, so it is not shown.`
    : `The caption file for this ${mediaLabel} could not be opened. It may be open in another program.`;
}

export function getCardCaptionDisplay(item: GalleryItem): CaptionStatusDisplay | null {
  if (item.caption.description) return null;
  return CARD_STATUS_MESSAGES[resolveCaptionStatus(item)] ?? null;
}

/** What an empty caption field says: an invitation, or why the caption cannot be shown. */
export function captionPlaceholder(item: GalleryItem, mediaLabel: string): string {
  return resolveCaptionStatus(item) === "unreadable"
    ? unreadableCaptionMessage(item.caption.read_error ?? "access", mediaLabel)
    : "Describe this file...";
}

export function getCardModifierClass(item: GalleryItem): string {
  if (item.review.has_issue_file) return "card--issue";
  if (item.caption.has_description) return "card--captioned";

  const status = resolveCaptionStatus(item);
  if (status === "empty" || status === "unreadable") return "card--partial";
  return "card--plain";
}
