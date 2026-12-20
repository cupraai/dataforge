import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";
import { iconPlus } from "@/shared/icons";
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
});
