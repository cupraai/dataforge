import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { resetScrollLockManagerForTests } from "@/shared/hooks/scrollLockManager";
import { iconFolder } from "@/shared/icons";
import { readRecentActionIds } from "@/entities/preferences/quickActionHistory";
import type { QuickActionItem } from "./types";
import { QuickActionDialog } from "./QuickActionDialog";

function makeItem(
  id: string,
  label: string,
  overrides: Partial<QuickActionItem> = {},
): QuickActionItem {
  return {
    id,
    section: "app",
    label,
    icon: iconFolder,
    run: vi.fn<() => void>(),
    ...overrides,
  };
}

function renderBar(overrides: Partial<Parameters<typeof QuickActionDialog>[0]> = {}) {
  const onClose = vi.fn<() => void>();
  const items = overrides.items ?? [
    makeItem("cmd:alpha", "Alpha"),
    makeItem("cmd:beta", "Beta"),
    makeItem("cmd:gamma", "Gamma"),
  ];

  render(<QuickActionDialog items={items} recentItems={[]} onClose={onClose} {...overrides} />);

  return { onClose, items };
}

function activeOptionName(): string | null {
  const input = screen.getByRole("combobox");
  const id = input.getAttribute("aria-activedescendant");
  return id ? (document.getElementById(id)?.textContent ?? null) : null;
}

afterEach(() => {
  resetScrollLockManagerForTests();
  localStorage.clear();
});

