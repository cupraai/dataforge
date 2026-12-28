import type { SettingsPageTarget } from "@/entities/preferences/settingsPage";
import { pageTerms, SETTINGS_SECTIONS } from "@/features/settings/settingsSections";
import type { ResolvedTheme } from "@/entities/preferences/theme";
import type { Command } from "@/shared/commands/command";
import {
  iconEye,
  iconEyeOff,
  iconKeyboard,
  iconMoon,
  iconSettings,
  iconSun,
  iconUndo2,
} from "@/shared/icons";
import type { ThemePreference } from "@/shared/types";

export interface AppCommandContext {
  /** The scheme on screen now, so the toggle can name the other one. */
  theme: ResolvedTheme;
  /** The stored preference; offered a "System theme" reset when explicitly overridden. */
  themePreference?: ThemePreference;
  onOpenSettings: () => void;
  onOpenShortcuts: () => void;
  onSetTheme: (theme: ThemePreference) => void;
  /** Whether hidden folders are left out of folder lists now, which picks the row's wording. */
  hideHiddenFolders: boolean;
  onToggleHiddenFolders: () => void;
  onUndoLast?: () => void;
}

export const OPEN_SETTINGS_COMMAND: Command<AppCommandContext> = {
  id: "cmd:settings",
  title: () => "Settings...",
  section: "app",
  icon: iconSettings,
  detail: () => "Theme, server addresses, and the thumbnail cache",
  keywords: "preferences options configure port url vision comfyui ai-toolkit fizgig",
  shortcut: "settings",
  shortcutScope: "global",
  state: () => "enabled",
  run: (context) => context.onOpenSettings(),
};

export const TOGGLE_THEME_COMMAND: Command<AppCommandContext> = {
  id: "cmd:toggle-theme",
  title: (context) => `Switch to ${context.theme === "dark" ? "light" : "dark"} theme`,
  section: "app",
  icon: (context: AppCommandContext) => (context.theme === "dark" ? iconSun : iconMoon),
  detail: () => "Change the color scheme",
  keywords: "appearance color scheme dark mode light mode night mode day mode toggle",
  state: () => "enabled",
  run: (context) => context.onSetTheme(context.theme === "dark" ? "light" : "dark"),
};

export const SYSTEM_THEME_COMMAND: Command<AppCommandContext> = {
  id: "cmd:system-theme",
  title: () => "Use system theme",
  section: "app",
  icon: iconSun,
  detail: () => "Follow the operating system color scheme",
  keywords: "appearance color scheme auto os default dark light",
  state: (context) =>
    context.themePreference && context.themePreference !== "system" ? "enabled" : "hidden",
  run: (context) => context.onSetTheme("system"),
};

export const UNDO_LAST_COMMAND: Command<AppCommandContext> = {
  id: "cmd:undo-last",
  title: () => "Undo last delete or move",
  section: "app",
  icon: iconUndo2,
  detail: () => "Restore the most recent reversible file action",
  keywords: "undo restore revert recycle bin trash move delete",
  shortcut: "undoLast",
  shortcutScope: "global",
  state: (context) => (context.onUndoLast ? "enabled" : "hidden"),
  run: (context) => context.onUndoLast?.(),
};

export const TOGGLE_HIDDEN_FOLDERS_COMMAND: Command<AppCommandContext> = {
  id: "cmd:toggle-hidden-folders",
  title: (context) => (context.hideHiddenFolders ? "Show hidden folders" : "Hide hidden folders"),
  section: "app",
  icon: (context: AppCommandContext) => (context.hideHiddenFolders ? iconEye : iconEyeOff),
  detail: () => "Folders named with a leading dot, or marked hidden by the system",
  keywords: "dot dotfiles hidden attribute system visible invisible toggle directories",
  shortcut: "toggleHiddenFolders",
  shortcutScope: "global",
  state: () => "enabled",
  run: (context) => context.onToggleHiddenFolders(),
};

export const OPEN_SHORTCUTS_COMMAND: Command<AppCommandContext> = {
  id: "cmd:keyboard-shortcuts",
  title: () => "Keyboard shortcuts",
  section: "app",
  icon: iconKeyboard,
  detail: () => "Every key the app responds to",
  keywords: "hotkeys keys bindings cheat sheet help keymap",
  shortcut: "shortcuts",
  shortcutScope: "global",
  state: () => "enabled",
  run: (context) => context.onOpenShortcuts(),
};

export const APP_COMMANDS: readonly Command<AppCommandContext>[] = [
  OPEN_SETTINGS_COMMAND,
  TOGGLE_THEME_COMMAND,
  SYSTEM_THEME_COMMAND,
  UNDO_LAST_COMMAND,
  TOGGLE_HIDDEN_FOLDERS_COMMAND,
  OPEN_SHORTCUTS_COMMAND,
];

export interface SettingsPageCommandContext {
  onOpenPage: (target: SettingsPageTarget) => void;
}

/** One row per Settings page; a page in a multi-page section names the section too. */
export const SETTINGS_PAGE_COMMANDS: readonly Command<SettingsPageCommandContext>[] =
  SETTINGS_SECTIONS.flatMap((section) =>
    section.pages.map<Command<SettingsPageCommandContext>>((page) => ({
      id: `cmd:settings:${section.id}:${page.id}`,
      title: () => `Settings: ${page.label}`,
      section: "settings",
      icon: section.icon,
      detail: () => (section.pages.length > 1 ? section.label : ""),
      keywords: ["preferences options", section.label, page.keywords, ...pageTerms(page)]
        .filter(Boolean)
        .join(" "),
      state: () => "enabled",
      run: (context) => context.onOpenPage({ section: section.id, page: page.id }),
    })),
  );
