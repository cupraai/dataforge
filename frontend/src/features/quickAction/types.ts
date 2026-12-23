import type { AppIcon } from "@/shared/icons";
import type { ShortcutId } from "@/shared/lib/shortcuts";

export const QUICK_ACTION_SECTIONS = [
  { id: "run", label: "Run a job" },
  { id: "workflows", label: "Workflows" },
  { id: "review", label: "Review" },
  { id: "goTo", label: "Go to" },
  { id: "filters", label: "Filter" },
  { id: "view", label: "View" },
  { id: "app", label: "App" },
  { id: "settings", label: "Settings" },
] as const;

export type QuickActionSection = (typeof QUICK_ACTION_SECTIONS)[number]["id"];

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
  disabled?: boolean;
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
