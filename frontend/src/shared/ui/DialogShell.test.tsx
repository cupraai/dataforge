import { StrictMode, useRef } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { resetScrollLockManagerForTests } from "@/shared/hooks/scrollLockManager";
import { DialogShell } from "./DialogShell";

// Under StrictMode like the app, whose double effects surface focus bugs.
function renderShell(props: Partial<Parameters<typeof DialogShell>[0]> = {}) {
  const onClose = props.onClose ?? vi.fn<() => void>();

  const result = render(
    <StrictMode>
      <DialogShell block="test-dialog" label="Test dialog" {...props} onClose={onClose}>
        <button type="button">Inside</button>
      </DialogShell>
    </StrictMode>,
  );

  return { ...result, onClose };
}

/** A focusable element outside the overlay, standing in for the opener. */
function mountTrigger(): HTMLButtonElement {
  const trigger = document.createElement("button");
  document.body.append(trigger);
  trigger.focus();
  return trigger;
}

describe("DialogShell", () => {
  afterEach(() => {
    resetScrollLockManagerForTests();
  });

  it("keeps the backdrop outside the content panel and out of the tab order", () => {
    renderShell({ backdropLabel: "Close test dialog" });

    // Inside the dialog the backdrop would be announced as content.
    const backdrop = screen.getByLabelText("Close test dialog", { exact: true });
    expect(backdrop).toHaveAttribute("tabindex", "-1");
    expect(
      within(screen.getByRole("dialog").querySelector(".dialog-panel") as HTMLElement).queryByRole(
        "button",
        { name: "Close test dialog" },
      ),
    ).toBeNull();
  });

  it("focuses the panel on open", () => {
    renderShell();
    expect(screen.getByRole("dialog")).toHaveFocus();
  });

  it("focuses initialFocusRef instead of the panel when given", () => {
    function WithField() {
      const inputRef = useRef<HTMLInputElement>(null);
      return (
        <DialogShell
          block="test-dialog"
          label="Test dialog"
          onClose={vi.fn<() => void>()}
          initialFocusRef={inputRef}
        >
          <input ref={inputRef} aria-label="Name" />
        </DialogShell>
      );
    }

    render(
      <StrictMode>
        <WithField />
      </StrictMode>,
    );
    expect(screen.getByLabelText("Name")).toHaveFocus();
  });

  it("sends reverse Tab from the panel to its last enabled control, not out to the page", async () => {
    // jsdom lays nothing out, so without a box every control would count as hidden.
    vi.spyOn(Element.prototype, "getClientRects").mockReturnValue({
      length: 1,
    } as unknown as DOMRectList);
    const trigger = mountTrigger();
    const user = userEvent.setup();
    render(
      <StrictMode>
        <DialogShell block="test-dialog" label="Test dialog" onClose={vi.fn<() => void>()}>
          <button type="button">First</button>
          <button type="button">Last enabled</button>
          <button type="button" disabled>
            Disabled
          </button>
        </DialogShell>
      </StrictMode>,
    );
    expect(screen.getByRole("dialog")).toHaveFocus();

    await user.tab({ shift: true });

    expect(screen.getByRole("button", { name: "Last enabled" })).toHaveFocus();
    trigger.remove();
  });

  it("returns focus to the control focused before it was suspended", async () => {
    const tree = (suspended: boolean) => (
      <StrictMode>
        <DialogShell
          block="test-dialog"
          label="Test dialog"
          onClose={vi.fn<() => void>()}
          suspended={suspended}
        >
          <button type="button">First</button>
          <button type="button">Second</button>
        </DialogShell>
      </StrictMode>
    );
    const { rerender } = render(tree(false));
    const second = screen.getByRole("button", { name: "Second" });
    act(() => second.focus());

    rerender(tree(true));
    // A dialog stacked above took focus and has gone, leaving it on the page.
    act(() => second.blur());
    rerender(tree(false));

    await waitFor(() => expect(second).toHaveFocus());
  });

  it("keeps the deepest dialog on top when nested dialogs mount together", async () => {
    render(
      <StrictMode>
        <DialogShell block="parent-dialog" label="Parent" onClose={() => {}}>
          <DialogShell block="child-dialog" label="Child" onClose={() => {}}>
            <DialogShell block="grandchild-dialog" label="Grandchild" onClose={() => {}}>
              <button type="button">Inside</button>
            </DialogShell>
          </DialogShell>
        </DialogShell>
      </StrictMode>,
    );

    await waitFor(() => expect(screen.getByRole("dialog", { name: "Grandchild" })).toHaveFocus());
  });

  it("returns focus to the trigger on close", async () => {
    const trigger = mountTrigger();
    const { unmount } = renderShell();
    expect(trigger).not.toHaveFocus();

    unmount();
    await waitFor(() => expect(trigger).toHaveFocus());

    trigger.remove();
  });

  it("leaves focus alone when a successor overlay claims it in the same commit", async () => {
    const trigger = mountTrigger();

    function Swapping({ second }: { second: boolean }) {
      return second ? (
        <DialogShell block="second-dialog" label="Second" onClose={vi.fn<() => void>()}>
          <button type="button">Second body</button>
        </DialogShell>
      ) : (
        <DialogShell block="first-dialog" label="First" onClose={vi.fn<() => void>()}>
          <button type="button">First body</button>
        </DialogShell>
      );
    }

    const { rerender } = render(
      <StrictMode>
        <Swapping second={false} />
      </StrictMode>,
    );
    rerender(
      <StrictMode>
        <Swapping second={true} />
      </StrictMode>,
    );

    // The hand-off must win while the overlay stays open.
    const second = screen.getByRole("dialog", { name: "Second" });
    await waitFor(() => expect(second).toHaveFocus());
    expect(trigger).not.toHaveFocus();

    trigger.remove();
  });

  it("stops dismissing while suspended and marks the panel inert", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn<() => void>();
    renderShell({ onClose, suspended: true, backdropLabel: "Close test dialog" });

    // `hidden: true` because the panel is suspended out of the tree.
    const panel = screen.getByRole("dialog", { hidden: true });
    expect(panel).toHaveAttribute("aria-hidden", "true");
    expect(panel).not.toHaveAttribute("aria-modal");

    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();

    const backdrop = screen.getByLabelText("Close test dialog", { exact: true });
    expect(backdrop).toBeDisabled();
  });

  it("stops dismissing while busy", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn<() => void>();
    renderShell({ onClose, busy: true });

    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("stays open however often Escape is pressed when it does not close on it", async () => {
    const user = userEvent.setup();
    const { onClose } = renderShell({ escape: "none" });
    const dialog = screen.getByRole<HTMLDialogElement>("dialog");

    await user.keyboard("{Escape}{Escape}{Escape}");

    expect(dialog.open).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("opens again when the browser closes it although the close was refused", async () => {
    mountTrigger();
    const user = userEvent.setup();
    const { onClose } = renderShell();
    const dialog = screen.getByRole<HTMLDialogElement>("dialog");
    await user.click(screen.getByRole("button", { name: "Inside" }));

    await user.keyboard("{Escape}{Escape}");

    expect(onClose).toHaveBeenCalledTimes(2);
    expect(dialog.open).toBe(true);
    expect(screen.getByRole("button", { name: "Inside" })).toHaveFocus();
  });

  it("returns focus to the field a failed submit had disabled", async () => {
    function Form({ busy }: { busy: boolean }) {
      return (
        <DialogShell
          block="test-dialog"
          label="Test dialog"
          onClose={vi.fn<() => void>()}
          busy={busy}
        >
          <input aria-label="Name" disabled={busy} />
        </DialogShell>
      );
    }
    const { rerender } = render(<Form busy={false} />);
    screen.getByLabelText("Name").focus();

    rerender(<Form busy />);
    // A browser moves the focus out of a control that becomes disabled; jsdom keeps it there.
    screen.getByLabelText("Name").blur();
    rerender(<Form busy={false} />);

    await waitFor(() => expect(screen.getByLabelText("Name")).toHaveFocus());
  });

  it("closes on Escape and on a backdrop click", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn<() => void>();
    renderShell({ onClose, backdropLabel: "Close test dialog" });

    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);

    await user.click(screen.getByLabelText("Close test dialog", { exact: true }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("does not let an editor overlay's Escape reach the overlay beneath it", async () => {
    const user = userEvent.setup();
    const onCloseParent = vi.fn<() => void>();
    const onCloseChild = vi.fn<() => void>();

    render(
      <StrictMode>
        <DialogShell block="parent-dialog" label="Parent" onClose={onCloseParent}>
          <button type="button">Parent body</button>
        </DialogShell>
        <DialogShell block="child-editor" label="Child" onClose={onCloseChild} escape="editor">
          <button type="button">Child body</button>
        </DialogShell>
      </StrictMode>,
    );

    await user.keyboard("{Escape}");

    // Native cancellation belongs to the top dialog, without suspending its parent.
    expect(onCloseChild).toHaveBeenCalledTimes(1);
    expect(onCloseParent).not.toHaveBeenCalled();
  });

  it("renders a native dialog carrying its aria-controls id", () => {
    renderShell({ panelId: "test-dialog-panel" });

    const panel = screen.getByRole("dialog");
    expect(panel.tagName).toBe("DIALOG");
    expect(panel).toHaveAttribute("id", "test-dialog-panel");
  });

  it("swaps the entrance for the exit animation while closing", () => {
    const { rerender } = renderShell({ backdropLabel: "Close test dialog" });
    expect(screen.getByRole("dialog").querySelector(".dialog-panel")).toHaveClass(
      "dialog-panel--enter",
    );

    rerender(
      <StrictMode>
        <DialogShell
          block="test-dialog"
          label="Test dialog"
          onClose={vi.fn<() => void>()}
          backdropLabel="Close test dialog"
          closing
        >
          <button type="button">Inside</button>
        </DialogShell>
      </StrictMode>,
    );

    const panel = screen.getByRole("dialog").querySelector(".dialog-panel");
    expect(panel).toHaveClass("dialog-panel--exit");
    // Never both at once, or the two animations would race on one element.
    expect(panel).not.toHaveClass("dialog-panel--enter");
    expect(screen.getByLabelText("Close test dialog", { exact: true })).toHaveClass(
      "dialog-backdrop--exit",
    );
  });

  it("cannot be dismissed again while closing", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn<() => void>();
    renderShell({ onClose, closing: true, backdropLabel: "Close test dialog" });

    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Close test dialog", { exact: true })).toBeDisabled();
  });

  it("reports the exit only when the panel's own animation ends", () => {
    const onExited = vi.fn<() => void>();
    render(
      <StrictMode>
        <DialogShell
          block="test-dialog"
          label="Test dialog"
          onClose={vi.fn<() => void>()}
          closing
          onExited={onExited}
        >
          <button type="button">Inside</button>
        </DialogShell>
      </StrictMode>,
    );

    // A child's own animation must not unmount the overlay.
    fireEvent.animationEnd(screen.getByRole("button", { name: "Inside" }));
    expect(onExited).not.toHaveBeenCalled();

    fireEvent.animationEnd(
      screen.getByRole("dialog").querySelector(".dialog-panel") as HTMLElement,
    );
    expect(onExited).toHaveBeenCalledTimes(1);
  });

  it("still exits when the animation never ends", () => {
    vi.useFakeTimers();
    try {
      const onExited = vi.fn<() => void>();
      render(
        <StrictMode>
          <DialogShell
            block="test-dialog"
            label="Test dialog"
            onClose={vi.fn<() => void>()}
            closing
            onExited={onExited}
          >
            <button type="button">Inside</button>
          </DialogShell>
        </StrictMode>,
      );

      // A hidden tab never fires `animationend`; this backstop releases the lock.
      expect(onExited).not.toHaveBeenCalled();
      vi.advanceTimersByTime(400);
      expect(onExited).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("ignores animation ends when it is not closing", () => {
    const onExited = vi.fn<() => void>();
    renderShell({ onExited });

    fireEvent.animationEnd(
      screen.getByRole("dialog").querySelector(".dialog-panel") as HTMLElement,
    );
    expect(onExited).not.toHaveBeenCalled();
  });

  it("skips the enter animation when the caller has its own", () => {
    const { rerender } = renderShell();
    expect(screen.getByRole("dialog").querySelector(".dialog-panel")).toHaveClass(
      "dialog-panel--enter",
    );

    rerender(
      <StrictMode>
        <DialogShell
          block="test-dialog"
          label="Test dialog"
          onClose={vi.fn<() => void>()}
          enterAnimation="none"
        >
          <button type="button">Inside</button>
        </DialogShell>
      </StrictMode>,
    );
    expect(screen.getByRole("dialog").querySelector(".dialog-panel")).not.toHaveClass(
      "dialog-panel--enter",
    );
  });
});
