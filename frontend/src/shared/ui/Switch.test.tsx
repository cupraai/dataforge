import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";
import { Switch } from "./Switch";

describe("Switch", () => {
  it("wires its label and hint and reports the checked boolean on click and keyboard toggle", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(checked: boolean) => void>();
    render(
      <Switch
        label="Wrap long lines"
        hint="Wraps lines inside the editor."
        checked={false}
        onChange={onChange}
      />,
    );

    const toggle = screen.getByRole("switch", { name: "Wrap long lines" });
    expect(toggle).not.toBeChecked();
    expect(toggle).toHaveAccessibleDescription("Wraps lines inside the editor.");

    await user.click(toggle);
    expect(onChange).toHaveBeenLastCalledWith(true);

    toggle.focus();
    await user.keyboard(" ");
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("supports the compact sm size and disabled state", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(checked: boolean) => void>();
    const { container } = render(
      <Switch size="sm" label="Invert" checked disabled onChange={onChange} />,
    );

    const toggle = screen.getByRole("switch", { name: "Invert" });
    expect(toggle).toBeChecked();
    expect(toggle).toBeDisabled();
    expect(container.querySelector(".switch--sm")).not.toBeNull();

    await user.click(toggle);
    expect(onChange).not.toHaveBeenCalled();
  });
});
