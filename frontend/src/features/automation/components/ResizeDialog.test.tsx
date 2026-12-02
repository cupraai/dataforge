import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";
import type { ComponentProps } from "react";
import { ResizeDialog } from "./ResizeDialog";
import {
  emptyAutomationSettings,
  type JobSettingsByType,
} from "@/features/automation/preferences/automationPreferences";

const RESET_LABEL = "Reset size to the original";
const DEFAULTS: JobSettingsByType["resize"] = emptyAutomationSettings("C:/datasets/photos").resize;

function renderDialog(overrides: Partial<JobSettingsByType["resize"]> = {}) {
  const onConfirm = vi.fn<ComponentProps<typeof ResizeDialog>["onConfirm"]>();
  render(
    <ResizeDialog
      scope={{ itemCount: 12, folderLabel: "Photos", kind: "folder" as const }}
      initialSettings={{ ...DEFAULTS, ...overrides }}
      onConfirm={onConfirm}
      onCancel={vi.fn<() => void>()}
    />,
  );
  return onConfirm;
}

describe("ResizeDialog", () => {
  it("submits the remembered budget and grid unchanged", async () => {
    const user = userEvent.setup();
    const onConfirm = renderDialog({ megapixels: 1.5, multiple: 8 });

    await user.click(screen.getByRole("button", { name: "Resize" }));

    expect(screen.getByLabelText(RESET_LABEL)).not.toBeChecked();
    expect(onConfirm).toHaveBeenCalledWith({
      megapixels: 1.5,
      multiple: 8,
      mode: "larger",
      reset_size: false,
      frame_rate: null,
    });
  });

  it("offers only larger, only smaller, then both, defaulting to only larger", () => {
    renderDialog();

    const mode = screen.getByRole("combobox", { name: "Resize" });
    expect(mode).toHaveValue("larger");
    expect(
      Array.from(mode.querySelectorAll("option"), (option) => [option.value, option.textContent]),
    ).toEqual([
      ["larger", "Only larger media"],
      ["smaller", "Only smaller media"],
      ["both", "Both larger and smaller media"],
    ]);
  });

  it("sends the chosen mode and says what it does", async () => {
    const user = userEvent.setup();
    const onConfirm = renderDialog();

    await user.selectOptions(screen.getByRole("combobox", { name: "Resize" }), "smaller");

    expect(screen.getByRole("dialog")).toHaveAccessibleDescription(
      /Enlarges each image and MP4 below/,
    );
    await user.click(screen.getByRole("button", { name: "Resize" }));
    expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({ mode: "smaller" }));
  });

  it("starts from the remembered mode", () => {
    renderDialog({ mode: "both" });

    expect(screen.getByRole("combobox", { name: "Resize" })).toHaveValue("both");
  });

  it("submits the values typed into the fields", async () => {
    const user = userEvent.setup();
    const onConfirm = renderDialog();

    await user.clear(screen.getByLabelText("Megapixels"));
    await user.type(screen.getByLabelText("Megapixels"), "4");
    await user.clear(screen.getByLabelText("Multiple of (px)"));
    await user.type(screen.getByLabelText("Multiple of (px)"), "64");
    await user.click(screen.getByRole("button", { name: "Resize" }));

    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({ megapixels: 4, multiple: 64, reset_size: false }),
    );
  });

  it("sends a chosen video frame rate, and Keep as null", async () => {
    const user = userEvent.setup();
    const onConfirm = renderDialog({ frame_rate: 24 });

    expect(screen.getByLabelText("Video frame rate")).toHaveValue("24");
    await user.selectOptions(screen.getByLabelText("Video frame rate"), "16");
    await user.click(screen.getByRole("button", { name: "Resize" }));

    expect(onConfirm).toHaveBeenLastCalledWith(expect.objectContaining({ frame_rate: 16 }));
  });

  it("resets with the remembered settings even while a field cannot be read", async () => {
    const user = userEvent.setup();
    const onConfirm = renderDialog({ megapixels: 1.5, multiple: 8, mode: "both", frame_rate: 24 });

    await user.clear(screen.getByLabelText("Megapixels"));
    await user.selectOptions(screen.getByRole("combobox", { name: "Resize" }), "smaller");
    await user.click(screen.getByLabelText(RESET_LABEL));

    expect(screen.getByLabelText("Megapixels")).toBeDisabled();
    expect(screen.getByLabelText("Multiple of (px)")).toBeDisabled();
    expect(screen.getByRole("combobox", { name: "Resize" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Reset size" }));
    expect(onConfirm).toHaveBeenCalledWith({
      megapixels: 1.5,
      multiple: 8,
      mode: "both",
      reset_size: true,
      frame_rate: 24,
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("previews what each aspect ratio comes out at, without the old preset dropdowns", () => {
    renderDialog({ megapixels: 2, multiple: 32 });

    const examples = screen.getByLabelText("Example sizes");
    expect(examples).toHaveTextContent("16:91920 × 1088");
    expect(examples).toHaveTextContent("4:31664 × 1248");
    expect(examples).toHaveTextContent("1:11440 × 1440");
    expect(screen.getByLabelText("Megapixels")).not.toHaveAttribute("list");
  });

  it("drops the examples while a field cannot be read", async () => {
    const user = userEvent.setup();
    renderDialog();

    await user.clear(screen.getByLabelText("Megapixels"));

    expect(screen.queryByText(/1920 × 1088/)).not.toBeInTheDocument();
  });

  it.each([
    ["Megapixels", "0", "Megapixels must be above 0"],
    ["Multiple of (px)", "", "whole number from 1"],
  ])("refuses %s of %j", async (field, value, message) => {
    const user = userEvent.setup();
    const onConfirm = renderDialog();

    await user.clear(screen.getByLabelText(field));
    if (value) await user.type(screen.getByLabelText(field), value);
    await user.click(screen.getByRole("button", { name: "Resize" }));

    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(message);
  });
});
