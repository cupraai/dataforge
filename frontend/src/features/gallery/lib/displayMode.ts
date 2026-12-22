import type { AppIcon } from "@/shared/icons";
import { iconGalleryCards, iconLayoutGrid, iconRows3 } from "@/shared/icons";
import type { ShortcutId } from "@/shared/lib/shortcuts";
import type { GalleryDisplayMode } from "@/shared/types";

export const DEFAULT_DISPLAY_MODE: GalleryDisplayMode = "large";

export const DISPLAY_MODE_OPTIONS = [
  {
    value: "large" as const,
    label: "Cards with captions",
    ariaLabel: "Cards with captions",
    icon: iconGalleryCards,
    shortcut: "displayLarge" as const,
  },
  {
    value: "small" as const,
    label: "Pictures only",
    ariaLabel: "Pictures only",
    icon: iconLayoutGrid,
    shortcut: "displaySmall" as const,
  },
  {
    value: "list" as const,
    label: "List",
    ariaLabel: "List",
    icon: iconRows3,
    shortcut: "displayList" as const,
  },
] satisfies ReadonlyArray<{
  value: GalleryDisplayMode;
  label: string;
  ariaLabel: string;
  icon: AppIcon;
  shortcut: ShortcutId;
}>;

export function isGalleryDisplayMode(value: unknown): value is GalleryDisplayMode {
  return DISPLAY_MODE_OPTIONS.some((option) => option.value === value);
}

export function parseDisplayMode(value: unknown): GalleryDisplayMode {
  return isGalleryDisplayMode(value) ? value : DEFAULT_DISPLAY_MODE;
}

export function displayModeOption(mode: GalleryDisplayMode) {
  return DISPLAY_MODE_OPTIONS.find((option) => option.value === mode) ?? DISPLAY_MODE_OPTIONS[0];
}
