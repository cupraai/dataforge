import { StrictMode } from "react";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vite-plus/test";
import { OverlayHost } from "@/shared/overlays/OverlayHost";
import { useHasOpenOverlay, useOverlayEntries } from "@/shared/overlays/overlayStore";
import { openShortcutsDialog } from "./openShortcutsDialog";

function OverlayStatusProbe() {
  const open = useHasOpenOverlay();
  const count = useOverlayEntries().length;
  return <output data-testid="overlay-status">{`${open}:${count}`}</output>;
}

describe("openShortcutsDialog pilot", () => {
  it("opens lazily inside OverlayHost, deduplicates by key, and closes on Escape", async () => {
    const user = userEvent.setup();

    render(
      <StrictMode>
        <OverlayStatusProbe />
        <OverlayHost />
      </StrictMode>,
    );

    act(() => {
      openShortcutsDialog();
    });

    const dialog = await screen.findByRole("dialog", { name: "Keyboard shortcuts" });
    expect(within(dialog).getByRole("region", { name: "Anywhere" })).toBeInTheDocument();
    expect(screen.getByTestId("overlay-status")).toHaveTextContent("true:1");

    // Re-opening reuses the singleton key instead of stacking a second dialog.
    act(() => {
      openShortcutsDialog();
    });
    expect(screen.getByTestId("overlay-status")).toHaveTextContent("true:1");

    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Keyboard shortcuts" })).not.toBeInTheDocument(),
    );
    expect(screen.getByTestId("overlay-status")).toHaveTextContent("false:0");
  });
});
