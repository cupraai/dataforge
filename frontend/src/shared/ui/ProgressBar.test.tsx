import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";
import { ProgressBar } from "./ProgressBar";

describe("ProgressBar", () => {
  it("reports its rounded value under its label", () => {
    render(<ProgressBar label="Job progress" value={41.6} />);

    expect(screen.getByRole("progressbar", { name: "Job progress" })).toHaveAttribute(
      "aria-valuenow",
      "42",
    );
  });

  it("is hidden decoration without a label", () => {
    const { container } = render(<ProgressBar value={150} />);

    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    const fill = container.querySelector(".progress__fill") as HTMLElement;
    expect(fill.style.width).toBe("100%");
  });

  it("shows work under half a percent as begun, and none as not", () => {
    const { container, rerender } = render(<ProgressBar value={0.05} />);
    const fill = () => container.querySelector(".progress__fill");

    expect(fill()).toHaveClass("progress__fill--started");

    rerender(<ProgressBar value={0} />);

    expect(fill()).not.toHaveClass("progress__fill--started");
  });
});
