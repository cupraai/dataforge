import {
  resolveCommand,
  resolveCommands,
  type Command,
  type ResolvedCommand,
} from "@/shared/commands/command";
import {
  iconActivity,
  iconArrowUp,
  iconFolder,
  iconHeart,
  iconHome,
  iconStar,
  type AppIcon,
} from "@/shared/icons";
import {
  folderLeafName,
  folderPathsEqual,
  normalizeFolderPath,
  parentFolderPath,
} from "@/shared/lib/folderPath";
import { EXTERNAL_TRAINER_LABELS, externalJobStatusLabel } from "@/entities/operation/externalJobs";
import { jobState } from "@/entities/operation/jobInsights";
import { jobIcon, jobTypeLabel } from "@/entities/operation/jobs";
import type { ExternalJob, FolderFavorite, Job, Subfolder } from "@/shared/types";
import type { QuickActionItem } from "./types";

export interface NavigationCommandContext {
  parentPath: string | null;
  atHome: boolean;
  onGoHome: () => void;
  onNavigate: (path: string) => void;
  /** The Starred gallery is open, so the row that opens it is off. */
  starredView?: boolean;
  onOpenStarred?: () => void;
}

export interface FolderNavigateContext {
  onNavigate: (path: string) => void;
}

export function quickActionFolderId(path: string): string {
  return `folder:${normalizeFolderPath(path)}`;
}

export function quickActionJobFolderId(path: string): string {
  return `job-folder:${normalizeFolderPath(path)}`;
}

export function folderPathFromQuickActionId(id: string): string | null {
  if (!id.startsWith("folder:")) return null;

  const path = id.slice("folder:".length);
  return path.length > 0 ? path : null;
}

/** Converts a resolved `Command` into a palette row, keeping every field aligned. */
export function resolvedCommandToQuickActionItem(command: ResolvedCommand): QuickActionItem {
  const item: QuickActionItem = {
    id: command.id,
    section: command.section,
    label: command.label,
    icon: command.icon,
    run: command.run,
  };
  if (command.end !== undefined) item.end = command.end;
  if (command.detail !== undefined) item.detail = command.detail;
  if (command.keywords !== undefined) item.keywords = command.keywords;
  if (command.searchOnly !== undefined) item.searchOnly = command.searchOnly;
  if (command.shortcut !== undefined) item.shortcut = command.shortcut;
  if (command.shortcutScope !== undefined) item.shortcutScope = command.shortcutScope;
  if (command.danger) item.danger = true;
  if (command.disabled) item.disabled = true;
  if (command.disabledReason !== undefined) item.disabledReason = command.disabledReason;
  return item;
}

export function commandToQuickActionItem<Context>(
  command: Command<Context>,
  context: Context,
): QuickActionItem | null {
  const resolved = resolveCommand(command, context);
  return resolved ? resolvedCommandToQuickActionItem(resolved) : null;
}

export function resolveQuickActionCommands<Context>(
  commands: readonly Command<Context>[],
  context: Context,
): QuickActionItem[] {
  return resolveCommands(commands, context).map(resolvedCommandToQuickActionItem);
}

/** Palette navigation commands declared through the shared `Command` contract. */
export const NAVIGATION_COMMANDS: readonly Command<NavigationCommandContext>[] = [
  {
    id: "cmd:home-folder",
    title: () => "Home",
    section: "goTo",
    icon: iconHome,
    detail: () => "Go to your home folder",
    keywords: "root start base top go home",
    shortcut: "homeFolder",
    shortcutScope: "global",
    state: (context) => (context.atHome ? { disabled: "Already in your home folder" } : "enabled"),
    run: (context) => context.onGoHome(),
  },
  {
    id: "cmd:parent-folder",
    title: () => "Go to parent folder",
    section: "goTo",
    icon: iconArrowUp,
    end: (context) => context.parentPath ?? "",
    detail: (context) => context.parentPath ?? "No parent folder",
    keywords: "up back level higher directory",
    shortcut: "parentFolder",
    shortcutScope: "global",
    state: (context) => (context.parentPath ? "enabled" : { disabled: "No parent folder" }),
    run: (context) => {
      if (context.parentPath) context.onNavigate(context.parentPath);
    },
  },
  {
    id: "cmd:starred",
    title: () => "Go to starred files",
    section: "goTo",
    icon: iconStar,
    detail: () => "Starred files from every folder",
    keywords: "star stars favorite favourites bookmarks marked gallery",
    state: (context) => {
      if (!context.onOpenStarred) return "hidden";
      return context.starredView ? { disabled: "Already in Starred" } : "enabled";
    },
    run: (context) => context.onOpenStarred?.(),
  },
];

