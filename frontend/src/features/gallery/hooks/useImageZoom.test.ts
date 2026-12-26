import { act, renderHook } from "@testing-library/react";
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { zoomPercent } from "@/features/gallery/lib/stageZoom";
import {
  IMAGE_ZOOM_SCALE,
  actualSizeScale,
  containedRect,
  measureZoomGeometry,
  useImageZoom,
  type ZoomGeometry,
} from "./useImageZoom";

function domRect(x: number, y: number, width: number, height: number): DOMRect {
  return {
    left: x,
    top: y,
    width,
    height,
    right: x + width,
    bottom: y + height,
    x,
    y,
    toJSON: () => ({}),
  };
}

/** A viewport > canvas > img tree with fixed boxes, like `ZoomableImage` renders. */
function zoomTree({
  viewport,
  img = viewport,
  natural = { width: 1000, height: 1000 },
  offsetWidth = 0,
}: {
  viewport: DOMRect;
  img?: DOMRect;
  natural?: { width: number; height: number };
  offsetWidth?: number;
}) {
  const root = document.createElement("div");
  const canvas = document.createElement("div");
  canvas.className = "zoomable-image__canvas";
  const image = document.createElement("img");
  image.style.objectFit = "contain";
  Object.defineProperty(image, "naturalWidth", { value: natural.width });
  Object.defineProperty(image, "naturalHeight", { value: natural.height });
  Object.defineProperty(root, "offsetWidth", { value: offsetWidth });
  root.getBoundingClientRect = () => viewport;
  canvas.getBoundingClientRect = () => img;
  image.getBoundingClientRect = () => img;
  canvas.append(image);
  root.append(canvas);
  // Connected so getComputedStyle resolves objectFit and setPointerCapture accepts the element.
  document.body.append(root);
  return root;
}

afterEach(() => {
  document.body.replaceChildren();
});

function click(
  element: HTMLElement,
  clientX: number,
  clientY: number,
  event: { type?: string; button?: number } = {},
) {
  return {
    preventDefault: () => {},
    currentTarget: element,
    target: element,
    clientX,
    clientY,
    button: 0,
    pointerId: 1,
    ...event,
  } as unknown as ReactMouseEvent<HTMLElement> & ReactPointerEvent<HTMLElement>;
}

describe("containedRect", () => {
  it("letterboxes the painted image inside a wider box", () => {
    expect(containedRect({ x: 0, y: 0, width: 800, height: 300 }, 400, 300)).toEqual({
      x: 200,
      y: 0,
      width: 400,
      height: 300,
    });
  });
});

describe("measureZoomGeometry", () => {
  it("measures the painted image, not its letterboxed element", () => {
    const root = zoomTree({
      viewport: domRect(10, 20, 800, 300),
      natural: { width: 640, height: 480 },
    });

    expect(measureZoomGeometry(root)).toEqual({
      viewport: { width: 800, height: 300 },
      canvas: { x: 0, y: 0, width: 800, height: 300 },
      content: { x: 200, y: 0, width: 400, height: 300 },
      naturalWidth: 640,
    });
  });

  it("converts visually scaled rects into CSS pixels", () => {
    const root = zoomTree({ viewport: domRect(0, 0, 50, 50), offsetWidth: 100 });

    expect(measureZoomGeometry(root)?.viewport).toEqual({ width: 100, height: 100 });
    expect(measureZoomGeometry(root)?.content).toEqual({ x: 0, y: 0, width: 100, height: 100 });
  });
});

