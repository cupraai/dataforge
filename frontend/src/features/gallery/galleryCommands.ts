import { DISPLAY_MODE_OPTIONS } from "@/entities/folder/displayMode";
import {
  FILE_FILTER_CHOICES,
  FILTER_AXIS_LABELS,
  FILTER_OPTIONS,
  MEDIA_TYPE_FILTER_OPTIONS,
} from "@/entities/folder/filters";
import {
  SORT_OPTIONS,
  type FileFilter,
  type ItemFilter,
  type MediaTypeFilter,
  type SortOption,
} from "@/entities/folder/query";
import type { Command } from "@/shared/commands/command";
import {
  iconAnvilBuddy,
  iconArrowDownWideNarrow,
  iconArrowLeftRight,
  iconChartBar,
  iconFiles,
  iconFilterX,
  iconFolderInput,
  iconListChecks,
  iconListFilter,
  iconOctagonAlert,
  iconPanelLeftClose,
  iconStar,
  iconTrash2,
  iconX,
} from "@/shared/icons";
import { SHORTCUTS } from "@/shared/lib/shortcuts";
import type { CardBadgeMode, GalleryDisplayMode } from "@/shared/types";

export interface SelectionCommandContext {
  hasFolder: boolean;
  selectionMode: boolean;
  selectedCount: number;
  visibleCount: number;
  busy: boolean;
  onSelectAll: () => void;
  onInvertSelection: () => void;
  onClearSelection?: () => void;
  onMove: () => void;
  onCopy: () => void;
  onDelete: () => void;
  selectionStarred?: boolean;
  onStarSelection?: (starred: boolean) => void;
}

function selectedCountDetail(count: number): string {
  if (count === 0) return "Nothing selected";
  return `${count} selected file${count === 1 ? "" : "s"}`;
}

function selectionActionState(context: SelectionCommandContext) {
  if (!context.hasFolder) return "hidden" as const;
  if (context.busy) return { disabled: "File action in progress" };
  if (context.selectedCount === 0) return { disabled: "Nothing selected" };
  return "enabled" as const;
}

export const SELECT_ALL_COMMAND: Command<SelectionCommandContext> = {
  id: "cmd:select-all",
  title: () => "Select all",
  section: "app",
  icon: iconListChecks,
  detail: (context) =>
    context.visibleCount === 0 ? "No files in this view" : "Every file in this view",
  keywords: "selection everything check mark ctrl+a",
  shortcut: "selectAll",
  shortcutScope: "local",
  state: (context) => {
    if (!context.hasFolder) return "hidden";
    if (context.busy) return { disabled: "File action in progress" };
    if (context.visibleCount === 0) return { disabled: "No files in this view" };
    if (context.selectedCount === context.visibleCount) {
      return { disabled: "All visible files are selected" };
    }
    return "enabled";
  },
  run: (context) => context.onSelectAll(),
};

export const INVERT_SELECTION_COMMAND: Command<SelectionCommandContext> = {
  id: "cmd:invert-selection",
  title: () => "Invert selection",
  section: "app",
  icon: iconArrowLeftRight,
  detail: (context) => {
    if (!context.selectionMode) return "Not in selection mode";
    if (context.visibleCount === 0) return "No files in this view";
    return "Swap selected and unselected in this view";
  },
  keywords: "selection toggle flip opposite reverse swap",
  state: (context) => {
    if (!context.hasFolder) return "hidden";
    if (context.busy) return { disabled: "File action in progress" };
    if (!context.selectionMode) return { disabled: "Not in selection mode" };
    if (context.visibleCount === 0) return { disabled: "No files in this view" };
    return "enabled";
  },
  run: (context) => context.onInvertSelection(),
};

export const STAR_SELECTED_COMMAND: Command<SelectionCommandContext> = {
  id: "cmd:star-selected",
  title: (context) => (context.selectionStarred ? "Unstar selected files" : "Star selected files"),
  section: "app",
  icon: iconStar,
  end: (context) => (context.selectedCount > 0 ? `${context.selectedCount} selected` : ""),
  detail: (context) => selectedCountDetail(context.selectedCount),
  keywords: "selection star unstar favorite bookmark mark",
  state: (context) => {
    if (!context.hasFolder || !context.onStarSelection) return "hidden";
    return selectionActionState(context);
  },
  run: (context) => context.onStarSelection?.(!context.selectionStarred),
};

