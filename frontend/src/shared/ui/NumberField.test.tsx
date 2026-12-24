import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";
import { NumberField } from "./NumberField";

describe("NumberField", () => {
  it("commits typed values clamped to min/max and snapped to step on blur", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(value: number | null) => void>();

    render(
      <NumberField
        label="W"
        name="Width"
        value={512}
        min={64}
        max={2048}
        step={8}
        unit="px"
        onChange={onChange}
      />,
    );

    const input = screen.getByRole("textbox", { name: "Width" });
    expect(input).toHaveValue("512");
    expect(screen.getByText("px")).toBeInTheDocument();

    await user.clear(input);
    await user.type(input, "5000");
    fireEvent.blur(input);
    expect(onChange).toHaveBeenCalledWith(2048);

    await user.clear(input);
    await user.type(input, "101");
    fireEvent.blur(input);
    expect(onChange).toHaveBeenLastCalledWith(104);
  });

  it("hands typed text over as it stands when the caller checks it", async () => {
    const user = userEvent.setup();
    const onCommitText = vi.fn<(text: string) => void>();
    const onChange = vi.fn<(value: number | null) => void>();

    render(
      <NumberField
        above
        label="Tokens"
        value={-5}
        text="-5"
        min={1}
        error="Tokens needs a whole number of at least 1."
        onChange={onChange}
        onCommitText={onCommitText}
      />,
    );
    const input = screen.getByRole("textbox", { name: "Tokens" });
    expect(input).toHaveValue("-5");
    expect(screen.getByRole("alert")).toBeInTheDocument();

    // The reason is about the old text, so it goes while a new one is typed.
    await user.clear(input);
    await user.type(input, "1.5x");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await user.tab();
    expect(onCommitText.mock.calls).toEqual([["1.5x"]]);
    expect(onChange).not.toHaveBeenCalled();

    // Keys and scrubbing still stay in range.
    await user.type(input, "{ArrowUp}");
    expect(onChange).toHaveBeenLastCalledWith(1);
  });

  it("commits null when cleared and restores value on Escape", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(value: number | null) => void>();

    render(<NumberField label="Seed" value={42} onChange={onChange} />);
    const input = screen.getByRole("textbox", { name: "Seed" });

    await user.clear(input);
    await user.type(input, "99");
    await user.keyboard("{Escape}");
    expect(input).toHaveValue("42");

    await user.clear(input);
    fireEvent.blur(input);
    expect(onChange).toHaveBeenCalledWith(null);
  });

  it("steps with ArrowUp, ArrowDown, and Shift multiplier", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(value: number | null) => void>();

    render(
      <NumberField label="Clip" value={1.5} min={0} max={10} step={0.5} onChange={onChange} />,
    );
    const input = screen.getByRole("textbox", { name: "Clip" });
    input.focus();

    await user.keyboard("{ArrowUp}");
    expect(onChange).toHaveBeenLastCalledWith(2);

    await user.keyboard("{Shift>}{ArrowUp}{/Shift}");
    expect(onChange).toHaveBeenLastCalledWith(6.5);

    await user.keyboard("{ArrowDown}");
    expect(onChange).toHaveBeenLastCalledWith(1);
  });

  it("scrubs value horizontally by dragging on its label", () => {
    const onChange = vi.fn<(value: number | null) => void>();

    render(<NumberField label="Width" value={100} step={2} onChange={onChange} />);
    const label = screen.getByText("Width");

    fireEvent.pointerDown(label, { button: 0, clientX: 50, pointerId: 1 });
    fireEvent.pointerMove(label, { clientX: 62, pointerId: 1 });
    fireEvent.pointerUp(label, { pointerId: 1 });

    // 12 px / 4 px per step = 3 steps × 2 = +6
    expect(onChange).toHaveBeenCalledWith(106);
  });

  it("renders form layout with label above, hint, error, and labelEnd", () => {
    const { rerender } = render(
      <NumberField
        above
        label="Max tokens"
        value={512}
        hint="Upper bound per response."
        labelEnd={<button type="button">Reset</button>}
        onChange={vi.fn<(value: number | null) => void>()}
      />,
    );

    const input = screen.getByRole("textbox", { name: "Max tokens" });
    expect(input).toHaveAccessibleDescription("Upper bound per response.");
    expect(screen.getByRole("button", { name: "Reset" })).toBeInTheDocument();

    rerender(
      <NumberField
        above
        label="Max tokens"
        value={0}
        hint="Upper bound per response."
        error="Must be at least 16."
        onChange={vi.fn<(value: number | null) => void>()}
      />,
    );

    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription("Must be at least 16.");
    expect(screen.getByRole("alert")).toHaveTextContent("Must be at least 16.");
  });
});
