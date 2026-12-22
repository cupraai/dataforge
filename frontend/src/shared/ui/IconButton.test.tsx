import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { iconTrash2 } from "@/shared/icons";
import { SHORTCUTS } from "@/shared/lib/shortcuts";
import { IconButton } from "./IconButton";

describe("IconButton", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("is named by its label and shows it as a tooltip", () => {
    vi.useFakeTimers();
    render(<IconButton icon={iconTrash2} label="Delete file" />);

    const button = screen.getByRole("button", { name: "Delete file" });
    fireEvent.mouseEnter(button.parentElement!);
    act(() => {
      vi.advanceTimersByTime(1000);
    });

    expect(screen.getByRole("tooltip")).toHaveTextContent("Delete file");
    // The bubble repeats the name, so it is not announced a second time.
    expect(button).not.toHaveAttribute("aria-describedby");
  });

  it("describes itself with a tooltip that says more than the name", () => {
    vi.useFakeTimers();
    render(<IconButton icon={iconTrash2} label="Delete clip.mp4" tooltip="Delete file" />);

    const button = screen.getByRole("button", { name: "Delete clip.mp4" });
    fireEvent.mouseEnter(button.parentElement!);
    act(() => {
      vi.advanceTimersByTime(1000);
    });

    expect(button).toHaveAccessibleDescription("Delete file");
  });

  it("renders the bare button when the tooltip is turned off", () => {
    const { container } = render(<IconButton icon={iconTrash2} label="Close" tooltip={false} />);

    expect(container.firstElementChild?.tagName).toBe("BUTTON");
  });

  it("names its shortcut and reports pressed and busy states", () => {
    render(
      <IconButton
        icon={iconTrash2}
        label="Undo stroke"
        shortcut={SHORTCUTS.fillUndoStroke}
        pressed
        busy
      />,
    );

    const button = screen.getByRole("button", { name: "Undo stroke" });
    expect(button).toHaveAttribute("aria-keyshortcuts");
    expect(button).toHaveAttribute("aria-pressed", "true");
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(button).toBeDisabled();
  });

  it("confirms a copy with its icon, colour and an open tooltip", () => {
    const { rerender } = render(<IconButton icon={iconTrash2} label="Copied!" feedback="copied" />);

    const button = screen.getByRole("button", { name: "Copied!" });
    expect(button).toHaveClass("icon-button--copied");
    expect(button.querySelector(".lucide-check")).not.toBeNull();
    expect(screen.getByRole("tooltip")).toHaveTextContent("Copied!");

    rerender(<IconButton icon={iconTrash2} label="Failed!" feedback="error" />);

    expect(screen.getByRole("button", { name: "Failed!" })).toHaveClass("icon-button--error");
    expect(screen.getByRole("tooltip")).toHaveTextContent("Failed!");
  });

  it("shows a corner count badge when badge is greater than zero", () => {
    const { container, rerender } = render(
      <IconButton icon={iconTrash2} label="Activity" tooltip={false} badge={0} />,
    );
    expect(container.querySelector(".icon-button__badge")).toBeNull();

    rerender(<IconButton icon={iconTrash2} label="Activity" tooltip={false} badge={120} />);
    const badge = container.querySelector(".icon-button__badge");
    expect(badge).toHaveTextContent("99+");
    expect(badge).toHaveAttribute("aria-hidden", "true");
  });
});
