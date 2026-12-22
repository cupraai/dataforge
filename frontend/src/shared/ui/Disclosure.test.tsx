import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";
import { iconFolder } from "@/shared/icons";
import { DisclosureButton } from "./Disclosure";

describe("DisclosureButton", () => {
  it("exposes expanded state, controlled region, icon, and trailing detail", async () => {
    const onClick = vi.fn<() => void>();
    const { rerender } = render(
      <DisclosureButton
        open={false}
        controls="details-panel"
        label="Related files"
        icon={iconFolder}
        onClick={onClick}
      >
        <span>3 files</span>
      </DisclosureButton>,
    );

    const button = screen.getByRole("button", { name: /Related files/ });
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(button).toHaveAttribute("aria-controls", "details-panel");
    expect(button).toHaveTextContent("3 files");

    await userEvent.setup().click(button);
    expect(onClick).toHaveBeenCalledOnce();

    rerender(
      <DisclosureButton
        open
        controls="details-panel"
        label="Related files"
        variant="subsection"
        onClick={onClick}
      />,
    );
    expect(screen.getByRole("button", { name: "Related files" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });
});
