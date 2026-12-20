import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";
import type { StyleEffect } from "@/shared/types";
import { EffectTools } from "./EffectTools";

function renderTools(effect: StyleEffect | null) {
  const onChange = vi.fn<(effect: StyleEffect | null) => void>();
  render(<EffectTools effect={effect} disabled={false} onChange={onChange} />);
  return onChange;
}

const styles = () => within(screen.getByRole("radiogroup", { name: "Style" }));
const strength = () => screen.getByRole("slider", { name: "Effect strength" });

describe("EffectTools", () => {
  it("starts on None with the strength held back, and turns a picked style on at full strength", async () => {
    const user = userEvent.setup();
    const onChange = renderTools(null);

    expect(styles().getByRole("radio", { name: "None" })).toBeChecked();
    expect(strength()).toBeDisabled();

    await user.click(styles().getByRole("radio", { name: "Glacier" }));

    expect(onChange).toHaveBeenLastCalledWith({ preset: "glacier", strength: 1 });
  });

  it("shows the chosen style and its strength, sets the strength, and None takes it off", async () => {
    const user = userEvent.setup();
    const onChange = renderTools({ preset: "blue_hour", strength: 0.99 });

    expect(styles().getByRole("radio", { name: "Blue Hour" })).toBeChecked();
    expect(strength()).toBeEnabled();
    expect(strength()).toHaveValue("99");
    expect(strength()).toHaveAttribute("aria-valuetext", "99%");

    fireEvent.change(strength(), { target: { value: "40" } });
    expect(onChange).toHaveBeenLastCalledWith({ preset: "blue_hour", strength: 0.4 });

    await user.click(styles().getByRole("radio", { name: "None" }));
    expect(onChange).toHaveBeenLastCalledWith(null);
  });
});
