import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";
import { SliderField } from "./SliderField";

function renderField(value: number, onChange = vi.fn<(value: number) => void>()) {
  render(
    <SliderField
      label="Pixel budget"
      value={value}
      min={0}
      max={4}
      step={0.5}
      rest={2}
      format={(megapixels) => `${megapixels.toFixed(2)} MP`}
      onChange={onChange}
    />,
  );
  return { onChange, slider: screen.getByRole("slider", { name: "Pixel budget" }) };
}

describe("SliderField", () => {
  it("reads its value out in the unit it shows", () => {
    const { slider } = renderField(3);

    expect(slider).toHaveAttribute("aria-valuetext", "3.00 MP");
    expect(screen.getByText("3.00 MP")).toBeInTheDocument();
  });

  it("fills between the rest position and the value", () => {
    const { slider } = renderField(3);

    expect(slider.style.getPropertyValue("--fill-from")).toBe("50.00%");
    expect(slider.style.getPropertyValue("--fill-to")).toBe("75.00%");
  });

  it("returns to the rest position on a double click", () => {
    const { slider, onChange } = renderField(3);

    fireEvent.change(slider, { target: { value: "3.5" } });
    expect(onChange).toHaveBeenLastCalledWith(3.5);
    fireEvent.doubleClick(slider);
    expect(onChange).toHaveBeenLastCalledWith(2);
  });
});