/** Builds a navigation command for one folder path (subfolder, favorite, or recent folder). */
export function createFolderCommand(
  path: string,
  options: { name?: string; icon?: AppIcon } = {},
): Command<FolderNavigateContext> {
  const normalized = normalizeFolderPath(path);
  const label = options.name ?? folderLeafName(normalized);
  const parent = parentFolderPath(normalized);

  return {
    id: quickActionFolderId(normalized),
    title: () => label,
    section: "goTo",
    icon: options.icon ?? iconFolder,
    end: () => parent,
    detail: () => normalized,
    state: () => "enabled",
    run: (context) => context.onNavigate(normalized),
  };
}

export function createSubfolderCommands(
  subfolders: readonly Subfolder[],
): Command<FolderNavigateContext>[] {
  return subfolders.map((subfolder) =>
    createFolderCommand(subfolder.path, { name: subfolder.name }),
  );
}

export function createFavoriteCommands(
  favorites: readonly FolderFavorite[],
): Command<FolderNavigateContext>[] {
  return favorites.map((favorite) =>
    createFolderCommand(favorite.path, { name: favorite.name, icon: iconHeart }),
  );
}

export function createRecentFolderCommands(
  recentPaths: readonly string[],
  currentFolder: string | undefined,
  favoritePaths: readonly string[],
): Command<FolderNavigateContext>[] {
  return recentPaths
    .filter((path) => !currentFolder || !folderPathsEqual(path, currentFolder))
    .filter((path) => !favoritePaths.some((favorite) => folderPathsEqual(favorite, path)))
    .map((path) => createFolderCommand(path));
}

/**
 * Collapses a folder's job history to its newest/live run while keeping a distinct id from
 * plain folder rows so job status, type, and trainer stay searchable for visited/favorite folders.
 * No keywords: matching the full path showed rows with nothing to highlight.
 */
export function createJobNavigationCommands(
  jobs: readonly Job[],
  externalJobs: readonly ExternalJob[],
): Command<FolderNavigateContext>[] {
  const externalCommands = externalJobs
    .filter((job): job is ExternalJob & { dataset_folder: string } => Boolean(job.dataset_folder))
    .map<Command<FolderNavigateContext>>((job) => {
      const folder = job.dataset_folder;
      const label = job.dataset_folder_name || folderLeafName(folder);
      const status = `${EXTERNAL_TRAINER_LABELS[job.provider]} · ${externalJobStatusLabel(job)}`;
      return {
        id: quickActionJobFolderId(folder),
        title: () => label,
        section: "goTo",
        icon: iconActivity,
        end: () => status,
        searchOnly: true,
        state: () => "enabled",
        run: (context) => context.onNavigate(folder),
      };
    });

  const localCommands = jobs.map<Command<FolderNavigateContext>>((job) => {
    const label = job.folder_name || folderLeafName(job.folder);
    const status = `${jobTypeLabel(job)} · ${jobState(job).label}`;
    return {
      id: quickActionJobFolderId(job.folder),
      title: () => label,
      section: "goTo",
      icon: jobIcon(job),
      end: () => status,
      searchOnly: true,
      state: () => "enabled",
      run: (context) => context.onNavigate(job.folder),
    };
  });

  return [...externalCommands, ...localCommands];
}
