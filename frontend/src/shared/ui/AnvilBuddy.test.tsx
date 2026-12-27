import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import docsAnvilBuddy from "../../../../docs/assets/anvil-buddy.svg?raw";
import favicon from "../../../public/favicon.svg?raw";
import rootTokens from "@/styles/tokens/_root.scss?raw";
import { ANVIL_BUDDY_PLAYS } from "@/shared/anvilBuddy/plays";
import { COLOR_TOKENS, Stage, STAGE, TICK_MS, type ColorKey } from "@/shared/anvilBuddy/stage";
import { AnvilBuddy } from "./AnvilBuddy";

const RUN = /M(-?\d+) (-?\d+)h(\d+)v1h-\d+z/g;

function tokenColor(key: ColorKey): string | undefined {
  return new RegExp(`--anvil-buddy-${COLOR_TOKENS[key]}: (#[0-9a-f]{6});`).exec(rootTokens)?.[1];
}

/** Each pixel of an SVG drawn in runs, as "x,y color". */
function svgPixels(svg: string): string[] {
  return [...svg.matchAll(/<path fill="([^"]+)" d="([^"]+)"/g)].flatMap(([, fill = "", d = ""]) =>
    [...d.matchAll(RUN)].flatMap(([, x, y, width]) =>
      Array.from({ length: Number(width) }, (_, dx) => `${Number(x) + dx},${y} ${fill}`),
    ),
  );
}

function reduceMotion() {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("reduce") }));
}

describe("AnvilBuddy", () => {
  // The README and the docs show docs/assets/anvil-buddy.svg, so an edit to the avatar must reach it.
  it("rests on the same pixels and colors as docs/assets/anvil-buddy.svg", () => {
    const stage = new Stage();
    stage.buddy();
    const resting = stage.pixels.flatMap((key, index) =>
      key === null
        ? []
        : [
            `${(index % STAGE.w) + STAGE.x},${Math.floor(index / STAGE.w) + STAGE.y} ${tokenColor(key)}`,
          ],
    );
    expect(resting.sort()).toEqual(svgPixels(docsAnvilBuddy).sort());
  });

  it("shares its steel with the favicon", () => {
    const colors = new Set(svgPixels(favicon).map((pixel) => pixel.split(" ")[1]));
    expect(colors).toEqual(new Set((["o", "a", "c"] as const).map(tokenColor)));
  });

  describe("on its canvas", () => {
    const context = {
      clearRect: vi.fn<CanvasRenderingContext2D["clearRect"]>(),
      fillRect: vi.fn<CanvasRenderingContext2D["fillRect"]>(),
    };
    const { ticks } = ANVIL_BUDDY_PLAYS.blink;

    beforeEach(() => {
      vi.useFakeTimers();
      vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
        context as unknown as RenderingContext,
      );
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    function advance(ms: number) {
      act(() => {
        vi.advanceTimersByTime(ms);
      });
    }

    it("draws at rest without a timer", () => {
      render(<AnvilBuddy />);
      expect(context.fillRect).toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    });

    it("plays a one-shot to its end, once", () => {
      const onDone = vi.fn<() => void>();
      render(<AnvilBuddy animation="blink" onDone={onDone} />);
      advance((ticks - 1) * TICK_MS);
      expect(onDone).not.toHaveBeenCalled();
      advance(TICK_MS);
      expect(onDone).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
    });

    it("repeats a loop, painting only the ticks that change", () => {
      const onDone = vi.fn<() => void>();
      render(<AnvilBuddy animation="sleep" onDone={onDone} />);
      const loop = ANVIL_BUDDY_PLAYS.sleep.ticks;
      advance(loop * 2 * TICK_MS);
      expect(onDone).not.toHaveBeenCalled();
      expect(context.clearRect.mock.calls.length).toBeLessThan(loop);
      expect(vi.getTimerCount()).toBe(1);
    });

    it("skips a one-shot and holds a loop under reduced motion, but keeps the loading spark", () => {
      reduceMotion();
      const onDone = vi.fn<() => void>();
      const { rerender } = render(<AnvilBuddy animation="bonk" onDone={onDone} />);
      advance(1);
      expect(onDone).toHaveBeenCalledTimes(1);

      rerender(<AnvilBuddy animation="sleep" onDone={onDone} />);
      expect(vi.getTimerCount()).toBe(0);

      rerender(<AnvilBuddy animation="waiting" onDone={onDone} />);
      expect(vi.getTimerCount()).toBe(1);
    });
  });
});
