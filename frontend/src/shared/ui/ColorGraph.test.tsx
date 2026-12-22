import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";
import { ColorGraph } from "./ColorGraph";

const SAMPLE_PIXELS = new Uint8ClampedArray([
  255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 128, 128, 128, 255,
]);

describe("ColorGraph", () => {
  it("switches between Levels and Curves views and toggles individual channels", async () => {
    const user = userEvent.setup();
    const { container } = render(<ColorGraph pixels={SAMPLE_PIXELS} />);

    expect(screen.getByText("Levels in the picture")).toBeInTheDocument();
    expect(container.querySelectorAll(".color-graph__line")).toHaveLength(4);

    // Hide the red channel.
    const redToggle = screen.getByRole("button", { name: "Red" });
    expect(redToggle).toHaveAttribute("aria-pressed", "true");
    await user.click(redToggle);
    expect(redToggle).toHaveAttribute("aria-pressed", "false");
    expect(container.querySelectorAll(".color-graph__line")).toHaveLength(3);

    // Switch to Curves mode.
    await user.click(screen.getByRole("radio", { name: "Curves" }));
    expect(screen.getByText("Before to after")).toBeInTheDocument();
  });

  it("reports live level readings on pointer hover in both modes", async () => {
    const user = userEvent.setup();
    render(
      <ColorGraph
        pixels={SAMPLE_PIXELS}
        transform={(r, g, b, out) => {
          out[0] = Math.min(1, r * 0.5);
          out[1] = g;
          out[2] = b;
        }}
      />,
    );

    const plot = screen.getByRole("img");
    vi.spyOn(plot, "getBoundingClientRect").mockReturnValue(
      DOMRect.fromRect({ x: 0, y: 0, width: 200, height: 100 }),
    );

    fireEvent.pointerMove(plot, { clientX: 100 });
    expect(screen.getByText(/^Level /)).toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: "Curves" }));
    fireEvent.pointerMove(plot, { clientX: 200 });
    expect(screen.getByText(/255 becomes/)).toBeInTheDocument();

    fireEvent.pointerLeave(plot);
    expect(screen.getByText("Before to after")).toBeInTheDocument();
  });
});