describe("useImageZoom", () => {
  it("zooms in at the pointer, keeping the point under it in place", () => {
    const { result } = renderHook(() => useImageZoom({ resetKey: "photo.png" }));
    const element = zoomTree({ viewport: domRect(0, 0, 100, 100) });

    act(() => {
      result.current.pointerHandlers.onClick(click(element, 0, 0));
    });

    expect(result.current.zoomed).toBe(true);
    expect(result.current.canvasStyle).toEqual({
      transform: `translate(0px, 0px) scale(${IMAGE_ZOOM_SCALE})`,
    });
  });

  it("pans with a drag, never past the picture's edge, and the drag does not zoom out", () => {
    const { result } = renderHook(() => useImageZoom({ resetKey: "photo.png" }));
    const element = zoomTree({ viewport: domRect(0, 0, 100, 100) });
    act(() => {
      result.current.pointerHandlers.onClick(click(element, 0, 0));
    });

    act(() => {
      result.current.pointerHandlers.onPointerDown(click(element, 50, 50));
    });
    act(() => {
      result.current.pointerHandlers.onPointerMove(click(element, -500, -500));
    });
    act(() => {
      result.current.pointerHandlers.onPointerUp(click(element, -500, -500, { type: "pointerup" }));
      result.current.pointerHandlers.onClick(click(element, -500, -500));
    });

    const overflow = 100 * IMAGE_ZOOM_SCALE - 100;
    expect(result.current.zoomed).toBe(true);
    expect(result.current.canvasStyle?.transform).toBe(
      `translate(${-overflow}px, ${-overflow}px) scale(${IMAGE_ZOOM_SCALE})`,
    );
  });

  it("still zooms out on the click after a middle-button pan, which fires no click", () => {
    const { result } = renderHook(() => useImageZoom({ resetKey: "photo.png" }));
    const element = zoomTree({ viewport: domRect(0, 0, 100, 100) });
    const middle = { button: 1 };
    act(() => {
      result.current.pointerHandlers.onClick(click(element, 0, 0));
    });
    act(() => {
      result.current.pointerHandlers.onPointerDown(click(element, 50, 50, middle));
    });
    act(() => {
      result.current.pointerHandlers.onPointerMove(click(element, 10, 10, middle));
    });
    act(() => {
      result.current.pointerHandlers.onPointerUp(
        click(element, 10, 10, { ...middle, type: "pointerup" }),
      );
    });

    act(() => {
      result.current.pointerHandlers.onPointerDown(click(element, 10, 10));
      result.current.pointerHandlers.onPointerUp(click(element, 10, 10, { type: "pointerup" }));
      result.current.pointerHandlers.onClick(click(element, 10, 10));
    });
    expect(result.current.zoomed).toBe(false);
  });

  it("zooms and fits with the keys about the measured element", () => {
    const element = zoomTree({
      viewport: domRect(0, 0, 100, 100),
      natural: { width: 400, height: 400 },
    });
    const measureRef = { current: element };
    const { result } = renderHook(() =>
      useImageZoom({ resetKey: "photo.png", measureRef, keys: true }),
    );
    const press = (key: string) =>
      act(() => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
      });

    press("1");
    expect(result.current.percent).toBe(100);
    press("-");
    expect(result.current.percent).toBe(71);
    press("0");
    expect(result.current.zoomed).toBe(false);
  });

  it("zooms an image already shown above its native size", () => {
    const { result } = renderHook(() => useImageZoom({ resetKey: "small.png" }));
    const element = zoomTree({
      viewport: domRect(0, 0, 400, 400),
      natural: { width: 100, height: 100 },
    });

    act(() => {
      result.current.pointerHandlers.onClick(click(element, 200, 200));
    });

    expect(result.current.canvasStyle?.transform).toContain(`scale(${IMAGE_ZOOM_SCALE})`);
  });

  it("zooms out on a second click", () => {
    const { result } = renderHook(() => useImageZoom({ resetKey: "photo.png" }));
    const element = zoomTree({ viewport: domRect(0, 0, 100, 100) });

    act(() => {
      result.current.pointerHandlers.onClick(click(element, 50, 50));
    });
    act(() => {
      result.current.pointerHandlers.onClick(click(element, 50, 50));
    });

    expect(result.current.zoomed).toBe(false);
    expect(result.current.canvasStyle).toBeUndefined();
  });

  it("keeps a letterboxed picture centred on the axis that still fits", () => {
    const { result } = renderHook(() => useImageZoom({ resetKey: "wide.png" }));
    // A 4:1 picture in a square box: 100 tall, centred at y 150.
    const element = zoomTree({
      viewport: domRect(0, 0, 400, 400),
      natural: { width: 400, height: 100 },
    });

    act(() => {
      result.current.pointerHandlers.onClick(click(element, 200, 150));
    });

    // 250 tall still fits in 400, so it sits centred: its top at 75.
    const transform = result.current.canvasStyle?.transform ?? "";
    const [, , y] = /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/.exec(transform) ?? [];
    expect(Number(y) + 150 * IMAGE_ZOOM_SCALE).toBeCloseTo(75);
  });

  it("resets zoom when the image key changes", () => {
    const { result, rerender } = renderHook(({ key }) => useImageZoom({ resetKey: key }), {
      initialProps: { key: "a.png" },
    });
    const element = zoomTree({ viewport: domRect(0, 0, 100, 100) });

    act(() => {
      result.current.pointerHandlers.onClick(click(element, 10, 10));
    });
    expect(result.current.zoomed).toBe(true);

    rerender({ key: "b.png" });
    expect(result.current.zoomed).toBe(false);
  });
});

describe("zoom percentages", () => {
  const fitted: ZoomGeometry = {
    viewport: { width: 800, height: 600 },
    canvas: { x: 0, y: 0, width: 800, height: 600 },
    content: { x: 0, y: 0, width: 800, height: 600 },
    naturalWidth: 3200,
  };

  it("reads a scale against the image's own pixels", () => {
    expect(actualSizeScale(fitted)).toBe(4);
    expect(zoomPercent(4, actualSizeScale(fitted))).toBe(100);
    expect(zoomPercent(2, actualSizeScale(fitted))).toBe(50);
  });

  it("falls back to the fitted size when the image's size is unknown", () => {
    expect(actualSizeScale({ ...fitted, naturalWidth: 0 })).toBeNull();
    expect(zoomPercent(2.5, null)).toBe(250);
  });
});
