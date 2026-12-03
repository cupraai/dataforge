import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";
import { FRAME_STEP_SECONDS, formatFrameTime } from "@/features/gallery/lib/videoFrameCapture";
import { FrameCaptureBar } from "./FrameCaptureBar";

/** The video wiring: frame indices on the slider, timestamps in the readout. */
function renderTimeBar(overrides: Partial<Parameters<typeof FrameCaptureBar>[0]> = {}) {
  const lastFrame = overrides.max ?? 300;
  const value = overrides.value ?? 75;
  const props = {
    min: 0,
    max: lastFrame,
    step: 1,
    value,
    ready: true,
    saving: false,
    busy: false,
    currentLabel: formatFrameTime(value * FRAME_STEP_SECONDS),
    totalLabel: formatFrameTime(lastFrame * FRAME_STEP_SECONDS),
    hint: "Frame times load with the video.",
    onValueChange: vi.fn<(value: number) => void>(),
    onStepFrame: vi.fn<(direction: -1 | 1) => void>(),
    onSave: vi.fn<() => void>(),
    ...overrides,
  };

  render(<FrameCaptureBar {...props} />);
  return props;
}

/** The GIF wiring: whole frame indices, one-based ordinals in the readout. */
function renderIndexBar(overrides: Partial<Parameters<typeof FrameCaptureBar>[0]> = {}) {
  const props = {
    min: 0,
    max: 23,
    step: 1,
    value: 6,
    ready: true,
    saving: false,
    busy: false,
    currentLabel: "7",
    totalLabel: "24",
    hint: "Frame count loads with the GIF.",
    onValueChange: vi.fn<(value: number) => void>(),
    onStepFrame: vi.fn<(direction: -1 | 1) => void>(),
    onSave: vi.fn<() => void>(),
    ...overrides,
  };

  render(<FrameCaptureBar {...props} />);
  return props;
}

const slider = () => screen.getByRole("slider", { name: "Frame position" });
const saveButton = () => screen.getByRole("button", { name: /save frame|saving/i });

describe("FrameCaptureBar in time mode", () => {
  it("spans the video frames and shows both ends of the readout", () => {
    renderTimeBar();

    expect(slider()).toHaveAttribute("max", "300");
    expect(slider()).toHaveAttribute("step", "1");
    expect(screen.getByText("0:02.500")).toBeInTheDocument();
    expect(screen.getByText("0:10.000")).toBeInTheDocument();
  });

  it("reports the scrubbed frame as a number", () => {
    const props = renderTimeBar();

    // `userEvent` cannot drag a range input; a pointer version would assert nothing.
    fireEvent.change(slider(), { target: { value: "135" } });

    expect(props.onValueChange).toHaveBeenCalledWith(135);
  });

  it("nudges a frame in each direction", async () => {
    const user = userEvent.setup();
    const props = renderTimeBar();

    await user.click(screen.getByRole("button", { name: "Previous frame" }));
    await user.click(screen.getByRole("button", { name: "Next frame" }));

    expect(props.onStepFrame).toHaveBeenNthCalledWith(1, -1);
    expect(props.onStepFrame).toHaveBeenNthCalledWith(2, 1);
  });

  it("fills the track up to the scrubbed position", () => {
    renderTimeBar({ max: 240, value: 60 });

    expect(slider().style.getPropertyValue("--fill-to")).toBe("25.00%");
  });

  it("waits for metadata before offering the controls", () => {
    renderTimeBar({ ready: false, max: 0 });

    expect(slider()).toBeDisabled();
    expect(slider()).toHaveAttribute("max", "1");
    expect(saveButton()).toBeDisabled();
    expect(screen.getByText("Frame times load with the video.")).toBeInTheDocument();
  });

  it("locks the controls while other dialog work runs", () => {
    renderTimeBar({ busy: true });

    expect(slider()).toBeDisabled();
    expect(saveButton()).toBeDisabled();
    expect(screen.getByRole("button", { name: "Next frame" })).toBeDisabled();
  });

  it("marks itself busy while saving", () => {
    renderTimeBar({ saving: true });

    expect(saveButton()).toBeDisabled();
    expect(saveButton()).toHaveAttribute("aria-busy", "true");
    expect(saveButton()).toHaveTextContent("Saving");
  });

  it("saves once per click", async () => {
    const user = userEvent.setup();
    const props = renderTimeBar();

    await user.click(saveButton());

    expect(props.onSave).toHaveBeenCalledTimes(1);
  });
});

describe("FrameCaptureBar in index mode", () => {
  it("steps whole frames and reads out one-based ordinals", () => {
    renderIndexBar();

    expect(slider()).toHaveAttribute("max", "23");
    // A step of one is what makes a focused slider's arrow keys move exactly one frame.
    expect(slider()).toHaveAttribute("step", "1");
    expect(screen.getByText("7")).toBeInTheDocument();
    expect(screen.getByText("24")).toBeInTheDocument();
  });

  it("reports the scrubbed index", () => {
    const props = renderIndexBar();

    fireEvent.change(slider(), { target: { value: "11" } });

    expect(props.onValueChange).toHaveBeenCalledWith(11);
  });

  it("fills the track across the frame range", () => {
    renderIndexBar({ max: 20, value: 5 });

    expect(slider().style.getPropertyValue("--fill-to")).toBe("25.00%");
  });

  it("still allows saving a single-frame source", () => {
    renderIndexBar({ max: 0, value: 0, currentLabel: "1", totalLabel: "1" });

    // No span to scrub, but the one frame it has is still worth writing out.
    expect(slider()).toHaveAttribute("max", "1");
    expect(saveButton()).toBeEnabled();
  });

  it("shows the GIF hint before the frame count lands", () => {
    renderIndexBar({ ready: false, max: 0 });

    expect(slider()).toBeDisabled();
    expect(screen.getByText("Frame count loads with the GIF.")).toBeInTheDocument();
  });
});
