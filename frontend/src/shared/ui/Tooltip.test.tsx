import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi, afterEach } from "vite-plus/test";
import { ariaKeyShortcuts, SHORTCUTS } from "@/shared/lib/shortcuts";
import { Tooltip } from "./Tooltip";

describe("Tooltip", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows tooltip below the trigger after the hover delay", async () => {
    vi.useFakeTimers();

    render(
      <Tooltip content="Missing caption">
        <button type="button">Filter</button>
      </Tooltip>,
    );

    const button = screen.getByRole("button", { name: "Filter" });
    expect(screen.queryByRole("tooltip")).toBeNull();

    fireEvent.mouseEnter(button.parentElement!);

    await act(async () => {
      vi.advanceTimersByTime(400);
    });

    expect(screen.getByRole("tooltip")).toHaveTextContent("Missing caption");
  });

  it("points at the trigger, past a tooltip wrapped directly around it", () => {
    // The wrappers draw no box, so only the trigger has a rectangle to anchor to.
    vi.spyOn(HTMLButtonElement.prototype, "getBoundingClientRect").mockReturnValue(
      DOMRect.fromRect({ x: 100, y: 50, width: 40, height: 20 }),
    );
    render(
      <Tooltip content="Copied!" open>
        <Tooltip content="Copy">
          <button type="button">Copy</button>
        </Tooltip>
      </Tooltip>,
    );

    // Below the trigger's bottom edge (50 + 20) by the 8px offset.
    expect(screen.getByRole("tooltip").style.top).toBe("78px");
  });

  it("does not duplicate aria-describedby when tooltip content matches aria-label", async () => {
    vi.useFakeTimers();

    render(
      <Tooltip content="5 folders">
        <span aria-label="5 folders">5</span>
      </Tooltip>,
    );

    const stat = screen.getByLabelText("5 folders");

    fireEvent.mouseEnter(stat.parentElement!);

    await act(async () => {
      vi.advanceTimersByTime(400);
    });

    expect(stat).not.toHaveAttribute("aria-describedby");
  });

  it("can be forced open without waiting for hover", () => {
    render(
      <Tooltip content="Copied!" open>
        <button type="button">Copy</button>
      </Tooltip>,
    );

    expect(screen.getByRole("tooltip")).toHaveTextContent("Copied!");
  });

  it("draws a shortcut after the content and announces it on the trigger", () => {
    render(
      <Tooltip content="Settings" shortcut={SHORTCUTS.settings} open>
        <button type="button">Settings</button>
      </Tooltip>,
    );

    expect(screen.getByRole("button", { name: "Settings" })).toHaveAttribute(
      "aria-keyshortcuts",
      ariaKeyShortcuts(SHORTCUTS.settings),
    );
    const bubble = screen.getByRole("tooltip");
    expect(bubble).toHaveTextContent(/^Settings/);
    expect(bubble.querySelector("kbd")).toBeInTheDocument();
  });

  it("keeps a key the trigger already announces", () => {
    render(
      <Tooltip content="Settings" shortcut={SHORTCUTS.settings}>
        <button type="button" aria-keyshortcuts="F10">
          Settings
        </button>
      </Tooltip>,
    );

    expect(screen.getByRole("button", { name: "Settings" })).toHaveAttribute(
      "aria-keyshortcuts",
      "F10",
    );
  });

  it("shows a whenTruncated bubble only while the trigger cuts its text off", async () => {
    vi.useFakeTimers();

    render(
      <Tooltip content="holiday_beach_sunset_final.png" whenTruncated>
        <span>holiday_beach_sunset_final.png</span>
      </Tooltip>,
    );

    const name = screen.getByText("holiday_beach_sunset_final.png");
    const hover = async () => {
      fireEvent.mouseEnter(name.parentElement!);
      await act(async () => {
        vi.advanceTimersByTime(400);
      });
    };

    await hover();
    expect(screen.queryByRole("tooltip")).toBeNull();

    fireEvent.mouseLeave(name.parentElement!);
    Object.defineProperty(name, "scrollWidth", { configurable: true, value: 180 });
    Object.defineProperty(name, "clientWidth", { configurable: true, value: 120 });
    await hover();

    expect(screen.getByRole("tooltip")).toHaveTextContent("holiday_beach_sunset_final.png");
  });

  it("hides on click so it does not sit over the control it just activated", async () => {
    vi.useFakeTimers();

    render(
      <Tooltip content="Display mode: Large">
        <button type="button">Display mode</button>
      </Tooltip>,
    );

    const button = screen.getByRole("button", { name: "Display mode" });
    fireEvent.mouseEnter(button.parentElement!);

    await act(async () => {
      vi.advanceTimersByTime(400);
    });

    expect(screen.getByRole("tooltip")).toBeInTheDocument();

    fireEvent.click(button);

    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("cancels a pending show when the trigger is clicked before the delay", async () => {
    vi.useFakeTimers();

    render(
      <Tooltip content="Filter by media type, caption status and duplicates">
        <button type="button">Filter media</button>
      </Tooltip>,
    );

    const button = screen.getByRole("button", { name: "Filter media" });
    fireEvent.mouseEnter(button.parentElement!);
    fireEvent.click(button);

    await act(async () => {
      vi.advanceTimersByTime(400);
    });

    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("stays visible when forced open even after a click", () => {
    render(
      <Tooltip content="Copied!" open>
        <button type="button">Copy</button>
      </Tooltip>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Copy" }));

    expect(screen.getByRole("tooltip")).toHaveTextContent("Copied!");
  });

  it("hides while the trigger is expanded, then stays hidden after it collapses", async () => {
    vi.useFakeTimers();

    const { rerender } = render(
      <Tooltip content="Automation jobs">
        <button type="button" aria-expanded={false}>
          Open automation jobs
        </button>
      </Tooltip>,
    );

    const wrapper = screen.getByRole("button", { name: "Open automation jobs" }).parentElement!;
    fireEvent.mouseEnter(wrapper);

    await act(async () => {
      vi.advanceTimersByTime(400);
    });

    expect(screen.getByRole("tooltip")).toBeInTheDocument();

    rerender(
      <Tooltip content="Automation jobs">
        <button type="button" aria-expanded={true}>
          Open automation jobs
        </button>
      </Tooltip>,
    );

    expect(screen.queryByRole("tooltip")).toBeNull();

    rerender(
      <Tooltip content="Automation jobs">
        <button type="button" aria-expanded={false}>
          Open automation jobs
        </button>
      </Tooltip>,
    );

    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("steps aside for a nested trigger and comes back when the pointer returns", async () => {
    vi.useFakeTimers();

    render(
      <Tooltip content="photo.png">
        <div>
          <span>Card title</span>
          <Tooltip content="sea, sky">
            <span>+2 more</span>
          </Tooltip>
        </div>
      </Tooltip>,
    );
    const title = screen.getByText("Card title");
    const more = screen.getByText("+2 more");
    const settle = () =>
      act(async () => {
        vi.advanceTimersByTime(400);
      });

    // Moves as a browser reports them: each over/out names where the pointer came from.
    fireEvent.mouseOver(title, { relatedTarget: document.body });
    await settle();
    expect(screen.getByRole("tooltip")).toHaveTextContent("photo.png");

    fireEvent.mouseOut(title, { relatedTarget: more });
    fireEvent.mouseOver(more, { relatedTarget: title });
    await settle();
    expect(screen.getAllByRole("tooltip")).toHaveLength(1);
    expect(screen.getByRole("tooltip")).toHaveTextContent("sea, sky");

    // Still inside the outer trigger, so no new mouseenter: only the mouseover can bring it back.
    fireEvent.mouseOut(more, { relatedTarget: title });
    fireEvent.mouseOver(title, { relatedTarget: more });
    await settle();
    expect(screen.getAllByRole("tooltip")).toHaveLength(1);
    expect(screen.getByRole("tooltip")).toHaveTextContent("photo.png");
  });

  it("hides a focused trigger's tooltip when another one opens on hover", async () => {
    vi.useFakeTimers();

    render(
      <>
        <Tooltip content="Rename folder">
          <button type="button">Rename</button>
        </Tooltip>
        <Tooltip content="Delete folder">
          <button type="button">Delete</button>
        </Tooltip>
      </>,
    );

    fireEvent.focus(screen.getByRole("button", { name: "Rename" }));
    await act(async () => {
      vi.advanceTimersByTime(400);
    });

    fireEvent.mouseEnter(screen.getByRole("button", { name: "Delete" }).parentElement!);
    await act(async () => {
      vi.advanceTimersByTime(400);
    });

    expect(screen.getAllByRole("tooltip")).toHaveLength(1);
    expect(screen.getByRole("tooltip")).toHaveTextContent("Delete folder");
  });

  it("does not bring a superseded tooltip back when the newer one closes", async () => {
    vi.useFakeTimers();

    render(
      <>
        <Tooltip content="Rename folder">
          <button type="button">Rename</button>
        </Tooltip>
        <Tooltip content="Delete folder">
          <button type="button">Delete</button>
        </Tooltip>
      </>,
    );

    fireEvent.focus(screen.getByRole("button", { name: "Rename" }));
    await act(async () => {
      vi.advanceTimersByTime(400);
    });
    const deleteWrapper = screen.getByRole("button", { name: "Delete" }).parentElement!;
    fireEvent.mouseEnter(deleteWrapper);
    await act(async () => {
      vi.advanceTimersByTime(400);
    });
    fireEvent.mouseLeave(deleteWrapper);
    await act(async () => {
      vi.advanceTimersByTime(400);
    });

    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("hides a forced-open tooltip when another one opens on hover", async () => {
    vi.useFakeTimers();

    render(
      <>
        <Tooltip content="Copied!" open>
          <button type="button">Copy</button>
        </Tooltip>
        <Tooltip content="Open in explorer">
          <button type="button">Reveal</button>
        </Tooltip>
      </>,
    );

    fireEvent.mouseEnter(screen.getByRole("button", { name: "Reveal" }).parentElement!);
    await act(async () => {
      vi.advanceTimersByTime(400);
    });

    expect(screen.getAllByRole("tooltip")).toHaveLength(1);
    expect(screen.getByRole("tooltip")).toHaveTextContent("Open in explorer");
  });

  it("shows tooltips for disabled controls via the wrapper", async () => {
    vi.useFakeTimers();

    render(
      <Tooltip content="No backup available">
        <button type="button" disabled>
          Restore
        </button>
      </Tooltip>,
    );

    const wrapper = screen.getByRole("button", { name: "Restore" }).parentElement;

    fireEvent.mouseEnter(wrapper!);

    await act(async () => {
      vi.advanceTimersByTime(400);
    });

    expect(screen.getByRole("tooltip")).toHaveTextContent("No backup available");
  });
});

describe("Tooltip on scroll", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function renderInScroller(props: { open?: boolean } = {}) {
    render(
      <div data-testid="scroller">
        <Tooltip content="Full name" {...props}>
          <button type="button">Card</button>
        </Tooltip>
      </div>,
    );
    return screen.getByRole("button", { name: "Card" });
  }

  // Scroll does not bubble; any scroller in the page must still reach the bubble.
  const scrollSomething = () => {
    act(() => {
      fireEvent.scroll(screen.getByTestId("scroller"));
    });
  };

  it("closes a hover bubble when anything scrolls, rather than chasing its trigger", () => {
    vi.useFakeTimers();
    const button = renderInScroller();
    fireEvent.mouseEnter(button.parentElement!);
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(screen.getByRole("tooltip")).toBeInTheDocument();

    scrollSomething();

    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("cancels a hover bubble still waiting for its delay", () => {
    vi.useFakeTimers();
    const button = renderInScroller();
    fireEvent.mouseEnter(button.parentElement!);
    act(() => {
      vi.advanceTimersByTime(200);
    });

    scrollSomething();
    act(() => {
      vi.advanceTimersByTime(400);
    });

    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  // Focusing an off-screen control scrolls it into view; that must not cancel its bubble.
  it("keeps a focus bubble through scroll", () => {
    vi.useFakeTimers();
    const button = renderInScroller();
    act(() => button.focus());
    scrollSomething();
    act(() => {
      vi.advanceTimersByTime(400);
    });

    expect(screen.getByRole("tooltip")).toBeInTheDocument();
  });

  it("keeps a forced-open bubble through scroll", () => {
    renderInScroller({ open: true });

    scrollSomething();

    expect(screen.getByRole("tooltip")).toBeInTheDocument();
  });

  it("stops watching scroll once the hover ends", () => {
    vi.useFakeTimers();
    const remove = vi.spyOn(document, "removeEventListener");
    const button = renderInScroller();
    fireEvent.mouseEnter(button.parentElement!);
    fireEvent.mouseLeave(button.parentElement!);

    expect(remove).toHaveBeenCalledWith("scroll", expect.any(Function), { capture: true });
    remove.mockRestore();
  });
});
