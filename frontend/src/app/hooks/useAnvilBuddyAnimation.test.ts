import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
  ANVIL_BUDDY_IDLE_ANIMATIONS,
  ANVIL_BUDDY_IDLE_MAX_MS,
  ANVIL_BUDDY_IDLE_MIN_MS,
  pickIdleAnimation,
  pickIdleDelay,
  useAnvilBuddyAnimation,
} from "./useAnvilBuddyAnimation";

describe("pickIdleDelay", () => {
  it("waits between the minimum and the maximum", () => {
    expect(pickIdleDelay(() => 0)).toBe(ANVIL_BUDDY_IDLE_MIN_MS);
    expect(pickIdleDelay(() => 0.999_999)).toBeLessThan(ANVIL_BUDDY_IDLE_MAX_MS);
    expect(pickIdleDelay(() => 0.999_999)).toBeGreaterThan(ANVIL_BUDDY_IDLE_MAX_MS - 1000);
  });
});

describe("pickIdleAnimation", () => {
  it("never repeats the previous animation", () => {
    for (const previous of ANVIL_BUDDY_IDLE_ANIMATIONS) {
      for (const roll of [0, 0.5, 0.999_999]) {
        expect(pickIdleAnimation(previous, () => roll)).not.toBe(previous);
      }
    }
  });

  it("can pick any animation when none played before", () => {
    const picked = new Set(
      ANVIL_BUDDY_IDLE_ANIMATIONS.map((_, index) =>
        pickIdleAnimation(null, () => index / ANVIL_BUDDY_IDLE_ANIMATIONS.length),
      ),
    );
    expect(picked.size).toBe(ANVIL_BUDDY_IDLE_ANIMATIONS.length);
  });
});

describe("useAnvilBuddyAnimation", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("plays an idle animation now and then, and clears it when done", () => {
    const { result } = renderHook(() => useAnvilBuddyAnimation());
    expect(result.current.animation).toBeNull();

    act(() => {
      vi.advanceTimersByTime(ANVIL_BUDDY_IDLE_MIN_MS - 1);
    });
    expect(result.current.animation).toBeNull();

    act(() => {
      vi.advanceTimersByTime(ANVIL_BUDDY_IDLE_MAX_MS - ANVIL_BUDDY_IDLE_MIN_MS + 1);
    });
    expect(ANVIL_BUDDY_IDLE_ANIMATIONS).toContain(result.current.animation);

    act(() => result.current.done());
    expect(result.current.animation).toBeNull();
  });

  it("stays still in a hidden tab", () => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    const { result } = renderHook(() => useAnvilBuddyAnimation());

    act(() => {
      vi.advanceTimersByTime(ANVIL_BUDDY_IDLE_MAX_MS * 3);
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
    const { result } = renderHook(() => useAnvilBuddyAnimation());

    act(() => {
      vi.advanceTimersByTime(ANVIL_BUDDY_IDLE_MAX_MS * 3);
    });
    expect(result.current.animation).toBeNull();
  });

  it("lets a bonk cut in, and an idle never cut a bonk short", () => {
    const { result } = renderHook(() => useAnvilBuddyAnimation());

    act(() => result.current.bonk());
    act(() => {
      vi.advanceTimersByTime(ANVIL_BUDDY_IDLE_MAX_MS);
    });
    expect(result.current.animation).toBe("bonk");

    act(() => result.current.done());
    act(() => {
      vi.advanceTimersByTime(ANVIL_BUDDY_IDLE_MAX_MS);
    });
    expect(result.current.animation).not.toBe("bonk");

    act(() => result.current.bonk());
    expect(result.current.animation).toBe("bonk");
  });
});
