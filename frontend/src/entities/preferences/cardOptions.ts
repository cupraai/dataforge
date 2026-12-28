import { DEFAULT_GALLERY_CARD_ACTIONS } from "@/shared/constants";
import { readStoredJson, writeStoredJson } from "@/shared/lib/storage";
import type { CardBadgeMode, GalleryCardAction, GalleryCardSettings } from "@/shared/types";

/** Catalog order for gallery card action buttons; `cardActions.ts` defines their behavior. */
export const CARD_ACTION_IDS = [
  "star",
  "open",
  "open_in_video_editor",
  "open_in_image_preview",
  "edit",
  "save_frame",
  "copy_caption",
  "copy_file",
  "move_file",
  "rename_file",
  "resolve_issue",
  "review_candidate",
  "resolve_duplicate",
  "review_quality",
  "delete",
] as const satisfies readonly GalleryCardAction[];

export interface GalleryCardOptions {
  /** 0 hides the caption and its status. */
  captionLines: number;
  /** Shown beside the file name. */
  megapixels: boolean;
  aspectRatio: boolean;
  listCaptionPreview: boolean;
  badges: CardBadgeMode;
  /** In catalog order, which is how the bar shows them. */
  cardActions: GalleryCardAction[];
}

export const MAX_CARD_CAPTION_LINES = 8;
export const CARD_BADGE_MODES = ["full", "compact", "hidden"] as const satisfies CardBadgeMode[];

export const DEFAULT_CARD_OPTIONS: GalleryCardOptions = {
  captionLines: 3,
  megapixels: true,
  aspectRatio: false,
  listCaptionPreview: true,
  badges: "compact",
  cardActions: [...DEFAULT_GALLERY_CARD_ACTIONS],
};

// Local mirror of the saved UI setting, so the first paint packs the masonry at its final size.
const CARD_OPTIONS_CACHE_KEY = "gallery-card-options";

function parseCaptionLines(value: unknown): number {
  return Number.isInteger(value) && Number(value) >= 0 && Number(value) <= MAX_CARD_CAPTION_LINES
    ? Number(value)
    : DEFAULT_CARD_OPTIONS.captionLines;
}

function oneOf<T extends string>(options: readonly T[], value: unknown, fallback: T): T {
  return options.find((option) => option === value) ?? fallback;
}

/** A missing list is the default, while an empty one is a choice. */
function parseCardActions(value: unknown): GalleryCardAction[] {
  if (!Array.isArray(value)) return DEFAULT_CARD_OPTIONS.cardActions;
  return CARD_ACTION_IDS.filter((id) => value.includes(id));
}

function parseCardOptions(value: unknown): GalleryCardOptions | null {
  if (!value || typeof value !== "object") return null;

  const parsed = value as Record<string, unknown>;
  const flag = (key: keyof GalleryCardOptions) =>
    typeof parsed[key] === "boolean" ? parsed[key] : DEFAULT_CARD_OPTIONS[key];
  return {
    captionLines: parseCaptionLines(parsed.captionLines),
    megapixels: Boolean(flag("megapixels")),
    aspectRatio: Boolean(flag("aspectRatio")),
    listCaptionPreview: Boolean(flag("listCaptionPreview")),
    badges: oneOf(CARD_BADGE_MODES, parsed.badges, DEFAULT_CARD_OPTIONS.badges),
    cardActions: parseCardActions(parsed.cardActions),
  };
}

export function readCardOptions(): GalleryCardOptions {
  return readStoredJson(CARD_OPTIONS_CACHE_KEY, parseCardOptions, DEFAULT_CARD_OPTIONS);
}

export function cacheCardOptions(options: GalleryCardOptions): void {
  writeStoredJson(CARD_OPTIONS_CACHE_KEY, options);
}

/** Runs the server copy through the same parser as the local mirror. */
export function cardOptionsFromWire(settings: GalleryCardSettings): GalleryCardOptions {
  return (
    parseCardOptions({
      captionLines: settings.caption_lines,
      megapixels: settings.megapixels,
      aspectRatio: settings.aspect_ratio,
      listCaptionPreview: settings.list_caption_preview,
      badges: settings.badges,
      cardActions: settings.card_actions,
    }) ?? DEFAULT_CARD_OPTIONS
  );
}

export function cardOptionsToWire(options: GalleryCardOptions): GalleryCardSettings {
  return {
    caption_lines: options.captionLines,
    megapixels: options.megapixels,
    aspect_ratio: options.aspectRatio,
    list_caption_preview: options.listCaptionPreview,
    badges: options.badges,
    card_actions: options.cardActions,
  };
}
