import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { Dialog } from "./Dialog";
import { NumberField } from "./NumberField";

describe("NumberField", () => {
  it("commits typed values clamped to min/max and snapped to step on blur", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(value: number | null, final: boolean) => void>();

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
    expect(onChange).toHaveBeenCalledWith(2048, true);

    await user.clear(input);
    await user.type(input, "101");
    fireEvent.blur(input);
    expect(onChange).toHaveBeenLastCalledWith(104, true);
  });

  it("hands typed text over as it stands when the caller checks it", async () => {
    const user = userEvent.setup();
    const onCommitText = vi.fn<(text: string) => void>();
    const onChange = vi.fn<(value: number | null, final: boolean) => void>();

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
    expect(onChange).toHaveBeenLastCalledWith(1, true);
  });

  it("commits null when cleared and restores value on Escape", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(value: number | null, final: boolean) => void>();

    render(<NumberField label="Seed" value={42} onChange={onChange} />);
    const input = screen.getByRole("textbox", { name: "Seed" });

    await user.clear(input);
    await user.type(input, "99");
    await user.keyboard("{Escape}");
    expect(input).toHaveValue("42");

    await user.clear(input);
    fireEvent.blur(input);
    expect(onChange).toHaveBeenCalledWith(null, true);
  });

  it("keeps an enclosing dialog open when Escape discards a draft, then lets the next Escape close it", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn<() => void>();
    render(
      <Dialog title="Edit" onClose={onClose}>
        <NumberField label="Seed" value={42} onChange={vi.fn<() => void>()} />
      </Dialog>,
    );
    const input = screen.getByRole("textbox", { name: "Seed" });

    await user.clear(input);
    await user.type(input, "99{Escape}");
    expect(input).toHaveValue("42");
    expect(onClose).not.toHaveBeenCalled();

    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("calls onDiscardError and keeps an enclosing dialog open when showing an external error", async () => {
    const user = userEvent.setup();
    const onDiscardError = vi.fn<() => void>();
    const onClose = vi.fn<() => void>();
    const { rerender } = render(
      <Dialog title="Edit" onClose={onClose}>
        <NumberField
          above
          label="Tokens"
          value={16384}
          text="-5"
          error="Must be at least 1."
          onChange={vi.fn<() => void>()}
          onCommitText={vi.fn<() => void>()}
          onDiscardError={onDiscardError}
        />
      </Dialog>,
    );
    const input = screen.getByRole("textbox", { name: "Tokens" });
    await user.click(input);
    await user.keyboard("{Escape}");

    expect(onDiscardError).toHaveBeenCalledOnce();
    expect(onClose).not.toHaveBeenCalled();

    rerender(
      <Dialog title="Edit" onClose={onClose}>
        <NumberField
          above
          label="Tokens"
          value={16384}
          text="16384"
          onChange={vi.fn<() => void>()}
          onCommitText={vi.fn<() => void>()}
          onDiscardError={onDiscardError}
        />
      </Dialog>,
    );
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("steps with ArrowUp, ArrowDown, and Shift multiplier", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(value: number | null, final: boolean) => void>();

    render(
      <NumberField label="Clip" value={1.5} min={0} max={10} step={0.5} onChange={onChange} />,
    );
    const input = screen.getByRole("textbox", { name: "Clip" });
    input.focus();

    await user.keyboard("{ArrowUp}");
    expect(onChange).toHaveBeenLastCalledWith(2, true);

    await user.keyboard("{Shift>}{ArrowUp}{/Shift}");
    expect(onChange).toHaveBeenLastCalledWith(6.5, true);

    await user.keyboard("{ArrowDown}");
    expect(onChange).toHaveBeenLastCalledWith(1, true);
  });

  it("reads a decimal comma, and a unit typed after the number", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(value: number | null, final: boolean) => void>();
    render(<NumberField label="Length" value={1} step={0.1} onChange={onChange} />);
    const input = screen.getByRole("textbox", { name: "Length" });

    await user.clear(input);
    await user.type(input, "2,5 s{Enter}");
    expect(onChange).toHaveBeenLastCalledWith(2.5, true);
  });

  it("follows typing for a form that shows its outcome, and tidies the text when left", async () => {
    const user = userEvent.setup();
    const seen: string[] = [];
    function Form() {
      const [text, setText] = useState("8");
      return (
        <NumberField
          label="Steps"
          value={Number(text) || null}
          text={text}
          onText={(next) => {
            seen.push(next);
            setText(next);
          }}
          onChange={vi.fn<(value: number | null, final: boolean) => void>()}
        />
      );
    }
    render(<Form />);
    const input = screen.getByRole("textbox", { name: "Steps" });

    await user.clear(input);
    await user.type(input, "1x2,6");
    expect(seen).toEqual(["", "1", "12", "12,", "12.6"]);
    await user.tab();
    expect(input).toHaveValue("13");

    await user.clear(input);
    await user.type(input, "-");
    await user.tab();
    expect(input).toHaveValue("");
  });

  it("renders form layout with label above, hint, error, and labelEnd", () => {
    const { rerender } = render(
      <NumberField
        above
        label="Max tokens"
        value={512}
        hint="Upper bound per response."
        labelEnd={<button type="button">Reset</button>}
        onChange={vi.fn<(value: number | null, final: boolean) => void>()}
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
        onChange={vi.fn<(value: number | null, final: boolean) => void>()}
      />,
    );

    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription("Must be at least 16.");
    expect(screen.getByRole("alert")).toHaveTextContent("Must be at least 16.");
  });
});

