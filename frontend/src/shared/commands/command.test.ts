import { describe, expect, it, vi } from "vite-plus/test";
import { iconHome, iconFolder, iconStar } from "@/shared/icons";
import { isCommandEnabled, resolveCommand, resolveCommands, type Command } from "./command";

interface DemoContext {
  canGo: boolean;
  showExtra: boolean;
  place: string;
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
  ];

  it("omits hidden commands and resolves enabled commands in declaration order", () => {
    const onRun = vi.fn<(id: string) => void>();
    const ctx: DemoContext = { canGo: true, showExtra: false, place: "Photos", onRun };

    const resolved = resolveCommands(demoCommands, ctx);
    expect(resolved.map((row) => row.id)).toEqual(["demo:go", "demo:fallback-detail"]);

    const [goRow, fallbackRow] = resolved;
    expect(goRow.label).toBe("Go to Photos");
    expect(goRow.end).toBe("Photos");
    expect(goRow.detail).toBe("Open Photos");
    expect(goRow.disabled).toBe(false);
    expect(goRow.shortcut).toBe("homeFolder");
    goRow.run();
    expect(onRun).toHaveBeenCalledExactlyOnceWith("go");

    expect(fallbackRow.disabled).toBe(true);
    expect(fallbackRow.disabledReason).toBe("Unavailable right now");
    expect(fallbackRow.detail).toBe("Unavailable right now");
    expect(fallbackRow.searchOnly).toBe(true);
  });

  it("blocks run on disabled commands and omits empty end strings", () => {
    const onRun = vi.fn<(id: string) => void>();
    const ctx: DemoContext = { canGo: false, showExtra: true, place: "Photos", onRun };

    const goRow = resolveCommand(demoCommands[0], ctx);
    expect(goRow).not.toBeNull();
    expect(goRow?.disabled).toBe(true);
    expect(goRow?.disabledReason).toBe("Already there");
    expect(goRow?.end).toBeUndefined();
    expect(goRow?.detail).toBe("Open Photos");

    goRow?.run();
    expect(onRun).not.toHaveBeenCalled();

    expect(isCommandEnabled("enabled")).toBe(true);
    expect(isCommandEnabled("hidden")).toBe(false);
    expect(isCommandEnabled({ disabled: "nope" })).toBe(false);
  });
});
