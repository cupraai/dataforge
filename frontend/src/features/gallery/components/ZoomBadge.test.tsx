import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";
import { ZoomBadge } from "./ZoomBadge";

describe("ZoomBadge", () => {
  it("shows how far in the picture is, with no way back where a click is not a tool's", () => {
    render(<ZoomBadge percent={250} />);

    expect(screen.getByRole("status")).toHaveTextContent("250%");
    expect(screen.queryByRole("button", { name: "Fit" })).not.toBeInTheDocument();
  });

  it("fits the picture again from its Fit button", async () => {
    const user = userEvent.setup();
    const onFit = vi.fn<() => void>();
    render(<ZoomBadge percent={400} onFit={onFit} />);

    await user.click(screen.getByRole("button", { name: "Fit" }));

    expect(onFit).toHaveBeenCalledTimes(1);
  });
});
