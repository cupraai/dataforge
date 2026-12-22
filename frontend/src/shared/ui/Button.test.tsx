import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";
import { iconChevronDown, iconPlus } from "@/shared/icons";
import { SHORTCUTS } from "@/shared/lib/shortcuts";
import { Button } from "./Button";

describe("Button", () => {
  it("disables itself and swaps in the busy label while busy", () => {
    render(
      <Button icon={iconPlus} busy busyLabel="Saving...">
        Save
      </Button>,
    );

    const button = screen.getByRole("button", { name: "Saving..." });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(button.querySelector(".app-icon--spin")).not.toBeNull();
  });

  it("reports a toggle's state", () => {
    render(<Button pressed>This folder</Button>);

    expect(screen.getByRole("button", { name: "This folder" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("renders variants, sizes, shortcut key caps, trailing icon, and copy feedback", () => {
    const { rerender } = render(
      <Button
        variant="primary"
        size="lg"
        shortcut={SHORTCUTS.resolveOrAccept}
        iconEnd={iconChevronDown}
      >
        Run on 5 files
      </Button>,
    );

    const primary = screen.getByRole("button", { name: "Run on 5 files" });
    expect(primary).toHaveClass("button--primary", "button--lg");
    expect(primary).toHaveAttribute("aria-keyshortcuts");
    expect(primary.querySelector(".button__shortcut kbd")).not.toBeNull();
    expect(primary.querySelector(".button__icon--end")).not.toBeNull();

    rerender(
      <Button variant="danger-solid" size="sm" feedback="copied">
        Delete
      </Button>,
    );

    const danger = screen.getByRole("button", { name: "Delete" });
    expect(danger).toHaveClass("button--danger-solid", "button--sm", "button--copied");
  });
});