describe("NumberField dragging", () => {
  type Change = (value: number | null, final: boolean) => void;
  type FieldProps = Partial<Parameters<typeof NumberField>[0]>;

  /** The field as a form holds it: what it reports becomes its value. */
  function renderField({ value = 100, ...props }: FieldProps = {}) {
    const onChange = vi.fn<Change>();
    function Form() {
      const [current, setCurrent] = useState(value);
      return (
        <NumberField
          name="Width"
          {...props}
          value={current}
          onChange={(next, final) => {
            onChange(next, final);
            setCurrent(next);
          }}
        />
      );
    }
    render(<Form />);
    const input = screen.getByRole<HTMLInputElement>("textbox", { name: "Width" });
    return { input, onChange };
  }

  const press = (target: Element, clientX = 100) =>
    fireEvent.pointerDown(target, { button: 0, clientX, pointerId: 1 });
  const move = (target: Element, clientX: number, keys = {}) =>
    fireEvent.pointerMove(target, { clientX, pointerId: 1, ...keys });
  const release = (target: Element) => {
    fireEvent.pointerUp(target, { pointerId: 1 });
    fireEvent.click(target);
  };

  afterEach(() => {
    vi.useRealTimers();
  });

  it("moves by the way dragged, and only the last value is final", () => {
    const { input, onChange } = renderField({ step: 2 });

    press(input);
    expect(fireEvent.mouseDown(input)).toBe(false);
    move(input, 106);
    move(input, 112);
    release(input);

    expect(onChange.mock.calls).toEqual([
      [104, false],
      [106, false],
      [106, true],
    ]);
    expect(input).not.toHaveFocus();
  });

  it("drags by the label too, without the click that follows putting the caret in", () => {
    const { input, onChange } = renderField({ above: true, label: "Width" });
    const label = screen.getByText("Width");

    press(label);
    move(label, 140);
    release(label);

    expect(onChange).toHaveBeenLastCalledWith(110, true);
    expect(input).not.toHaveFocus();
  });

  it("puts the caret in on a press that does not move, and then selects text as usual", () => {
    const { input, onChange } = renderField();

    press(input);
    move(input, 102);
    release(input);
    expect(input).toHaveFocus();

    press(input);
    expect(fireEvent.mouseDown(input)).toBe(true);
    move(input, 180);
    release(input);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("starts an empty field from the value it shows", async () => {
    const { input, onChange } = renderField({ value: null, placeholder: "5" });

    press(input);
    move(input, 120);
    release(input);
    expect(onChange).toHaveBeenLastCalledWith(10, true);
  });

  it("steps an empty field from the value it shows", async () => {
    const user = userEvent.setup();
    const { input, onChange } = renderField({ value: null, placeholder: "5" });

    await user.click(input);
    await user.keyboard("{ArrowUp}");
    expect(onChange).toHaveBeenLastCalledWith(6, true);
  });

  it("moves ten times as far with Shift and a tenth with Alt, without a jump between them", () => {
    const { input, onChange } = renderField({ step: 0.1, nudge: 1 });

    press(input);
    move(input, 108);
    expect(onChange).toHaveBeenLastCalledWith(102, false);
    move(input, 116, { shiftKey: true });
    expect(onChange).toHaveBeenLastCalledWith(122, false);
    move(input, 124, { altKey: true });
    expect(onChange).toHaveBeenLastCalledWith(122.2, false);
    release(input);
  });

  it("puts the old value back on Escape and ignores the rest of the drag", () => {
    const { input, onChange } = renderField({ value: null, placeholder: "5" });
    const closed = vi.fn<() => void>();
    window.addEventListener("keydown", closed, { once: true });

    press(input);
    move(input, 140);
    expect(fireEvent.keyDown(document.body, { key: "Escape" })).toBe(false);
    expect(onChange).toHaveBeenLastCalledWith(null, true);
    expect(closed).not.toHaveBeenCalled();
    window.removeEventListener("keydown", closed);

    move(input, 180);
    release(input);
    expect(onChange).toHaveBeenLastCalledWith(null, true);
    expect(input).not.toHaveFocus();
  });

  it("changes nothing when it is dragged back to where it began", () => {
    const { input, onChange } = renderField({ value: 1.033, step: 0.05 });

    press(input);
    move(input, 140);
    move(input, 100);
    release(input);
    expect(onChange).toHaveBeenLastCalledWith(1.033, true);
  });

  it("goes on while it is held against the edge of the window", () => {
    vi.useFakeTimers();
    const { input, onChange } = renderField();

    press(input, window.innerWidth - 9);
    move(input, window.innerWidth - 1);
    expect(onChange).toHaveBeenLastCalledWith(102, false);
    vi.advanceTimersByTime(200);
    expect(onChange).toHaveBeenLastCalledWith(106, false);

    release(input);
    const calls = onChange.mock.calls.length;
    vi.advanceTimersByTime(500);
    expect(onChange).toHaveBeenCalledTimes(calls);
  });

  it.each([{ scrub: false }, { disabled: true }])("is not dragged with %o", (props) => {
    const { input, onChange } = renderField(props);
    press(input);
    move(input, 160);
    release(input);
    expect(onChange).not.toHaveBeenCalled();
  });
});
