import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { parseInput } from "@/entities/operation/comfyInputs";
import type { ComfyPresetInput } from "@/shared/types";
import { scrub } from "@/test/scrub";
import { SeedField } from "./ComfyNumberFields";
import { CustomInputField } from "./CustomInputField";

function renderInput(input: ComfyPresetInput) {
  const onChange = vi.fn<(text: string) => void>();
  function Form() {
    const [text, setText] = useState("");
    return (
      <CustomInputField
        input={input}
        text={text}
        disabled={false}
        onChange={(next) => {
          onChange(next);
          setText(next);
        }}
      />
    );
  }
  render(<Form />);
  return { field: screen.getByRole("textbox", { name: input.name }), onChange };
}

describe("CustomInputField", () => {
  it("drags a number from the preset's own value, by steps that suit its size", () => {
    const steps = renderInput({ name: "Steps", kind: "integer", default: 20 });
    scrub(steps.field, 20);
    expect(steps.onChange).toHaveBeenLastCalledWith("25");

    const width = renderInput({ name: "Width", kind: "integer", default: 1024 });
    scrub(width.field, -20);
    expect(width.onChange).toHaveBeenLastCalledWith("984");

    const denoise = renderInput({ name: "Denoise", kind: "number", default: 0.6 });
    scrub(denoise.field, 8);
    expect(denoise.onChange).toHaveBeenLastCalledWith("0.7");
    scrub(denoise.field, -200);
    expect(denoise.onChange).toHaveBeenLastCalledWith("0");
  });

  it("lets a decimal be typed into a form that holds numbers instead of text", async () => {
    const user = userEvent.setup();
    const input: ComfyPresetInput = { name: "Shift", kind: "number", default: 3 };
    function Form() {
      const [value, setValue] = useState<unknown>(null);
      return (
        <CustomInputField
          input={input}
          text={value === null ? "" : String(value)}
          disabled={false}
          onChange={(next) => setValue(parseInput(input, next) ?? null)}
        />
      );
    }
    render(<Form />);
    const field = screen.getByRole("textbox", { name: "Shift" });

    await user.type(field, "-1.05");
    expect(field).toHaveValue("-1.05");
    await user.tab();
    expect(field).toHaveValue("-1.05");
  });

  it("tells the form each key, and keeps a value below zero that is typed", async () => {
    const user = userEvent.setup();
    const { field, onChange } = renderInput({ name: "Shift", kind: "number", default: 3 });

    await user.type(field, "-1,5");
    expect(onChange).toHaveBeenLastCalledWith("-1.5");
    await user.tab();
    expect(field).toHaveValue("-1.5");
  });
});

describe("SeedField", () => {
  it("takes digits only and is not dragged", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(text: string) => void>();
    render(<SeedField text="" placeholder="Random" disabled={false} onChange={onChange} />);
    const seed = screen.getByRole("textbox", { name: "Seed" });

    scrub(seed, 80);
    expect(onChange).not.toHaveBeenCalled();
    await user.type(seed, "x4");
    expect(onChange.mock.calls).toEqual([["4"]]);
  });
});
