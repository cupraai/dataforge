import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vite-plus/test";
import { AdjustTools } from "./AdjustTools";
import { RESTING_ADJUST } from "@/features/gallery/lib/colorAdjust";
import { makeAdjustControls } from "@/test/colorAdjustControls";

describe("AdjustTools", () => {
  it("renders Auto, Reset all, ColorGraph, and all 15 grouped sliders", () => {
    render(<AdjustTools controls={makeAdjustControls()} disabled={false} />);

    expect(screen.getByRole("button", { name: "Auto" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reset all" })).toBeDisabled();
    expect(screen.getByRole("img", { name: /levels of the picture/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Light" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Color" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Detail" })).toBeInTheDocument();
    expect(screen.getAllByRole("slider")).toHaveLength(15);
  });

  it("updates a slider value and respects each tool's range", () => {
    const controls = makeAdjustControls();
    render(<AdjustTools controls={controls} disabled={false} />);

    const exposure = screen.getByRole("slider", { name: "Exposure" });
    expect(exposure).toHaveAttribute("min", "-1");
    expect(exposure).toHaveAttribute("max", "1");
    fireEvent.change(exposure, { target: { value: "0.35" } });
    expect(controls.set).toHaveBeenCalledWith("exposure", 0.35);

    const denoise = screen.getByRole("slider", { name: "Noise reduction" });
    expect(denoise).toHaveAttribute("min", "0");
    expect(denoise).toHaveAttribute("max", "1");
    fireEvent.change(denoise, { target: { value: "0.7" } });
    expect(controls.set).toHaveBeenCalledWith("noise_reduction", 0.7);
  });

  it("displays signed readouts and resets a slider on label double-click", () => {
    const values = { ...RESTING_ADJUST, exposure: 0.3, warmth: -0.2, hue: 15 };
    const controls = makeAdjustControls({ values });
    render(<AdjustTools controls={controls} disabled={false} />);

    expect(screen.getByRole("slider", { name: "Exposure" })).toHaveAttribute(
      "aria-valuetext",
      "+30",
    );
    expect(screen.getByRole("slider", { name: "Warmth" })).toHaveAttribute("aria-valuetext", "-20");
    expect(screen.getByRole("slider", { name: "Hue" })).toHaveAttribute("aria-valuetext", "+15°");
    expect(screen.getByRole("button", { name: "Reset all" })).toBeEnabled();

    fireEvent.doubleClick(screen.getByText("Exposure"));
    expect(controls.set).toHaveBeenCalledWith("exposure", 0);
  });

  it("activates Auto once, shows the Auto amount slider, and a second click turns it off", async () => {
    const user = userEvent.setup();
    const controls = makeAdjustControls();
    const view = render(<AdjustTools controls={controls} disabled={false} />);

    await user.click(screen.getByRole("button", { name: "Auto" }));
    expect(controls.activateAuto).toHaveBeenCalledTimes(1);

    const suggestion = { ...RESTING_ADJUST, exposure: 0.25 };
    view.rerender(
      <AdjustTools
        controls={{ ...controls, values: suggestion, auto: { amount: 0.5, suggestion } }}
        disabled={false}
      />,
    );

    const autoSlider = screen.getByRole("slider", { name: "Auto amount" });
    expect(autoSlider).toHaveAttribute("aria-valuetext", "50%");
    fireEvent.change(autoSlider, { target: { value: "75" } });
    expect(controls.setAutoAmount).toHaveBeenCalledWith(0.75);

    await user.click(screen.getByRole("button", { name: "Auto" }));
    expect(controls.deactivateAuto).toHaveBeenCalledTimes(1);
  });

  it("keeps Reset all reachable while an Auto measurement is pending", async () => {
    const user = userEvent.setup();
    const controls = makeAdjustControls({ autoPending: true });
    render(<AdjustTools controls={controls} disabled={false} />);

    await user.click(screen.getByRole("button", { name: "Auto..." }));
    expect(controls.activateAuto).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Reset all" }));
    expect(controls.reset).toHaveBeenCalledTimes(1);
  });

  it("passes live sampled pixels into ColorGraph and updates curves when sliders move", async () => {
    const user = userEvent.setup();
    const pixels = new Uint8ClampedArray([128, 128, 128, 255, 64, 192, 128, 255]);
    const view = render(
      <AdjustTools controls={makeAdjustControls()} samplePixels={pixels} disabled={false} />,
    );

    await user.click(screen.getByRole("radio", { name: "Curves" }));
    const curveBefore = view.container.querySelector(".color-graph__line--l")?.getAttribute("d");

    view.rerender(
      <AdjustTools
        controls={makeAdjustControls({ values: { ...RESTING_ADJUST, exposure: 0.8 } })}
        samplePixels={pixels}
        disabled={false}
      />,
    );
    const curveAfter = view.container.querySelector(".color-graph__line--l")?.getAttribute("d");

    expect(curveBefore).toBeTruthy();
    expect(curveAfter).toBeTruthy();
    expect(curveAfter).not.toBe(curveBefore);
  });
});
