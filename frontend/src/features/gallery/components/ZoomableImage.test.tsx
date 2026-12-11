import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { ZoomableImage } from "./ZoomableImage";

describe("ZoomableImage", () => {
  // jsdom lays nothing out, and zoom needs a measured box.
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 0, 100, 100),
    );
  });

  it("zooms in on click and updates the pressed state", async () => {
    const user = userEvent.setup();
    render(<ZoomableImage src="/media/sunset.png" alt="sunset.png" />);

    const control = screen.getByRole("button", { name: "Zoom in sunset.png" });
    expect(control).toHaveAttribute("aria-pressed", "false");
    expect(control).not.toHaveClass("zoomable-image--zoomed");

    await user.click(control);

    expect(screen.getByRole("button", { name: "Zoom out sunset.png" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(control).toHaveClass("zoomable-image--zoomed");
  });

  it("zooms out on a second click", async () => {
    const user = userEvent.setup();
    render(<ZoomableImage src="/media/sunset.png" alt="sunset.png" />);

    const control = screen.getByRole("button", { name: "Zoom in sunset.png" });
    await user.click(control);
    await user.click(screen.getByRole("button", { name: "Zoom out sunset.png" }));

    expect(screen.getByRole("button", { name: "Zoom in sunset.png" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("does not zoom or expose a zoom control when zoomable is false", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <ZoomableImage src="/media/sunset.png" alt="sunset.png" zoomable={false} />,
    );

    expect(screen.queryByRole("button", { name: /Zoom/i })).not.toBeInTheDocument();
    expect(container.querySelector(".zoomable-image")).toHaveClass("zoomable-image--static");

    await user.click(container.querySelector(".zoomable-image")!);
    expect(container.querySelector(".zoomable-image--zoomed")).toBeNull();
  });

  it("zooms with the wheel about the pointer, and back out to fit", () => {
    render(<ZoomableImage src="/media/sunset.png" alt="sunset.png" />);
    const control = screen.getByRole("button", { name: "Zoom in sunset.png" });

    fireEvent.wheel(control, { deltaY: -200, clientX: 80, clientY: 20 });
    expect(control).toHaveClass("zoomable-image--zoomed");
    expect(screen.getByRole("status")).toHaveTextContent("%");

    fireEvent.wheel(control, { deltaY: 400 });
    expect(control).not.toHaveClass("zoomable-image--zoomed");
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("zooms with the keyboard where the view asks for it, but not while typing", async () => {
    const user = userEvent.setup();
    render(
      <>
        <ZoomableImage src="/media/sunset.png" alt="sunset.png" zoomKeys />
        <input aria-label="Caption" />
      </>,
    );
    const control = screen.getByRole("button", { name: "Zoom in sunset.png" });

    await user.click(screen.getByRole("textbox", { name: "Caption" }));
    await user.keyboard("+");
    expect(control).not.toHaveClass("zoomable-image--zoomed");

    await user.click(document.body);
    await user.keyboard("+");
    expect(control).toHaveClass("zoomable-image--zoomed");
    await user.keyboard("0");
    expect(control).not.toHaveClass("zoomable-image--zoomed");
  });

  it("leaves the keys alone unless the view asks for them", async () => {
    const user = userEvent.setup();
    render(<ZoomableImage src="/media/sunset.png" alt="sunset.png" />);

    await user.keyboard("+");

    expect(screen.getByRole("button", { name: "Zoom in sunset.png" })).not.toHaveClass(
      "zoomable-image--zoomed",
    );
  });
});
