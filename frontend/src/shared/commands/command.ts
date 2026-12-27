import type { AppIcon } from "@/shared/icons";
import type { ShortcutId } from "@/shared/lib/shortcuts";

export const COMMAND_SECTIONS = [
  { id: "run", label: "Run a job" },
  { id: "workflows", label: "Workflows" },
  { id: "review", label: "Review" },
  { id: "goTo", label: "Go to" },
  { id: "filters", label: "Filter" },
  { id: "view", label: "View" },
  { id: "app", label: "App" },
  { id: "settings", label: "Settings" },
] as const;

export type CommandSection = (typeof COMMAND_SECTIONS)[number]["id"];

export type CommandState = "hidden" | "enabled" | { disabled: string };

/** Static icon or context-derived icon (e.g. theme or visibility toggles). */
export type CommandIcon<Context> = AppIcon | ((context: Context) => AppIcon);

/** Whether the palette binds this shortcut globally or its owning surface binds it locally. */
export type CommandShortcutScope = "global" | "local";

export interface Command<Context> {
  id: string;
  title(context: Context): string;
  section: CommandSection;
  icon: CommandIcon<Context>;
  /** Group, count, or place shown at the row's end; empty string omits it. */
  end?(context: Context): string;
  /** Description shown and searched too. */
  detail?(context: Context): string;
  keywords?: string;
  searchOnly?: boolean;
  shortcut?: ShortcutId;
  shortcutScope?: CommandShortcutScope;
  /** Marks destructive actions for card, selection, and folder surfaces. */
  danger?: boolean;
  /** When true, a non-empty disabled reason replaces `end` in palette rows (e.g. blocked jobs). */
  showDisabledReasonInEnd?: boolean;
  state(context: Context): CommandState;
  run(context: Context): void;
}

export interface ResolvedCommand {
  id: string;
  section: CommandSection;
  label: string;
  end?: string;
  detail?: string;
  icon: AppIcon;
  keywords?: string;
  searchOnly?: boolean;
  shortcut?: ShortcutId;
  shortcutScope?: CommandShortcutScope;
  danger?: boolean;
  disabled: boolean;
  disabledReason?: string;
  run: () => void;
}

export function isCommandEnabled(state: CommandState): boolean {
  return state === "enabled";
}

function isIconResolver<Context>(
  icon: CommandIcon<Context>,
): icon is (context: Context) => AppIcon {
  return typeof icon === "function";
}

function resolveIcon<Context>(icon: CommandIcon<Context>, context: Context): AppIcon {
  return isIconResolver(icon) ? icon(context) : icon;
}

/** Evaluates a single command against `context`, returning `null` when hidden. */
export function resolveCommand<Context>(
  command: Command<Context>,
  context: Context,
): ResolvedCommand | null {
  const state = command.state(context);
  if (state === "hidden") return null;

  const disabled = state !== "enabled";
  const disabledReason = typeof state === "object" && state.disabled ? state.disabled : undefined;
  const rawEnd = command.end?.(context);
  const end =
    command.showDisabledReasonInEnd && disabledReason
      ? disabledReason
      : rawEnd
        ? rawEnd
        : undefined;
  const rawDetail = command.detail?.(context);
  // Keep `detail` intact when present; `disabledReason` stays available on its own field.
  const detail = rawDetail ? rawDetail : disabledReason;

  return {
    id: command.id,
    section: command.section,
    label: command.title(context),
    end,
    detail,
    icon: resolveIcon(command.icon, context),
    keywords: command.keywords,
    searchOnly: command.searchOnly,
    shortcut: command.shortcut,
    shortcutScope: command.shortcutScope,
    danger: command.danger,
    disabled,
    disabledReason,
    run: () => {
      if (command.state(context) === "enabled") {
        command.run(context);
      }
    },
  };
}

/** Evaluates a command list against `context`, omitting hidden rows in declaration order. */
export function resolveCommands<Context>(
  commands: readonly Command<Context>[],
  context: Context,
): ResolvedCommand[] {
  const resolved: ResolvedCommand[] = [];
  for (const command of commands) {
    const row = resolveCommand(command, context);
    if (row) resolved.push(row);
  }
  return resolved;
}
