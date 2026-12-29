import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { makeFillControls, makeImageFill } from "@/test/fillControls";
import type { ImageFillControls } from "@/features/editing/image/useImageFill";
import { FillStatusBar } from "./FillStatusBar";

function renderBar(overrides: Partial<ImageFillControls> = {}) {
  const view = render(<FillStatusBar fill={makeFillControls(overrides)} />);
  const bar = () => view.container.querySelector(".editor-fill-notice");
  const rerenderWith = (fill: ImageFillControls) => view.rerender(<FillStatusBar fill={fill} />);
  return { bar, rerenderWith };
}

describe("FillStatusBar", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("stays quiet during the idle painting and instruction steps handled by the step guide", () => {
    const { bar, rerenderWith } = renderBar();
    expect(bar()).toBeNull();

    rerenderWith(makeFillControls({ generateBlocker: null, canGenerate: true }));
    expect(bar()).toBeNull();
  });

  it("warns with the reason Generate is off when it is not the empty selection", () => {
    const { bar } = renderBar({ generateBlocker: "Update ComfyUI for Qwen-Image 2.1." });

    expect(screen.getByRole("status")).toHaveTextContent("Update ComfyUI for Qwen-Image 2.1.");
    expect(bar()).toHaveClass("editor-fill-notice--warning");
  });

  it("counts the seconds of a run without reading each one out", () => {
    vi.useFakeTimers();
    const { bar } = renderBar({ generating: true, progress: "running", canPaint: false });

    expect(screen.getByRole("status")).toHaveTextContent("Generating...");
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    const elapsed = bar()?.querySelector(".editor-fill-notice__elapsed");
    expect(elapsed).toHaveTextContent("0:03");
    expect(elapsed).toHaveAttribute("aria-hidden", "true");
  });

  it("starts the count again for the next run", () => {
    vi.useFakeTimers();
    const running = { generating: true, progress: "running" as const, canPaint: false };
    const { bar, rerenderWith } = renderBar(running);
    act(() => {
      vi.advanceTimersByTime(5000);
    });

    rerenderWith(makeFillControls());
    rerenderWith(makeFillControls(running));

    expect(bar()?.querySelector(".editor-fill-notice__elapsed")).toBeNull();
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(bar()?.querySelector(".editor-fill-notice__elapsed")).toHaveTextContent("0:01");
  });

  it("asks for a decision on a result, and says how to compare", () => {
    const { bar } = renderBar({ candidate: makeImageFill(), canPaint: false });

    expect(screen.getByRole("status")).toHaveTextContent("Hold the picture");
    expect(bar()).toHaveClass("editor-fill-notice--done");
  });

  it("puts a failure ahead of everything but a run", () => {
    const { bar } = renderBar({ error: "ComfyUI ran out of memory.", generateBlocker: null });

    expect(screen.getByRole("status")).toHaveTextContent("ComfyUI ran out of memory.");
    expect(bar()).toHaveClass("editor-fill-notice--error");
  });

  it("says a result can no longer be kept once the fills under it changed", () => {
    renderBar({ candidate: makeImageFill(), candidateStale: true });

    expect(screen.getByRole("status")).toHaveTextContent("generate again");
  });

  it("shows live step progress, a progress bar, and a ticking time estimate", () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2026-01-01T12:00:10.000Z"));
    const { bar, rerenderWith } = renderBar({
      generating: true,
      progress: "running",
      canPaint: false,
      step: 1,
      steps: 30,
      secondsPerStep: null,
      stepUpdatedAt: "2026-01-01T12:00:10.000Z",
    });

    expect(screen.getByRole("status")).toHaveTextContent("Step 1 of 30");
    const progress = screen.getByRole("progressbar", { name: "Generative fill progress" });
    expect(progress).toHaveAttribute("aria-valuenow", "3");

    // Before step pace is measured, falls back to the elapsed stopwatch.
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(bar()?.querySelector(".editor-fill-notice__elapsed")).toHaveTextContent("0:02");

    // Once step pace arrives, displays remaining time and counts down smoothly each second.
    rerenderWith(
      makeFillControls({
        generating: true,
        progress: "running",
        canPaint: false,
        step: 10,
        steps: 30,
        secondsPerStep: 1.5,
        stepUpdatedAt: "2026-01-01T12:00:12.000Z",
      }),
    );
    expect(screen.getByRole("status")).toHaveTextContent("Step 10 of 30");
    expect(progress).toHaveAttribute("aria-valuenow", "33");
    expect(bar()?.querySelector(".editor-fill-notice__elapsed")).toHaveTextContent("~30s left");

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(bar()?.querySelector(".editor-fill-notice__elapsed")).toHaveTextContent("~29s left");

    // Multi-pass explicit remaining seconds overrides naive (steps - step) * secondsPerStep.
    rerenderWith(
      makeFillControls({
        generating: true,
        progress: "running",
        canPaint: false,
        step: 10,
        steps: 30,
        secondsPerStep: 0.5,
        stepUpdatedAt: "2026-01-01T12:00:13.000Z",
        stepRemainingSeconds: 35,
      }),
    );
    expect(bar()?.querySelector(".editor-fill-notice__elapsed")).toHaveTextContent("~35s left");

    // Final sampling step switches to Finishing... while decoding/downloading.
    rerenderWith(
      makeFillControls({
        generating: true,
        progress: "running",
        canPaint: false,
        step: 30,
        steps: 30,
        secondsPerStep: 1.5,
        stepUpdatedAt: "2026-01-01T12:00:42.000Z",
      }),
    );
    expect(screen.getByRole("status")).toHaveTextContent("Finishing...");
    expect(progress).toHaveAttribute("aria-valuenow", "100");
  });
});
