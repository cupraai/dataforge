import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";
import { Select } from "./Select";

describe("Select", () => {
  it("renders sizes, disabled state, and notifies on selection changes", async () => {
    const onChange = vi.fn<() => void>();
    const { rerender } = render(
      <Select aria-label="Frame rate" size="sm" value="24" onChange={onChange}>
        <option value="16">16 fps</option>
        <option value="24">24 fps</option>
        <option value="30">30 fps</option>
      </Select>,
    );

    const select = screen.getByRole("combobox", { name: "Frame rate" });
    expect(select.parentElement).toHaveClass("select", "select--sm");
    await userEvent.setup().selectOptions(select, "30");
    expect(onChange).toHaveBeenCalledOnce();

    rerender(
      <Select aria-label="Frame rate" size="xs" disabled value="24" onChange={onChange}>
        <option value="24">24 fps</option>
      </Select>,
    );
    expect(screen.getByRole("combobox", { name: "Frame rate" })).toBeDisabled();
  });
});
