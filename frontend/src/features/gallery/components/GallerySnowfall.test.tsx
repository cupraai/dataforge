import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { GallerySnowfall } from "./GallerySnowfall";

const context = {
  clearRect: vi.fn<CanvasRenderingContext2D["clearRect"]>(),
  fillRect: vi.fn<CanvasRenderingContext2D["fillRect"]>(),
};
let frames: Map<number, FrameRequestCallback>;

function runFrame(now: number) {
  const due = [...frames.values()];
  frames.clear();
  for (const callback of due) callback(now);
}

function renderInScroller() {
  return render(
    <main className="main">
      <GallerySnowfall />
    </main>,
  );
}

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    context as unknown as RenderingContext,
  );
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(900);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(601);
  vi.spyOn(performance, "now").mockReturnValue(0);
  frames = new Map();
  let id = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.set((id += 1), callback);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (frame: number) => frames.delete(frame));
});

describe("GallerySnowfall", () => {
  it("draws one canvas pixel per art pixel, from the top edge of the view to the bottom", () => {
    const { container } = renderInScroller();
    const canvas = container.querySelector("canvas")!;

    expect([canvas.width, canvas.height]).toEqual([300, 201]);
    expect(canvas.style.height).toBe("603px");
    // The rest of the last art pixel is cut off above the view, never below it.
    expect(canvas.style.top).toBe("-2px");
    expect(context.fillRect).toHaveBeenCalled();
  });

  it("repaints at its own slower pace and stops when it goes away", () => {
    const { unmount } = renderInScroller();
    context.clearRect.mockClear();

    runFrame(16);
    expect(context.clearRect).not.toHaveBeenCalled();
    runFrame(60);
    expect(context.clearRect).toHaveBeenCalledTimes(1);

    unmount();
    expect(frames.size).toBe(0);
  });

  it("stays away when the system asks for less motion", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("prefers-reduced-motion"),
      addEventListener: () => {},
      removeEventListener: () => {},
    }));

    const { container } = renderInScroller();

    expect(container.querySelector("canvas")).toBeNull();
    expect(frames.size).toBe(0);
  });
});
