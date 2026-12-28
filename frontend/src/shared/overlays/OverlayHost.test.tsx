import { StrictMode, useState } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";
import { EXIT_FALLBACK_MS } from "@/shared/lib/motion";
import { DialogShell } from "@/shared/ui/DialogShell";
import { OverlayHost } from "./OverlayHost";
import {
  overlays,
  useHasOpenOverlay,
  useOverlayEntries,
  type OverlayComponentProps,
} from "./overlayStore";

interface NoteDialogProps extends OverlayComponentProps {
  heading: string;
  body?: string;
}

function NoteDialog({ heading, body = "", onClose }: NoteDialogProps) {
  return (
    <DialogShell block="dialog" label={heading} onClose={onClose}>
      <h2>{heading}</h2>
      {body && <p>{body}</p>}
      <button type="button" onClick={onClose}>
        Done
      </button>
    </DialogShell>
  );
}

interface GuardedExitDialogProps extends OverlayComponentProps {
  onFirstClose?: () => void;
}

function GuardedExitDialog({ onClose, onFirstClose }: GuardedExitDialogProps) {
  const [refusedOnce, setRefusedOnce] = useState(false);
  const [closing, setClosing] = useState(false);

  const requestClose = () => {
    if (!refusedOnce) {
      setRefusedOnce(true);
      onFirstClose?.();
      return;
    }
    setClosing(true);
  };

  return (
    <DialogShell
      block="dialog"
      label="Guarded overlay"
      onClose={requestClose}
      closing={closing}
      onExited={onClose}
    >
      <p>{refusedOnce ? "Confirm close" : "Unsaved state"}</p>
      <button type="button" onClick={requestClose}>
        Close
      </button>
    </DialogShell>
  );
}

function OverlayStatusProbe() {
  const open = useHasOpenOverlay();
  const count = useOverlayEntries().length;
  return <output data-testid="overlay-status">{`${open}:${count}`}</output>;
}

describe("OverlayHost and overlays store", () => {
  it("opens, updates, stacks, and closes dialogs imperatively", async () => {
    const user = userEvent.setup();
    const onAfterClose = vi.fn<() => void>();

    render(
      <StrictMode>
        <OverlayStatusProbe />
        <OverlayHost />
      </StrictMode>,
    );

    expect(screen.getByTestId("overlay-status")).toHaveTextContent("false:0");

    let handle!: ReturnType<typeof overlays.open<NoteDialogProps>>;
    act(() => {
      handle = overlays.open(
        NoteDialog,
        { heading: "First dialog", body: "Initial" },
        { onClose: onAfterClose },
      );
    });

    expect(screen.getByTestId("overlay-status")).toHaveTextContent("true:1");
    expect(screen.getByRole("dialog", { name: "First dialog" })).toBeInTheDocument();
    expect(screen.getByText("Initial")).toBeInTheDocument();

    act(() => {
      handle.update({ body: "Updated body" });
    });
    expect(screen.getByText("Updated body")).toBeInTheDocument();

    act(() => {
      overlays.open(NoteDialog, { heading: "Second dialog" });
    });
    expect(screen.getByTestId("overlay-status")).toHaveTextContent("true:2");

    act(() => {
      overlays.closeTop();
    });
    expect(screen.queryByRole("dialog", { name: "Second dialog" })).not.toBeInTheDocument();
    expect(screen.getByTestId("overlay-status")).toHaveTextContent("true:1");

    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog", { name: "First dialog" })).not.toBeInTheDocument();
    expect(onAfterClose).toHaveBeenCalledOnce();
    expect(screen.getByTestId("overlay-status")).toHaveTextContent("false:0");
  });

  it("deduplicates singleton overlays opened with the same key", () => {
    render(
      <StrictMode>
        <OverlayStatusProbe />
        <OverlayHost />
      </StrictMode>,
    );

    act(() => {
      overlays.open(NoteDialog, { heading: "Singleton", body: "First" }, { key: "one" });
      overlays.open(NoteDialog, { heading: "Singleton", body: "Second" }, { key: "one" });
    });

    expect(screen.getByTestId("overlay-status")).toHaveTextContent("true:1");
    expect(screen.getByText("Second")).toBeInTheDocument();

    act(() => {
      overlays.clear();
    });
    expect(screen.getByTestId("overlay-status")).toHaveTextContent("false:0");
  });

  it("preserves DialogShell StrictMode focus, second Escape, and exit fallback timer", () => {
    vi.useFakeTimers();
    const onFirstClose = vi.fn<() => void>();

    try {
      render(
        <StrictMode>
          <OverlayHost />
        </StrictMode>,
      );

      act(() => {
        overlays.open(GuardedExitDialog, { onFirstClose });
      });

      const dialog = screen.getByRole("dialog", { name: "Guarded overlay" });
      expect(dialog).toHaveFocus();

      // First Escape is refused by the dialog; it stays open.
      fireEvent(dialog, new Event("cancel", { cancelable: true }));
      expect(onFirstClose).toHaveBeenCalledOnce();
      expect(screen.getByText("Confirm close")).toBeInTheDocument();
      expect(screen.getByRole("dialog", { name: "Guarded overlay" })).toBeInTheDocument();

      // Second Escape triggers closing; fallback timer completes exit when no CSS animation runs.
      fireEvent(dialog, new Event("cancel", { cancelable: true }));
      act(() => {
        vi.advanceTimersByTime(EXIT_FALLBACK_MS);
      });
      expect(screen.queryByRole("dialog", { name: "Guarded overlay" })).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});
