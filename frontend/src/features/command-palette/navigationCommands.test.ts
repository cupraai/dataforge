import { fireEvent, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";
import { resolveCommands, type Command } from "@/shared/commands/command";
import { iconStar, iconTrash2 } from "@/shared/icons";
import { externalJob as makeExternalJob, job as makeJob } from "@/test/fixtures";
import {
  NAVIGATION_COMMANDS,
  createFavoriteCommands,
  createJobNavigationCommands,
  createRecentFolderCommands,
  createSubfolderCommands,
  folderPathFromQuickActionId,
  quickActionFolderId,
  quickActionJobFolderId,
  resolveQuickActionCommands,
  type NavigationCommandContext,
} from "./navigationCommands";
import { rankQuickActionItems } from "./quickActionResults";
import { useCommandShortcuts } from "./useCommandShortcuts";

function makeNavContext(
  overrides: Partial<NavigationCommandContext> = {},
): NavigationCommandContext {
  return {
    parentPath: "C:\\Photos",
    atHome: false,
    onGoHome: vi.fn<() => void>(),
    onNavigate: vi.fn<(path: string) => void>(),
    starredView: false,
    onOpenStarred: vi.fn<() => void>(),
    ...overrides,
  };
}

describe("navigationCommands", () => {
  it("preserves exact navigation row order, labels, shortcuts, details, and disabled states", () => {
    const ctx = makeNavContext();
    const resolved = resolveCommands(NAVIGATION_COMMANDS, ctx);

    expect(resolved.map((row) => row.id)).toEqual([
      "cmd:home-folder",
      "cmd:parent-folder",
      "cmd:starred",
    ]);
    expect(resolved.map((row) => row.label)).toEqual([
      "Home",
      "Go to parent folder",
      "Go to starred files",
    ]);
    expect(resolved.map((row) => row.shortcut)).toEqual(["homeFolder", "parentFolder", undefined]);
    expect(resolved[1].end).toBe("C:\\Photos");
    expect(resolved[1].detail).toBe("C:\\Photos");
    expect(resolved.every((row) => !row.disabled)).toBe(true);

    // Disabled states carry explicit reasons and keep search matching working.
    const disabledCtx = makeNavContext({ atHome: true, parentPath: null, starredView: true });
    const disabledRows = resolveCommands(NAVIGATION_COMMANDS, disabledCtx);
    expect(disabledRows.map((row) => row.disabled)).toEqual([true, true, true]);
    expect(disabledRows.map((row) => row.disabledReason)).toEqual([
      "Already in your home folder",
      "No parent folder",
      "Already in Starred",
    ]);
    expect(disabledRows[1].end).toBeUndefined();
    expect(disabledRows[1].detail).toBe("No parent folder");

    // Starred row is hidden when no handler is provided.
    const withoutStarred = resolveCommands(
      NAVIGATION_COMMANDS,
      makeNavContext({ onOpenStarred: undefined }),
    );
    expect(withoutStarred.map((row) => row.id)).toEqual(["cmd:home-folder", "cmd:parent-folder"]);
  });

  it("matches navigation keywords via palette ranking", () => {
    const items = resolveQuickActionCommands(NAVIGATION_COMMANDS, makeNavContext());
    expect(rankQuickActionItems(items, "bookmarks").map((row) => row.id)).toEqual(["cmd:starred"]);
    expect(rankQuickActionItems(items, "directory").map((row) => row.id)).toEqual([
      "cmd:parent-folder",
    ]);
  });

  it("builds data-driven subfolder, favorite, recent, and job navigation commands", () => {
    const onNavigate = vi.fn<(path: string) => void>();
    const subRows = resolveQuickActionCommands(
      createSubfolderCommands([
        {
          name: "Vacation",
          path: "C:\\Photos\\Vacation",
          hidden: false,
          file_count: 1,
          captioned_count: 0,
          issue_count: 0,
          cover: [],
        },
      ]),
      { onNavigate },
    );
    expect(subRows[0].id).toBe(quickActionFolderId("C:\\Photos\\Vacation"));
    expect(folderPathFromQuickActionId(subRows[0].id)).toBe("C:\\Photos\\Vacation");
    expect(subRows[0].end).toBe("C:\\Photos");
    subRows[0].run();
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith("C:\\Photos\\Vacation");

    const favRows = resolveQuickActionCommands(
      createFavoriteCommands([{ name: "Fav", path: "C:\\Photos\\Fav" }]),
      { onNavigate },
    );
    expect(favRows[0].label).toBe("Fav");

    const recentRows = resolveQuickActionCommands(
      createRecentFolderCommands(
        ["C:\\Photos", "C:\\Photos\\Fav", "C:\\Photos\\Trip"],
        "C:\\Photos",
        ["C:\\Photos\\Fav"],
      ),
      { onNavigate },
    );
    expect(recentRows.map((row) => row.id)).toEqual([quickActionFolderId("C:\\Photos\\Trip")]);

    const jobRows = resolveQuickActionCommands(
      createJobNavigationCommands(
        [makeJob({ folder: "C:\\Photos\\Trip", folder_name: "Trip" })],
        [makeExternalJob({ dataset_folder: "C:\\Photos\\Train", dataset_folder_name: "Train" })],
      ),
      { onNavigate },
    );
    expect(jobRows.map((row) => row.id)).toEqual([
      quickActionJobFolderId("C:\\Photos\\Train"),
      quickActionJobFolderId("C:\\Photos\\Trip"),
    ]);
    expect(jobRows.every((row) => row.searchOnly)).toBe(true);
  });

  it("fires palette shortcuts strictly when the command row is enabled", () => {
    const enabledCtx = makeNavContext();
    const enabledItems = resolveQuickActionCommands(NAVIGATION_COMMANDS, enabledCtx);
    const { rerender } = renderHook(({ items }) => useCommandShortcuts(items), {
      initialProps: { items: enabledItems },
    });

    fireEvent.keyDown(window, { key: "ArrowUp", altKey: true });
    expect(enabledCtx.onNavigate).toHaveBeenCalledExactlyOnceWith("C:\\Photos");

    const disabledCtx = makeNavContext({ parentPath: null, atHome: true });
    const disabledItems = resolveQuickActionCommands(NAVIGATION_COMMANDS, disabledCtx);
    rerender({ items: disabledItems });

    fireEvent.keyDown(window, { key: "ArrowUp", altKey: true });
    fireEvent.keyDown(window, { key: "Home", altKey: true });
    expect(disabledCtx.onNavigate).not.toHaveBeenCalled();
    expect(disabledCtx.onGoHome).not.toHaveBeenCalled();
  });

  it("preserves disabledReason, danger, and shortcutScope across palette adapters", () => {
    const onGlobalRun = vi.fn<() => void>();
    const onLocalRun = vi.fn<() => void>();
    const commands: readonly Command<Record<string, never>>[] = [
      {
        id: "cmd:blocked-job",
        title: () => "Auto-caption",
        section: "run",
        icon: iconStar,
        end: () => "Captions",
        detail: () => "Write missing captions.",
        showDisabledReasonInEnd: true,
        state: () => ({ disabled: "Add a system prompt first." }),
        run: () => {},
      },
      {
        id: "cmd:global-key",
        title: () => "Settings",
        section: "app",
        icon: iconStar,
        shortcut: "settings",
        shortcutScope: "global",
        state: () => "enabled",
        run: onGlobalRun,
      },
      {
        id: "cmd:local-danger",
        title: () => "Delete selected",
        section: "app",
        icon: iconTrash2,
        shortcut: "newFolder",
        shortcutScope: "local",
        danger: true,
        state: () => "enabled",
        run: onLocalRun,
      },
    ];

    const items = resolveQuickActionCommands(commands, {});
    expect(items[0].disabled).toBe(true);
    expect(items[0].disabledReason).toBe("Add a system prompt first.");
    expect(items[0].end).toBe("Add a system prompt first.");
    expect(items[0].detail).toBe("Write missing captions.");
    expect(items[1].shortcutScope).toBe("global");
    expect(items[2].danger).toBe(true);
    expect(items[2].shortcutScope).toBe("local");

    renderHook(() => useCommandShortcuts(items));
    // Global command fires even though `settings` is not in legacy PALETTE_BOUND_SHORTCUTS.
    fireEvent.keyDown(window, { key: ",", ctrlKey: true });
    expect(onGlobalRun).toHaveBeenCalledOnce();
    // Local command is ignored by global palette shortcut handler even if in legacy allowlist.
    fireEvent.keyDown(window, { key: "n", ctrlKey: true, shiftKey: true });
    expect(onLocalRun).not.toHaveBeenCalled();
  });
});
