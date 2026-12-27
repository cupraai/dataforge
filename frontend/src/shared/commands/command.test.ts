import { describe, expect, it, vi } from "vite-plus/test";
import { iconFolder, iconHome, iconMoon, iconStar, iconSun, iconTrash2 } from "@/shared/icons";
import { isCommandEnabled, resolveCommand, resolveCommands, type Command } from "./command";

interface DemoContext {
  canGo: boolean;
  showExtra: boolean;
  place: string;
  theme: "dark" | "light";
  blockedReason: string | null;
  onRun: (id: string) => void;
}

describe("Command contract helpers", () => {
  const demoCommands: readonly Command<DemoContext>[] = [
    {
      id: "demo:go",
      title: (ctx) => `Go to ${ctx.place}`,
      section: "goTo",
      icon: iconHome,
      end: (ctx) => (ctx.canGo ? ctx.place : ""),
      detail: (ctx) => `Open ${ctx.place}`,
      keywords: "navigate open",
      shortcut: "homeFolder",
      shortcutScope: "global",
      state: (ctx) => (ctx.canGo ? "enabled" : { disabled: "Already there" }),
      run: (ctx) => ctx.onRun("go"),
    },
    {
      id: "demo:extra",
      title: () => "Extra",
      section: "app",
      icon: iconStar,
      state: (ctx) => (ctx.showExtra ? "enabled" : "hidden"),
      run: (ctx) => ctx.onRun("extra"),
    },
    {
      id: "demo:fallback-detail",
      title: () => "Fallback",
      section: "goTo",
      icon: iconFolder,
      searchOnly: true,
      state: () => ({ disabled: "Unavailable right now" }),
      run: (ctx) => ctx.onRun("fallback"),
    },
    {
      id: "demo:toggle-theme",
      title: (ctx) => (ctx.theme === "dark" ? "Switch to light theme" : "Switch to dark theme"),
      section: "app",
      icon: (ctx: DemoContext) => (ctx.theme === "dark" ? iconSun : iconMoon),
      state: () => "enabled",
      run: (ctx) => ctx.onRun("theme"),
    },
    {
      id: "demo:run-job",
      title: () => "Auto-caption",
      section: "run",
      icon: iconStar,
      end: () => "Captions",
      detail: () => "Write missing captions.",
      showDisabledReasonInEnd: true,
      state: (ctx) => (ctx.blockedReason ? { disabled: ctx.blockedReason } : "enabled"),
      run: (ctx) => ctx.onRun("run-job"),
    },
    {
      id: "demo:delete",
      title: () => "Delete selected files",
      section: "app",
      icon: iconTrash2,
      shortcut: "deleteSelection",
      shortcutScope: "local",
      danger: true,
      state: () => "enabled",
      run: (ctx) => ctx.onRun("delete"),
    },
  ];

  it("omits hidden commands and resolves enabled commands in declaration order", () => {
    const onRun = vi.fn<(id: string) => void>();
    const ctx: DemoContext = {
      canGo: true,
      showExtra: false,
      place: "Photos",
      theme: "dark",
      blockedReason: null,
      onRun,
    };

    const resolved = resolveCommands(demoCommands, ctx);
    expect(resolved.map((row) => row.id)).toEqual([
      "demo:go",
      "demo:fallback-detail",
      "demo:toggle-theme",
      "demo:run-job",
      "demo:delete",
    ]);

    const [goRow, fallbackRow, themeRow, jobRow, deleteRow] = resolved;
    expect(goRow.label).toBe("Go to Photos");
    expect(goRow.end).toBe("Photos");
    expect(goRow.detail).toBe("Open Photos");
    expect(goRow.disabled).toBe(false);
    expect(goRow.shortcut).toBe("homeFolder");
    expect(goRow.shortcutScope).toBe("global");
    goRow.run();
    expect(onRun).toHaveBeenCalledExactlyOnceWith("go");

    expect(fallbackRow.disabled).toBe(true);
    expect(fallbackRow.disabledReason).toBe("Unavailable right now");
    expect(fallbackRow.detail).toBe("Unavailable right now");
    expect(fallbackRow.searchOnly).toBe(true);

    expect(themeRow.icon).toBe(iconSun);
    expect(jobRow.end).toBe("Captions");
    expect(deleteRow.danger).toBe(true);
    expect(deleteRow.shortcutScope).toBe("local");
  });

  it("resolves dynamic icons, preserves detail alongside disabledReason, and surfaces end reasons", () => {
    const onRun = vi.fn<(id: string) => void>();
    const ctx: DemoContext = {
      canGo: false,
      showExtra: true,
      place: "Photos",
      theme: "light",
      blockedReason: "Add a system prompt first.",
      onRun,
    };

    const goRow = resolveCommand(demoCommands[0], ctx);
    expect(goRow?.disabled).toBe(true);
    expect(goRow?.disabledReason).toBe("Already there");
    expect(goRow?.end).toBeUndefined();
    expect(goRow?.detail).toBe("Open Photos");

    goRow?.run();
    expect(onRun).not.toHaveBeenCalled();

    const themeRow = resolveCommand(demoCommands[3], ctx);
    expect(themeRow?.icon).toBe(iconMoon);

    const jobRow = resolveCommand(demoCommands[4], ctx);
    expect(jobRow?.disabled).toBe(true);
    expect(jobRow?.disabledReason).toBe("Add a system prompt first.");
    expect(jobRow?.end).toBe("Add a system prompt first.");
    expect(jobRow?.detail).toBe("Write missing captions.");

    expect(isCommandEnabled("enabled")).toBe(true);
    expect(isCommandEnabled("hidden")).toBe(false);
    expect(isCommandEnabled({ disabled: "nope" })).toBe(false);
  });
});
