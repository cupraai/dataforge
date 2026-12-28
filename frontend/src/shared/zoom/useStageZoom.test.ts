import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";
import { useStageZoom } from "./useStageZoom";

/** A stage and canvas laid out at a fixed 400 x 300, as jsdom lays out nothing. */
function laidOut() {
  const stage = document.createElement("div");
  const canvas = document.createElement("div");
  for (const [element, width, height] of [
    [stage, 800, 600],
    [canvas, 400, 300],
  ] as const) {
    Object.defineProperty(element, "offsetWidth", { value: width });
    Object.defineProperty(element, "offsetHeight", { value: height });
  }
  stage.getBoundingClientRect = () => new DOMRect(0, 0, 800, 600);
  stage.append(canvas);
  document.body.append(stage);
  return { stageRef: { current: stage }, canvasRef: { current: canvas } };
}

function wheel(stage: HTMLElement, clientX: number, clientY: number, deltaY: number) {
  const event = new WheelEvent("wheel", { clientX, clientY, deltaY, cancelable: true });
  act(() => {
    stage.dispatchEvent(event);
  });
  return event;
}

function press(key: string) {
  act(() => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
}

describe("useStageZoom", () => {
  it("takes the viewer's zoom keys while active: + in, 1 to the picture's pixels, 0 to fit", () => {
    const refs = laidOut();
    const { result } = renderHook(() =>
      useStageZoom({ ...refs, active: true, turned: false, resetKey: "a.png", naturalWidth: 1600 }),
    );

    press("+");
    expect(result.current.view.scale).toBeCloseTo(Math.SQRT2);

    press("1");
    expect(result.current.view.scale).toBeCloseTo(4);
    expect(result.current.percent).toBe(100);

    press("0");
    expect(result.current.view.scale).toBe(1);
  });

  it("zooms the wheel around the pointer, keeping the picture point under it in place", () => {
    const refs = laidOut();
    const { result } = renderHook(() =>
      useStageZoom({ ...refs, active: true, turned: false, resetKey: "a.png", naturalWidth: 0 }),
    );

    // 100 px right of and 75 px below the middle of the 800 x 600 stage.
    const event = wheel(refs.stageRef.current, 500, 375, -100);

    const { scale, x, y } = result.current.view;
    expect(event.defaultPrevented).toBe(true);
    expect(scale).toBeGreaterThan(1);
    expect(x + scale * 100).toBeCloseTo(100);
    expect(y + scale * 75).toBeCloseTo(75);
  });

  it("leaves the keys alone while another tool is open", () => {
    const refs = laidOut();
    const { result } = renderHook(() =>
      useStageZoom({
        ...refs,
        active: false,
        turned: false,
        resetKey: "a.png",
        naturalWidth: 1600,
      }),
    );

    press("+");

    expect(result.current.view.scale).toBe(1);
  });
});
