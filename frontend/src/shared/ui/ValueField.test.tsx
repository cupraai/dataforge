import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";
import { readScaled, type ValueUnit } from "@/shared/lib/numberText";
import { ValueField } from "./ValueField";

const percent: ValueUnit = {
  format: (value) => `${Math.round(value * 100)}%`,
  parse: readScaled(100),
};

function renderField(props: Partial<Parameters<typeof ValueField>[0]> = {}) {
  const onChange = vi.fn<(value: number, final: boolean) => void>();
  render(
    <ValueField
      label="Opacity value"
      value={0.5}
      min={0}
      max={1}
      step={0.01}
      unit={percent}
      onChange={onChange}
      {...props}
    />,
  );
  return { input: screen.getByRole("textbox", { name: "Opacity value" }), onChange };
}

describe("ValueField", () => {
  it("shows its unit, and reads a value typed with or without it", async () => {
    const user = userEvent.setup();
    const { input, onChange } = renderField();
    expect(input).toHaveValue("50%");

    await user.clear(input);
    await user.type(input, "35{Enter}");
    expect(onChange).toHaveBeenLastCalledWith(0.35, true);

    await user.clear(input);
    await user.type(input, "half{Enter}");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("applies what is typed before Ctrl+Enter runs what is around it", async () => {
    const user = userEvent.setup();
    const { input, onChange } = renderField();
    const applied: { prevented: boolean; changes: number }[] = [];
    const run = (event: KeyboardEvent) => {
      if (event.key !== "Enter") return;
      applied.push({
        prevented: event.defaultPrevented,
        changes: onChange.mock.calls.length,
      });
    };
    window.addEventListener("keydown", run);

    await user.clear(input);
    await user.type(input, "35");
    await user.keyboard("{Control>}{Enter}{/Control}");
    window.removeEventListener("keydown", run);

    expect(onChange).toHaveBeenLastCalledWith(0.35, true);
    expect(applied).toEqual([{ prevented: false, changes: 1 }]);
  });

  it("is dragged in its own scale and stays in range", () => {
    const { input, onChange } = renderField({ value: 0.98 });

    fireEvent.pointerDown(input, { button: 0, clientX: 100, pointerId: 1 });
    fireEvent.pointerMove(input, { clientX: 104, pointerId: 1 });
    expect(onChange).toHaveBeenLastCalledWith(0.99, false);
    fireEvent.pointerMove(input, { clientX: 180, pointerId: 1 });
    fireEvent.pointerUp(input, { pointerId: 1 });
    expect(onChange).toHaveBeenLastCalledWith(1, true);
  });

  it("types finer than it drags where the two differ", async () => {
    const user = userEvent.setup();
    const { input, onChange } = renderField({ step: 0.01, nudge: 0.05 });

    await user.clear(input);
    await user.type(input, "33{Enter}");
    expect(onChange).toHaveBeenLastCalledWith(0.33, true);

    await user.click(input);
    await user.keyboard("{ArrowUp}");
    expect(onChange).toHaveBeenLastCalledWith(0.55, true);
  });

  it("starts from the first value where several differ", () => {
    const { input, onChange } = renderField({ mixed: true });
    expect(input).toHaveAttribute("placeholder", "Mixed");

    fireEvent.pointerDown(input, { button: 0, clientX: 100, pointerId: 1 });
    fireEvent.pointerMove(input, { clientX: 108, pointerId: 1 });
    expect(onChange).toHaveBeenLastCalledWith(0.52, false);
  });
});