export const MOVE_SELECTED_COMMAND: Command<SelectionCommandContext> = {
  id: "cmd:move-selected",
  title: () => "Move selected files",
  section: "app",
  icon: iconFolderInput,
  end: (context) => (context.selectedCount > 0 ? `${context.selectedCount} selected` : ""),
  detail: (context) => selectedCountDetail(context.selectedCount),
  keywords: "selection transfer relocate cut send",
  state: selectionActionState,
  run: (context) => context.onMove(),
};

export const COPY_SELECTED_COMMAND: Command<SelectionCommandContext> = {
  id: "cmd:copy-selected",
  title: () => "Copy selected files",
  section: "app",
  icon: iconFiles,
  end: (context) => (context.selectedCount > 0 ? `${context.selectedCount} selected` : ""),
  detail: (context) => selectedCountDetail(context.selectedCount),
  keywords: "selection transfer duplicate clone send",
  state: selectionActionState,
  run: (context) => context.onCopy(),
};

export const DELETE_SELECTED_COMMAND: Command<SelectionCommandContext> = {
  id: "cmd:delete-selected",
  title: () => "Delete selected files",
  section: "app",
  icon: iconTrash2,
  end: (context) => (context.selectedCount > 0 ? `${context.selectedCount} selected` : ""),
  detail: (context) => selectedCountDetail(context.selectedCount),
  keywords: "selection remove erase discard trash recycle bin",
  shortcut: "deleteSelection",
  shortcutScope: "local",
  danger: true,
  state: selectionActionState,
  run: (context) => context.onDelete(),
};

export const CLEAR_SELECTION_COMMAND: Command<SelectionCommandContext> = {
  id: "cmd:clear-selection",
  title: () => "Clear selection",
  section: "app",
  icon: iconX,
  shortcut: "clearSelection",
  shortcutScope: "local",
  state: (context) => {
    if (!context.onClearSelection) return "hidden";
    return context.busy ? { disabled: "File action in progress" } : "enabled";
  },
  run: (context) => context.onClearSelection?.(),
};

/** Palette order for gallery selection actions. */
export const SELECTION_COMMANDS: readonly Command<SelectionCommandContext>[] = [
  SELECT_ALL_COMMAND,
  INVERT_SELECTION_COMMAND,
  STAR_SELECTED_COMMAND,
  MOVE_SELECTED_COMMAND,
  COPY_SELECTED_COMMAND,
  DELETE_SELECTED_COMMAND,
];

/** Floating selection bar order for icon actions (Copy sits before Move on the bar). */
export const SELECTION_BAR_ACTION_COMMANDS: readonly Command<SelectionCommandContext>[] = [
  STAR_SELECTED_COMMAND,
  COPY_SELECTED_COMMAND,
  MOVE_SELECTED_COMMAND,
  DELETE_SELECTED_COMMAND,
];

type FilterAxis = keyof typeof FILTER_AXIS_LABELS;

interface FilterChoice<T extends string> {
  value: T;
  label: string;
  ariaLabel: string;
}

export interface FilterCommandContext {
  hasFolder: boolean;
  hasActiveFilters: boolean;
  mediaType: MediaTypeFilter;
  caption: ItemFilter;
  file: FileFilter;
  counts: {
    mediaType: Readonly<Record<MediaTypeFilter, number>>;
    caption: Readonly<Record<ItemFilter, number>>;
    file: Readonly<Record<FileFilter, number>>;
  };
  onSelectMediaType: (value: MediaTypeFilter) => void;
  onSelectCaption: (value: ItemFilter) => void;
  onSelectFile: (value: FileFilter) => void;
  onReset: () => void;
}

export interface ResetFiltersCommandContext {
  hasFolder: boolean;
  hasActiveFilters: boolean;
  onReset: () => void;
}

/**
 * One command per option the filter menu offers, minus each axis's "all" entry: picking "all"
 * is what Reset does.
 */
