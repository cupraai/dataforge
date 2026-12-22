import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";
import { Checkbox } from "./Checkbox";

describe("Checkbox", () => {
  it("wires its label and hint and reports the checked boolean on click", async () => {
    const onChange = vi.fn<(checked: boolean) => void>();
    render(
      <Checkbox
        label="Overwrite captions"
        hint="Replaces what is there."
        checked={false}
        onChange={onChange}
      />,
    );

    const checkbox = screen.getByRole("checkbox", { name: "Overwrite captions" });
    expect(checkbox).not.toBeChecked();
    expect(checkbox).toHaveAccessibleDescription("Replaces what is there.");

    await userEvent.setup().click(screen.getByText("Overwrite captions"));

    expect(onChange).toHaveBeenCalledWith(true);
  });

  it("supports the mixed indeterminate state and switch variant", async () => {
    const onChange = vi.fn<(checked: boolean) => void>();
    const { rerender } = render(
      <Checkbox label="Select all" checked={false} indeterminate onChange={onChange} />,
    );

    const mixed = screen.getByRole<HTMLInputElement>("checkbox", { name: "Select all" });
    expect(mixed.indeterminate).toBe(true);

    rerender(
      <Checkbox
        variant="switch"
        label="Wrap long lines"
        hint="Wraps lines inside the editor."
        checked={false}
        onChange={onChange}
      />,
    );

    const toggle = screen.getByRole("switch", { name: /Wrap long lines/ });
    expect(toggle).not.toBeChecked();
    expect(toggle).toHaveAccessibleDescription("Wraps lines inside the editor.");

    await userEvent.setup().click(toggle);
    expect(onChange).toHaveBeenCalledWith(true);
  });
});
