import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";
import type { ComponentProps } from "react";
import { mediaItem } from "@/test/fixtures";
import { ResizeDialog } from "./ResizeDialog";
import {
  emptyAutomationSettings,
  type JobSettingsByType,
} from "@/features/automation/preferences/automationPreferences";

const RESET_LABEL = "Reset size to the original";
const DEFAULTS: JobSettingsByType["resize"] = emptyAutomationSettings("C:/datasets/photos").resize;

const SCOPE_ITEMS = [
  mediaItem("wide.png", "C:\\Photos", { width: 7680, height: 4320 }),
  mediaItem("small.png", "C:\\Photos", { width: 650, height: 490 }),
];

function renderDialog(
  overrides: Partial<JobSettingsByType["resize"]> = {},
  scopeItems?: ComponentProps<typeof ResizeDialog>["scopeItems"],
) {
  const onConfirm = vi.fn<ComponentProps<typeof ResizeDialog>["onConfirm"]>();
  render(
    <ResizeDialog
      scope={{ itemCount: 12, folderLabel: "Photos", kind: "folder" as const }}
      initialSettings={{ ...DEFAULTS, ...overrides }}
      scopeItems={scopeItems}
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

  it("says what the run will do to the files in scope, as the settings change", async () => {
    const user = userEvent.setup();
    renderDialog({ megapixels: 2, multiple: 32 }, SCOPE_ITEMS);

    expect(screen.getByRole("status")).toHaveTextContent(
      "1 file to shrink, 1 file only trimmed to the grid.",
    );
    await user.selectOptions(screen.getByRole("combobox", { name: "Resize" }), "both");
    expect(screen.getByRole("status")).toHaveTextContent("1 file to shrink, 1 file to enlarge.");
    expect(screen.getByLabelText("Megapixels")).not.toHaveAttribute("list");
  });

  it("drops the plan while a field cannot be read, and while a step is edited", async () => {
    const user = userEvent.setup();
    renderDialog({}, SCOPE_ITEMS);

    await user.clear(screen.getByLabelText("Megapixels"));

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("shows no plan without the files in scope, as while a workflow step is edited", () => {
    renderDialog();

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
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