function createFilterAxisCommands<T extends string>(
  axis: FilterAxis,
  options: ReadonlyArray<FilterChoice<T>>,
  readActive: (context: FilterCommandContext) => T,
  readCounts: (context: FilterCommandContext) => Readonly<Record<T, number>>,
  select: (context: FilterCommandContext, value: T) => void,
): Command<FilterCommandContext>[] {
  const axisLabel = FILTER_AXIS_LABELS[axis];

  return options
    .filter((option) => option.value !== "all")
    .map<Command<FilterCommandContext>>((option) => ({
      id: `filter:${axis}:${option.value}`,
      title: () => `Filter: ${option.ariaLabel}`,
      section: "filters",
      icon: iconListFilter,
      end: (context) =>
        readActive(context) === option.value ? "Active" : String(readCounts(context)[option.value]),
      detail: (context) => {
        if (readActive(context) === option.value) return `${axisLabel} · already active`;
        const count = readCounts(context)[option.value];
        return `${axisLabel} · ${count} file${count === 1 ? "" : "s"}`;
      },
      keywords: `filter show only hide others ${option.value.startsWith("not-") ? "not exclude without " : ""}${option.label}`,
      state: (context) => {
        if (!context.hasFolder) return "hidden";
        return readActive(context) === option.value
          ? { disabled: `${axisLabel} · already active` }
          : "enabled";
      },
      run: (context) => select(context, option.value),
    }));
}

export const RESET_FILTERS_COMMAND: Command<ResetFiltersCommandContext> = {
  id: "filter:reset",
  title: () => "Reset all filters",
  section: "filters",
  icon: iconFilterX,
  // Search is separate state with its own clear button, so it is not swept up here.
  detail: (context) =>
    context.hasActiveFilters
      ? "Back to all media, captions, files and ranges"
      : "No filters active",
  keywords: "clear remove unfilter show everything all files",
  state: (context) => {
    if (!context.hasFolder) return "hidden";
    return context.hasActiveFilters ? "enabled" : { disabled: "No filters active" };
  },
  run: (context) => context.onReset(),
};

export const FILTER_COMMANDS: readonly Command<FilterCommandContext>[] = [
  ...createFilterAxisCommands(
    "mediaType",
    MEDIA_TYPE_FILTER_OPTIONS,
    (context) => context.mediaType,
    (context) => context.counts.mediaType,
    (context, value) => context.onSelectMediaType(value),
  ),
  ...createFilterAxisCommands(
    "caption",
    FILTER_OPTIONS,
    (context) => context.caption,
    (context) => context.counts.caption,
    (context, value) => context.onSelectCaption(value),
  ),
  ...createFilterAxisCommands(
    "file",
    FILE_FILTER_CHOICES,
    (context) => context.file,
    (context) => context.counts.file,
    (context, value) => context.onSelectFile(value),
  ),
  RESET_FILTERS_COMMAND,
];

export interface SidebarToggleCommandContext {
  onToggleSidebar: () => void;
}

export interface ViewCommandContext extends SidebarToggleCommandContext {
  /** A gallery is on screen: an open folder or the Starred view. */
  hasGallery: boolean;
  displayMode: GalleryDisplayMode;
  onDisplayModeChange: (mode: GalleryDisplayMode) => void;
  sort?: SortOption;
  onSortChange?: (sort: SortOption) => void;
  onShowStats?: () => void;
  onShowJobs?: () => void;
  cardBadges?: CardBadgeMode;
  onCardBadgesChange?: (mode: CardBadgeMode) => void;
}

export interface DisplayModeCommand extends Command<ViewCommandContext> {
  readonly mode: GalleryDisplayMode;
  readonly menuLabel: string;
  readonly ariaLabel: string;
  readonly shortcut: "displayLarge" | "displaySmall" | "displayList";
}

export interface CardBadgeCommand extends Command<ViewCommandContext> {
  readonly mode: CardBadgeMode;
  readonly menuLabel: string;
  readonly shortcut: "badgesFull" | "badgesCompact" | "badgesHidden";
}

const CARD_BADGE_OPTIONS: readonly {
  value: CardBadgeMode;
  menuLabel: string;
  shortcut: "badgesFull" | "badgesCompact" | "badgesHidden";
}[] = [
  { value: "full", menuLabel: "Labels on the picture", shortcut: "badgesFull" },
  { value: "compact", menuLabel: "Symbols by the name", shortcut: "badgesCompact" },
  { value: "hidden", menuLabel: "Hidden", shortcut: "badgesHidden" },
];

