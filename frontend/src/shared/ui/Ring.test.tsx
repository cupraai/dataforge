import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";
import { Ring } from "./Ring";

describe("Ring", () => {
  it("draws only the track at 0% and adds a progress arc between 0 and 1", () => {
    const { container, rerender } = render(<Ring value={0} />);

    expect(container.querySelector(".ring__fill")).toBeNull();
    expect(container.querySelector(".ring__check")).toBeNull();

    rerender(<Ring value={0.5} />);

    expect(container.querySelector(".ring__fill")).not.toBeNull();
    expect(container.querySelector(".ring--done")).toBeNull();
  });

  it("switches to a checkmark circle at 100%", () => {
    const { container } = render(<Ring value={1} label="All captioned" />);

    const img = screen.getByRole("img", { name: "All captioned" });
    expect(img).toHaveClass("ring--done");
    expect(container.querySelector(".ring__check")).not.toBeNull();
    expect(container.querySelector(".ring__fill")).toBeNull();
  });

  it("shows a spinner in place of the ring while busy", () => {
    const { container } = render(<Ring value={0.4} busy label="Job running" />);

    expect(screen.getByRole("img", { name: "Job running" })).toHaveClass("ring-spinner");
    expect(container.querySelector("svg")).toBeNull();
  });
});
