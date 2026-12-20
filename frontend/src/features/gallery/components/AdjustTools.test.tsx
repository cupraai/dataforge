import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vite-plus/test";
import { AdjustTools } from "./AdjustTools";
import { RESTING_ADJUST } from "@/features/gallery/lib/colorAdjust";
import { makeAdjustControls } from "@/test/colorAdjustControls";

describe("AdjustTools", () => {
  it("selects tools with arrows and uses each tool's range", async () => {
    const user = userEvent.setup();
    const controls = makeAdjustControls();
    render(<AdjustTools controls={controls} disabled={false} />);
    const exposure = screen.getByRole("tab", { name: "Exposure" });
    exposure.focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Brilliance" })).toHaveFocus();
    expect(screen.getByRole("slider", { name: "Brilliance" })).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Noise Reduction" }));
    fireEvent.keyDown(screen.getByRole("slider", { name: "Noise Reduction" }), { key: "End" });
    expect(controls.set).toHaveBeenCalledWith("noise_reduction", 1);
  });

  it("keeps one tab list across the Light, Color and Detail groups", async () => {
    const user = userEvent.setup();
    render(<AdjustTools controls={makeAdjustControls()} disabled={false} />);

    expect(screen.getByRole("tablist", { name: "Adjustments" })).toBeInTheDocument();
    expect(screen.getAllByRole("tab")).toHaveLength(16);
    await user.click(screen.getByRole("tab", { name: "White Point" }));
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Saturation" })).toHaveFocus();
  });

  it("names each tab after its value, and a resting tool after itself", () => {
    const values = { ...RESTING_ADJUST, exposure: 0.3, shadows: 0.2, warmth: -0.2, hue: 15 };
    render(<AdjustTools controls={makeAdjustControls({ values })} disabled={false} />);

    for (const name of ["Exposure, +30", "Shadows, +20", "Warmth, -20", "Hue, +15°", "Contrast"]) {
      expect(screen.getByRole("tab", { name })).toBeInTheDocument();
    }
  });

  it("reads Auto once, shows its amount and what it added, and a second click turns it off", async () => {
    const user = userEvent.setup();
    const controls = makeAdjustControls();
    const view = render(<AdjustTools controls={controls} disabled={false} />);
    await user.click(screen.getByRole("tab", { name: "Auto" }));
    expect(controls.activateAuto).toHaveBeenCalledTimes(1);
    const suggestion = { ...RESTING_ADJUST, exposure: 0.25 };
    view.rerender(
      <AdjustTools
        controls={{ ...controls, values: suggestion, auto: { amount: 0.5, suggestion } }}
        disabled={false}
      />,
    );
    expect(screen.getByRole("tab", { name: "Exposure, +25" })).toBeInTheDocument();
    expect(screen.getByRole("slider", { name: "Auto" })).toHaveAttribute("aria-valuetext", "50");
    await user.click(screen.getByRole("tab", { name: "Auto, 50" }));
    expect(controls.deactivateAuto).toHaveBeenCalledTimes(1);
  });

  it("keeps reset reachable while a wand reading is pending", async () => {
    const user = userEvent.setup();
    const controls = makeAdjustControls({ autoPending: true });
    render(<AdjustTools controls={controls} disabled={false} />);
    await user.click(screen.getByRole("tab", { name: "Auto" }));
    expect(controls.activateAuto).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Reset adjustments" }));
    expect(controls.reset).toHaveBeenCalledTimes(1);
  });

  it("releases comparison on key release, blur and pointer cancellation", () => {
    const controls = makeAdjustControls({ values: { ...RESTING_ADJUST, exposure: 0.3 } });
    render(<AdjustTools controls={controls} disabled={false} />);
    const compare = screen.getByRole("button", { name: "Hold to see the original" });
    fireEvent.keyDown(compare, { key: " " });
    expect(controls.setComparing).toHaveBeenLastCalledWith(true);
    fireEvent.keyUp(compare, { key: " " });
    expect(controls.setComparing).toHaveBeenLastCalledWith(false);
    fireEvent.keyDown(compare, { key: "Enter" });
    fireEvent.blur(compare);
    expect(controls.setComparing).toHaveBeenLastCalledWith(false);
    compare.setPointerCapture = () => {};
    fireEvent.pointerDown(compare);
    expect(controls.setComparing).toHaveBeenLastCalledWith(true);
    fireEvent.pointerCancel(compare);
    expect(controls.setComparing).toHaveBeenLastCalledWith(false);
  });

  it("releases comparison when the pointer lifts or loses capture", () => {
    const controls = makeAdjustControls({ values: { ...RESTING_ADJUST, exposure: 0.3 } });
    render(<AdjustTools controls={controls} disabled={false} />);
    const compare = screen.getByRole("button", { name: "Hold to see the original" });
    compare.setPointerCapture = () => {};

    fireEvent.pointerDown(compare);
    fireEvent.pointerUp(compare);
    expect(controls.setComparing).toHaveBeenLastCalledWith(false);

    fireEvent.pointerDown(compare);
    fireEvent.lostPointerCapture(compare);
    expect(controls.setComparing).toHaveBeenLastCalledWith(false);
  });

  describe("with more tools than fit", () => {
    // jsdom lays nothing out and ignores scrollLeft, so the strip is given half its tools' width.
    function renderOverflowing() {
      render(<AdjustTools controls={makeAdjustControls()} disabled={false} />);
      const strip = screen.getByRole("tablist");
      let scrollLeft = 0;
      Object.defineProperties(strip, {
        scrollWidth: { value: 600 },
        clientWidth: { value: 300 },
        scrollLeft: {
          get: () => scrollLeft,
          set: (value: number) => {
            scrollLeft = value;
          },
        },
      });
      fireEvent.scroll(strip);
      return strip;
    }

    it("fades only the side that hides more tools", () => {
      const strip = renderOverflowing();
      expect(strip).toHaveClass("adjust-tools__strip--more-end");
      expect(strip).not.toHaveClass("adjust-tools__strip--more-start");

      strip.scrollLeft = 300;
      fireEvent.scroll(strip);

      expect(strip).toHaveClass("adjust-tools__strip--more-start");
      expect(strip).not.toHaveClass("adjust-tools__strip--more-end");
    });

    it("turns a mouse wheel into sideways scrolling", () => {
      const strip = renderOverflowing();

      const wheel = new WheelEvent("wheel", { deltaY: 120, cancelable: true });
      strip.dispatchEvent(wheel);

      expect(strip.scrollLeft).toBe(120);
      expect(wheel.defaultPrevented).toBe(true);
    });
  });
});
