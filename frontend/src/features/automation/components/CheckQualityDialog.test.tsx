import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";
import type { ComponentProps } from "react";
import { CheckQualityDialog } from "./CheckQualityDialog";
import {
  emptyAutomationSettings,
  type JobSettingsByType,
} from "@/features/automation/preferences/automationPreferences";

const DEFAULTS: JobSettingsByType["check_quality"] =
  emptyAutomationSettings("C:/datasets/set").check_quality;

function renderDialog(overrides: Partial<JobSettingsByType["check_quality"]> = {}) {
  const onConfirm = vi.fn<ComponentProps<typeof CheckQualityDialog>["onConfirm"]>();
  render(
    <CheckQualityDialog
      scope={{ itemCount: 12, folderLabel: "Set", kind: "folder" as const }}
      initialSettings={{ ...DEFAULTS, ...overrides }}
      onConfirm={onConfirm}
      onCancel={vi.fn<() => void>()}
    />,
  );
  return onConfirm;
}

async function retype(label: string, value: string) {
  const user = userEvent.setup();
  await user.clear(screen.getByLabelText(label));
  if (value) await user.type(screen.getByLabelText(label), value);
}

describe("CheckQualityDialog", () => {
  it("submits the remembered target unchanged", async () => {
    const user = userEvent.setup();
    const onConfirm = renderDialog({ resolution: 768, fps: 16, max_seconds: 6 });

    await user.click(screen.getByRole("button", { name: "Check quality" }));

    expect(onConfirm).toHaveBeenCalledWith({
      resolution: 768,
      video_resolution: 512,
      fps: 16,
      min_seconds: 1,
      max_seconds: 6,
    });
  });

  it("submits typed sizes, lengths and the chosen frame rate", async () => {
    const user = userEvent.setup();
    const onConfirm = renderDialog();

    await retype("Image resolution (px)", "1536");
    await retype("Video resolution (px)", "768");
    await retype("Shortest clip (s)", "2");
    await retype("Longest clip (s)", "8.5");
    await user.selectOptions(screen.getByLabelText("Training frame rate"), "30");
    await user.click(screen.getByRole("button", { name: "Check quality" }));

    expect(onConfirm).toHaveBeenCalledWith({
      resolution: 1536,
      video_resolution: 768,
      fps: 30,
      min_seconds: 2,
      max_seconds: 8.5,
    });
  });

  it.each([
    ["Image resolution (px)", "64", "The image resolution must be"],
    ["Video resolution (px)", "512.5", "The video resolution must be"],
    ["Longest clip (s)", "0", "The longest clip must be more than 0"],
    ["Shortest clip (s)", "20", "The shortest clip must not be longer than the longest."],
  ])("refuses %s of %j", async (label, value, message) => {
    const user = userEvent.setup();
    const onConfirm = renderDialog();

    await retype(label, value);
    await user.click(screen.getByRole("button", { name: "Check quality" }));

    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(message);
  });
});
