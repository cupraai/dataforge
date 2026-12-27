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

export interface Command<Context> {
  id: string;
  title(context: Context): string;
  section: CommandSection;
  icon: AppIcon;
  /** Group, count, or place shown at the row's end; empty string omits it. */
  end?(context: Context): string;
  /** Description shown and searched too. */
  detail?(context: Context): string;
  keywords?: string;
  searchOnly?: boolean;
  shortcut?: ShortcutId;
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
  disabled: boolean;
  disabledReason?: string;
  run: () => void;
}

export function isCommandEnabled(state: CommandState): boolean {
  return state === "enabled";
}

/** Evaluates a single command against `context`, returning `null` when hidden. */
export function resolveCommand<Context>(
  command: Command<Context>,
  context: Context,
): ResolvedCommand | null {
  const state = command.state(context);
  if (state === "hidden") return null;

  const disabled = state !== "enabled";
  const disabledReason = typeof state === "object" ? state.disabled : undefined;
  const rawEnd = command.end?.(context);
  const end = rawEnd ? rawEnd : undefined;
  const rawDetail = command.detail?.(context);
  const detail = rawDetail ? rawDetail : disabledReason;

  return {
    id: command.id,
    section: command.section,
    label: command.title(context),
    end,
    detail,
    icon: command.icon,
    keywords: command.keywords,
    searchOnly: command.searchOnly,
    shortcut: command.shortcut,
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