export const TOGGLE_SIDEBAR_COMMAND: Command<SidebarToggleCommandContext> = {
  id: "cmd:toggle-sidebar",
  // The sidebar keeps its own open state, so the row cannot say which way it goes.
  title: () => "Toggle folder sidebar",
  section: "view",
  icon: iconPanelLeftClose,
  detail: () => "Show or hide favorites and recent folders",
  keywords: "collapse sidebar expand sidebar hide sidebar show sidebar panel navigation",
  shortcut: "toggleSidebar",
  shortcutScope: "global",
  state: () => "enabled",
  run: (context) => context.onToggleSidebar(),
};

export const OPEN_JOBS_COMMAND: Command<ViewCommandContext> = {
  id: "cmd:open-jobs",
  title: () => "Open jobs",
  section: "view",
  icon: iconAnvilBuddy,
  detail: () => "Running, queued and finished jobs",
  keywords: "drawer queue history automation progress",
  state: (context) => (context.onShowJobs ? "enabled" : "hidden"),
  run: (context) => context.onShowJobs?.(),
};

export const SHOW_STATS_COMMAND: Command<ViewCommandContext> = {
  id: "cmd:show-stats",
  title: () => "Show statistics",
  section: "view",
  icon: iconChartBar,
  detail: () => "Counts, sizes and caption words across this folder",
  keywords: "stats charts overview histogram words resolution duration",
  state: (context) => (context.hasGallery && context.onShowStats ? "enabled" : "hidden"),
  run: (context) => context.onShowStats?.(),
};

export const DISPLAY_MODE_COMMANDS: readonly DisplayModeCommand[] = DISPLAY_MODE_OPTIONS.map(
  (option) => ({
    mode: option.value,
    menuLabel: option.label,
    ariaLabel: option.ariaLabel,
    id: `cmd:display:${option.value}`,
    title: () => `View: ${SHORTCUTS[option.shortcut].label}`,
    section: "view",
    icon: option.icon,
    detail: () => "Gallery display",
    keywords: "view layout grid cards list display",
    shortcut: option.shortcut,
    shortcutScope: "local",
    state: (context) => {
      if (!context.hasGallery) return "hidden";
      return option.value === context.displayMode ? { disabled: "Current view" } : "enabled";
    },
    run: (context) => context.onDisplayModeChange(option.value),
  }),
);

export const CARD_BADGE_COMMANDS: readonly CardBadgeCommand[] = CARD_BADGE_OPTIONS.map(
  (option) => ({
    mode: option.value,
    menuLabel: option.menuLabel,
    id: `cmd:badges:${option.value}`,
    title: () => `Badges: ${SHORTCUTS[option.shortcut].label}`,
    section: "view",
    icon: iconOctagonAlert,
    detail: () => "Card badges",
    searchOnly: true,
    keywords: "badges pills overlays tags cards full compact hide",
    shortcut: option.shortcut,
    shortcutScope: "local",
    state: (context) => {
      if (!context.hasGallery || !context.onCardBadgesChange) return "hidden";
      return option.value === context.cardBadges ? { disabled: "Current badge style" } : "enabled";
    },
    run: (context) => context.onCardBadgesChange?.(option.value),
  }),
);

export const SORT_COMMANDS: readonly Command<ViewCommandContext>[] = SORT_OPTIONS.map((option) => ({
  id: `cmd:sort:${option.value}`,
  title: () => `Sort by ${option.label}`,
  section: "view",
  icon: iconArrowDownWideNarrow,
  detail: () => "Gallery order",
  keywords: "order arrange sort",
  state: (context) => {
    if (!context.hasGallery || !context.onSortChange) return "hidden";
    return option.value === context.sort ? { disabled: "Current sort order" } : "enabled";
  },
  run: (context) => context.onSortChange?.(option.value),
}));

/** The sidebar, the jobs drawer, and with a gallery its display, sort and statistics. */
export const VIEW_COMMANDS: readonly Command<ViewCommandContext>[] = [
  TOGGLE_SIDEBAR_COMMAND,
  OPEN_JOBS_COMMAND,
  SHOW_STATS_COMMAND,
  ...DISPLAY_MODE_COMMANDS,
  ...CARD_BADGE_COMMANDS,
  ...SORT_COMMANDS,
];
