import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
  BRAND_IDLE_ANIMATIONS,
  BRAND_IDLE_MAX_MS,
  BRAND_IDLE_MIN_MS,
  pickIdleAnimation,
  pickIdleDelay,
  useBrandAnimation,
} from "./useBrandAnimation";

describe("pickIdleDelay", () => {
  it("waits between the minimum and the maximum", () => {
    expect(pickIdleDelay(() => 0)).toBe(BRAND_IDLE_MIN_MS);
    expect(pickIdleDelay(() => 0.999_999)).toBeLessThan(BRAND_IDLE_MAX_MS);
    expect(pickIdleDelay(() => 0.999_999)).toBeGreaterThan(BRAND_IDLE_MAX_MS - 1000);
  });
});

describe("pickIdleAnimation", () => {
  it("never repeats the previous animation", () => {
    for (const previous of BRAND_IDLE_ANIMATIONS) {
      for (const roll of [0, 0.5, 0.999_999]) {
        expect(pickIdleAnimation(previous, () => roll)).not.toBe(previous);
      }
    }
  });

  it("can pick any animation when none played before", () => {
    const picked = new Set(
      BRAND_IDLE_ANIMATIONS.map((_, index) =>
        pickIdleAnimation(null, () => index / BRAND_IDLE_ANIMATIONS.length),
      ),
    );
    expect(picked.size).toBe(BRAND_IDLE_ANIMATIONS.length);
  });
});

describe("useBrandAnimation", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("plays an idle animation now and then, and clears it when done", () => {
    const { result } = renderHook(() => useBrandAnimation());
    expect(result.current.animation).toBeNull();

    act(() => {
      vi.advanceTimersByTime(BRAND_IDLE_MIN_MS - 1);
    });
    expect(result.current.animation).toBeNull();

    act(() => {
      vi.advanceTimersByTime(BRAND_IDLE_MAX_MS - BRAND_IDLE_MIN_MS + 1);
    });
    expect(BRAND_IDLE_ANIMATIONS).toContain(result.current.animation);

    act(() => result.current.done());
    expect(result.current.animation).toBeNull();
  });

  it("stays still in a hidden tab", () => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    const { result } = renderHook(() => useBrandAnimation());

    act(() => {
      vi.advanceTimersByTime(BRAND_IDLE_MAX_MS * 3);
    });
    expect(result.current.animation).toBeNull();
  });

  it("stays still under reduced motion", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("reduce"),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    const { result } = renderHook(() => useBrandAnimation());

    act(() => {
      vi.advanceTimersByTime(BRAND_IDLE_MAX_MS * 3);
    });
    expect(result.current.animation).toBeNull();
  });

  it("lets a bonk cut in, and an idle never cut a bonk short", () => {
    const { result } = renderHook(() => useBrandAnimation());

    act(() => result.current.bonk());
    act(() => {
      vi.advanceTimersByTime(BRAND_IDLE_MAX_MS);
    });
    expect(result.current.animation).toBe("bonk");

    act(() => result.current.done());
    act(() => {
      vi.advanceTimersByTime(BRAND_IDLE_MAX_MS);
    });
    expect(result.current.animation).not.toBe("bonk");

    act(() => result.current.bonk());
    expect(result.current.animation).toBe("bonk");
  });
});
