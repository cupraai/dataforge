import type { PointerEvent as ReactPointerEvent } from "react";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";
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

function wheel(
  stage: HTMLElement,
  clientX: number,
  clientY: number,
  deltaY: number,
  altKey = false,
) {
  const event = new WheelEvent("wheel", { clientX, clientY, deltaY, altKey, cancelable: true });
  act(() => {
    stage.dispatchEvent(event);
  });
  return event;
}

/** A middle-button pointer event on the stage, with capture stubbed as jsdom has none. */
function middle(stage: HTMLElement, clientX: number, clientY: number) {
  stage.setPointerCapture = () => {};
  stage.hasPointerCapture = () => true;
  stage.releasePointerCapture = () => {};
  return {
    preventDefault: () => {},
    currentTarget: stage,
    target: stage,
    clientX,
    clientY,
    button: 1,
    pointerId: 1,
  } as unknown as ReactPointerEvent<HTMLElement>;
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

  it("hands Alt+wheel back for the brush and leaves the zoom alone", () => {
    const refs = laidOut();
    const onAltWheel = vi.fn<(direction: 1 | -1) => void>();
    const { result } = renderHook(() =>
      useStageZoom({
        ...refs,
        active: true,
        turned: false,
        resetKey: "a.png",
        naturalWidth: 0,
        onAltWheel,
      }),
    );

    wheel(refs.stageRef.current, 400, 300, 100, true);
    wheel(refs.stageRef.current, 400, 300, -100, true);

    expect(onAltWheel.mock.calls).toEqual([[-1], [1]]);
    expect(result.current.view.scale).toBe(1);
  });

  it("pans a zoomed picture by the middle button's travel, and reset fits it again", () => {
    const refs = laidOut();
    const stage = refs.stageRef.current;
    const { result } = renderHook(() =>
      useStageZoom({ ...refs, active: true, turned: false, resetKey: "a.png", naturalWidth: 0 }),
    );
    wheel(stage, 400, 300, -500);
    const zoomed = result.current.view;

    act(() => result.current.handlers.onPointerDown(middle(stage, 400, 300)));
    expect(result.current.panning).toBe(true);
    act(() => result.current.handlers.onPointerMove(middle(stage, 430, 300)));
    act(() => result.current.handlers.onPointerMove(middle(stage, 460, 310)));
    act(() => result.current.handlers.onPointerUp(middle(stage, 460, 310)));

    expect(result.current.panning).toBe(false);
    expect(result.current.view.x).toBeCloseTo(zoomed.x + 60);
    expect(result.current.view.y).toBeCloseTo(zoomed.y + 10);

    act(() => result.current.reset());
    expect(result.current.view).toEqual({ scale: 1, x: 0, y: 0 });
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
