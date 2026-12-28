import type { Command } from "@/shared/commands/command";
import {
  iconArrowUpRight,
  iconBookImage,
  iconClapperboard,
  iconCopy,
  iconFolderPlus,
  iconHeartMinus,
  iconHeartPlus,
  iconRefresh,
  iconTextCursorInput,
  iconTrash2,
} from "@/shared/icons";
import { fileManagerName } from "@/shared/lib/platform";

export interface FolderCommandContext {
  folderFound: boolean;
  /** Whether the open folder is a favorite now, which picks the toggle row offered. */
  isFavorite: boolean;
  /** True while toggling favorite state is in flight. */
  favoriteBusy?: boolean;
  /** `"hide"` (palette default) hides rows when missing; `"disable"` keeps them inert (menu). */
  missingBehavior?: "hide" | "disable";
  onCreateFolder?: () => void;
  /** Set only while the open folder is empty, which is when the rows appear. */
  onRenameFolder?: () => void;
  onDeleteFolder?: () => void;
  onToggleFavorite: () => void;
  onRefresh?: () => void;
}

export const NEW_FOLDER_COMMAND: Command<FolderCommandContext> = {
  id: "cmd:new-folder",
  title: () => "New folder",
  section: "app",
  icon: iconFolderPlus,
  detail: () => "Create a subfolder here",
  keywords: "create make add mkdir directory subfolder",
  shortcut: "newFolder",
  shortcutScope: "global",
  state: (context) => (context.folderFound && context.onCreateFolder ? "enabled" : "hidden"),
  run: (context) => context.onCreateFolder?.(),
};

export const RENAME_FOLDER_COMMAND: Command<FolderCommandContext> = {
  id: "cmd:rename-folder",
  title: () => "Rename folder",
  section: "app",
  icon: iconTextCursorInput,
  detail: () => "Give this empty folder another name",
  keywords: "name relabel change directory",
  state: (context) => (context.folderFound && context.onRenameFolder ? "enabled" : "hidden"),
  run: (context) => context.onRenameFolder?.(),
};

export const DELETE_FOLDER_COMMAND: Command<FolderCommandContext> = {
  id: "cmd:delete-folder",
  title: () => "Delete folder",
  section: "app",
  icon: iconTrash2,
  detail: () => "Remove this empty folder",
  keywords: "remove rmdir trash empty directory",
  danger: true,
  state: (context) => (context.folderFound && context.onDeleteFolder ? "enabled" : "hidden"),
  run: (context) => context.onDeleteFolder?.(),
};

export const FAVORITE_FOLDER_COMMAND: Command<FolderCommandContext> = {
  id: "cmd:favorite-folder",
  title: () => "Favorite folder",
  section: "app",
  icon: iconHeartPlus,
  detail: () => "Add this folder to favorites",
  keywords: "add star pin bookmark",
  state: (context) => {
    if (context.isFavorite) return "hidden";
    if (!context.folderFound) {
      return context.missingBehavior === "disable" ? { disabled: "Folder not found" } : "hidden";
    }
    return context.favoriteBusy ? { disabled: "Updating favorites" } : "enabled";
  },
  run: (context) => context.onToggleFavorite(),
};

export const UNFAVORITE_FOLDER_COMMAND: Command<FolderCommandContext> = {
  id: "cmd:unfavorite-folder",
  title: () => "Unfavorite folder",
  section: "app",
  icon: iconHeartMinus,
  detail: () => "Remove this folder from favorites",
  keywords: "remove unstar unpin bookmark",
  state: (context) => {
    if (!context.isFavorite) return "hidden";
    if (!context.folderFound) {
      return context.missingBehavior === "disable" ? { disabled: "Folder not found" } : "hidden";
    }
    return context.favoriteBusy ? { disabled: "Updating favorites" } : "enabled";
  },
  run: (context) => context.onToggleFavorite(),
};

export const REFRESH_FOLDER_COMMAND: Command<FolderCommandContext> = {
  id: "cmd:refresh-folder",
  title: () => "Refresh folder",
  section: "app",
  icon: iconRefresh,
  detail: () => "Reload this folder from disk",
  keywords: "reload rescan sync update reread disk",
  state: (context) => (context.onRefresh ? "enabled" : "hidden"),
  run: (context) => context.onRefresh?.(),
};

export const FOLDER_COMMANDS: readonly Command<FolderCommandContext>[] = [
  NEW_FOLDER_COMMAND,
  RENAME_FOLDER_COMMAND,
  DELETE_FOLDER_COMMAND,
  UNFAVORITE_FOLDER_COMMAND,
  FAVORITE_FOLDER_COMMAND,
  REFRESH_FOLDER_COMMAND,
];

export interface FolderPathCommandContext {
  folderPath: string;
  folderFound?: boolean;
  /** `"hide"` (palette default) hides rows when missing; `"disable"` keeps them inert (menu). */
  missingBehavior?: "hide" | "disable";
  onCopyPath: (path: string) => void;
  onRevealInExplorer: (path: string) => void;
}

function folderPathState(context: FolderPathCommandContext) {
  if (context.folderFound === false) {
    return context.missingBehavior === "disable"
      ? { disabled: "Folder not found" }
      : ("hidden" as const);
  }
  return "enabled" as const;
}

export const COPY_FOLDER_PATH_COMMAND: Command<FolderPathCommandContext> = {
  id: "cmd:copy-path",
  title: () => "Copy folder path",
  section: "app",
  icon: iconCopy,
  detail: (context) => context.folderPath,
  keywords: "clipboard location directory address",
  state: folderPathState,
  run: (context) => context.onCopyPath(context.folderPath),
};

export const OPEN_IN_EXPLORER_COMMAND: Command<FolderPathCommandContext> = {
  id: "cmd:open-in-explorer",
  title: () => `Open in ${fileManagerName()}`,
  section: "app",
  icon: iconArrowUpRight,
  detail: (context) => context.folderPath,
  keywords: "reveal show windows finder file manager browse disk",
  state: folderPathState,
  run: (context) => context.onRevealInExplorer(context.folderPath),
};

export const FOLDER_PATH_COMMANDS: readonly Command<FolderPathCommandContext>[] = [
  COPY_FOLDER_PATH_COMMAND,
  OPEN_IN_EXPLORER_COMMAND,
];

export interface OpenVideoEditorCommandContext {
  folderFound: boolean;
  onOpenVideoEditor?: () => void;
}

export const OPEN_VIDEO_EDITOR_COMMAND: Command<OpenVideoEditorCommandContext> = {
  id: "cmd:open-video-editor",
  title: () => "Open video editor",
  section: "app",
  icon: iconClapperboard,
  detail: () => "Start a multi-track video project in this folder",
  keywords: "video editor timeline cut edit clip project compose",
  state: (context) => (context.folderFound && context.onOpenVideoEditor ? "enabled" : "hidden"),
  run: (context) => context.onOpenVideoEditor?.(),
};

export interface NewStudioProjectCommandContext {
  folderFound: boolean;
  onNewStudioProject?: () => void;
}

export const NEW_STUDIO_PROJECT_COMMAND: Command<NewStudioProjectCommandContext> = {
  id: "cmd:new-studio-project",
  title: () => "New Studio project",
  section: "app",
  icon: iconBookImage,
  detail: () => "Write a story of many prompts with shared references",
  keywords: "studio story prompts references comfyui workflow write",
  state: (context) => (context.folderFound && context.onNewStudioProject ? "enabled" : "hidden"),
  run: (context) => context.onNewStudioProject?.(),
};
