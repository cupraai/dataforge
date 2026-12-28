import type { CommandSection, CommandShortcutScope } from "@/shared/commands/command";
import type { AppIcon } from "@/shared/icons";
import type { ShortcutId } from "@/shared/lib/shortcuts";

export type QuickActionSection = CommandSection;

export interface QuickActionItem {
  id: string;
  section: QuickActionSection;
  label: string;
  /** At the end of the row: its group, a count or a place. */
  end?: string;
  /** What the action does, which a search matches too. */
  detail?: string;
  icon: AppIcon;
  keywords?: string;
  shortcut?: ShortcutId;
  shortcutScope?: CommandShortcutScope;
  danger?: boolean;
  disabled?: boolean;
  /** Why the action is currently disabled, preserved alongside `detail`. */
  disabledReason?: string;
  /** Left out until something is typed, for rows that would only make the list long. */
  searchOnly?: boolean;
  /** The id of the row this one repeats under Recent. */
  repeats?: string;
  run: () => void;
}

export interface QuickActionGroup {
  id: string;
  label: string;
  items: QuickActionItem[];
}

export interface QuickActionOverlayState {
  open: boolean;
  close: () => void;
  show: () => void;
  items: QuickActionItem[];
  recentItems: QuickActionItem[];
  searchGallery: ((query: string) => void) | undefined;
  navigateFolder: (path: string) => void;
}