describe("QuickActionDialog", () => {
  it("focuses the search field and highlights the first row on open", () => {
    renderBar();

    expect(screen.getByRole("combobox")).toHaveFocus();
    expect(activeOptionName()).toBe("Alpha");
  });

  it("lists every action by section before anything is typed, the last used ones first", async () => {
    const user = userEvent.setup();
    const run = vi.fn<() => void>();
    renderBar({
      recentItems: [makeItem("recent:cmd:beta", "Beta", { repeats: "cmd:beta", run })],
    });

    expect(screen.getAllByRole("group").map((group) => group.getAttribute("aria-label"))).toEqual([
      "Recent",
      "App",
    ]);
    expect(screen.getAllByRole("option")).toHaveLength(4);
    await user.keyboard("{Enter}");
    expect(run).toHaveBeenCalledOnce();
    expect(readRecentActionIds()).toEqual(["cmd:beta"]);
  });

  it("puts each row on one line, with its group, count or place at the end", () => {
    renderBar({ items: [makeItem("run:resize", "Resize", { section: "run", end: "Media" })] });

    expect(screen.getByRole("option")).toHaveTextContent("ResizeMedia");
  });

  it("moves the highlight with the arrow keys and wraps at both ends", async () => {
    const user = userEvent.setup();
    renderBar();

    await user.keyboard("{ArrowDown}");
    expect(activeOptionName()).toBe("Beta");

    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(activeOptionName()).toBe("Alpha");

    await user.keyboard("{ArrowUp}");
    expect(activeOptionName()).toBe("Gamma");
  });

  it("jumps to the ends with Home and End", async () => {
    const user = userEvent.setup();
    renderBar();

    await user.keyboard("{End}");
    expect(activeOptionName()).toBe("Gamma");

    await user.keyboard("{Home}");
    expect(activeOptionName()).toBe("Alpha");
  });

  it("skips disabled rows when navigating", async () => {
    const user = userEvent.setup();
    renderBar({
      items: [
        makeItem("run:alpha", "Alpha", { section: "run" }),
        makeItem("run:beta", "Beta", { section: "run", disabled: true }),
        makeItem("run:gamma", "Gamma", { section: "run" }),
      ],
    });

    await user.keyboard("{ArrowDown}");
    expect(activeOptionName()).toBe("Gamma");
  });

  it("runs the highlighted row on Enter, closing before the action fires", async () => {
    const user = userEvent.setup();
    const order: string[] = [];
    const beta = makeItem("cmd:beta", "Beta", { run: () => order.push("run") });
    const onClose = vi.fn<() => number>(() => order.push("close"));

    render(<QuickActionDialog items={[beta]} recentItems={[]} onClose={onClose} />);

    await user.keyboard("{Enter}");

    expect(order).toEqual(["close", "run"]);
  });

  it("records the run action so it leads the recent list next time", async () => {
    const user = userEvent.setup();
    renderBar();

    await user.keyboard("{ArrowDown}{Enter}");

    expect(readRecentActionIds()).toEqual(["cmd:beta"]);
  });

  it("records nothing and stays open for a disabled row", async () => {
    const user = userEvent.setup();
    const run = vi.fn<() => void>();
    const item = makeItem("run:alpha", "Alpha", { section: "run", disabled: true, run });
    const onClose = vi.fn<() => void>();

    render(<QuickActionDialog items={[item]} recentItems={[]} onClose={onClose} />);
    await user.keyboard("{Enter}");

    expect(run).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(readRecentActionIds()).toEqual([]);
  });

  it("ranks the matches in one list without headings", async () => {
    const user = userEvent.setup();
    renderBar({
      items: [
        makeItem("folder:C:\\Shots", "Shots", { section: "goTo" }),
        makeItem("cmd:alpha", "Alpha"),
      ],
    });

    await user.type(screen.getByRole("combobox"), "shot");

    expect(screen.getByRole("group", { name: "Results" })).toBeInTheDocument();
    expect(screen.queryByText("Go to")).not.toBeInTheDocument();
    expect(screen.getAllByRole("option")).toHaveLength(1);
  });

  it("resets the highlight to the first result when the query changes", async () => {
    const user = userEvent.setup();
    renderBar();

    await user.keyboard("{End}");
    expect(activeOptionName()).toBe("Gamma");

    await user.type(screen.getByRole("combobox"), "a");
    expect(activeOptionName()).toBe("Alpha");
  });

  it("reports no matches rather than an empty panel", async () => {
    const user = userEvent.setup();
    renderBar();

    await user.type(screen.getByRole("combobox"), "zzzz");

    expect(screen.getByText("No matches")).toBeInTheDocument();
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    expect(screen.getByRole("combobox")).not.toHaveAttribute("aria-activedescendant");
  });

  it("ends with a search of the files, which stands alone when nothing else matches", async () => {
    const user = userEvent.setup();
    const onSearchGallery = vi.fn<(query: string) => void>();
    const { onClose } = renderBar({ onSearchGallery });

    await user.type(screen.getByRole("combobox"), " sunset ");
    expect(screen.queryByText("No matches")).not.toBeInTheDocument();
    expect(activeOptionName()).toBe('Search files for "sunset"');
    await user.keyboard("{Enter}");

    expect(onClose).toHaveBeenCalledOnce();
    expect(onSearchGallery).toHaveBeenCalledWith("sunset");
    expect(readRecentActionIds()).toEqual([]);
  });

  it("runs a row on click", async () => {
    const user = userEvent.setup();
    const { items, onClose } = renderBar();

    await user.click(screen.getByText("Gamma"));

    expect(items[2].run).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("holds a scroll lock while it is open", () => {
    renderBar();
    expect(document.documentElement).toHaveClass("quick-action-open");
  });

  it("keeps the highlight on the keyboard's row while the pointer rests elsewhere", async () => {
    const user = userEvent.setup();
    renderBar();

    // A stationary pointer replays mousemove when the element under it changes.
    const gamma = screen.getByText("Gamma").closest('[role="option"]')!;
    fireEvent.mouseMove(gamma, { clientX: 40, clientY: 80 });
    expect(activeOptionName()).toBe("Gamma");

    await user.keyboard("{ArrowDown}");
    expect(activeOptionName()).toBe("Alpha");

    fireEvent.mouseMove(gamma, { clientX: 40, clientY: 80 });
    expect(activeOptionName()).toBe("Alpha");

    // A genuine move does claim it.
    fireEvent.mouseMove(gamma, { clientX: 41, clientY: 80 });
    expect(activeOptionName()).toBe("Gamma");
  });

  it("marks exactly one row aria-selected", async () => {
    const user = userEvent.setup();
    renderBar();

    await user.keyboard("{ArrowDown}");

    const selected = screen
      .getAllByRole("option")
      .filter((row) => row.getAttribute("aria-selected") === "true");
    expect(selected).toHaveLength(1);
    expect(selected[0]).toHaveTextContent("Beta");
  });

  it("ignores a hover on a job that cannot run", () => {
    renderBar({
      items: [
        makeItem("run:alpha", "Alpha", { section: "run" }),
        makeItem("run:beta", "Beta", { section: "run", disabled: true }),
      ],
    });

    fireEvent.mouseMove(screen.getByText("Beta").closest('[role="option"]')!, {
      clientX: 10,
      clientY: 10,
    });

    expect(activeOptionName()).toBe("Alpha");
  });

  it("offers direct navigation when an absolute folder path is pasted", async () => {
    const user = userEvent.setup();
    const onNavigateFolder = vi.fn<(path: string) => void>();
    const { onClose } = renderBar({ onNavigateFolder });

    await user.type(screen.getByRole("combobox"), '"D:\\Datasets\\portraits"');
    const option = screen.getByRole("option", { name: /Open folder: portraits/ });
    expect(option).toHaveTextContent("D:\\Datasets\\portraits");

    await user.keyboard("{Enter}");

    expect(onNavigateFolder).toHaveBeenCalledWith("D:\\Datasets\\portraits");
    expect(onClose).toHaveBeenCalledOnce();
  });
});
