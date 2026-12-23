import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
  ANVIL_BUDDY_BLINK_MAX_MS,
  ANVIL_BUDDY_BLINK_TWICE_CHANCE,
  ANVIL_BUDDY_BLINKS,
  ANVIL_BUDDY_IDLE_ANIMATIONS,
  ANVIL_BUDDY_IDLE_MAX_MS,
  pickBlink,
  pickIdleAnimation,
  randomDelay,
  useAnvilBuddyAnimation,
} from "./useAnvilBuddyAnimation";

describe("randomDelay", () => {
  it("waits between the minimum and the maximum", () => {
    expect(randomDelay(8000, 20_000, () => 0)).toBe(8000);
    expect(randomDelay(8000, 20_000, () => 0.999_999)).toBeLessThan(20_000);
    expect(randomDelay(8000, 20_000, () => 0.999_999)).toBeGreaterThan(19_000);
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

describe("pickBlink", () => {
  it("blinks once mostly and twice now and then", () => {
    expect(pickBlink(() => 0)).toBe("blink-twice");
    expect(pickBlink(() => ANVIL_BUDDY_BLINK_TWICE_CHANCE)).toBe("blink");
    expect(pickBlink(() => 0.999_999)).toBe("blink");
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

  function advance(ms: number) {
    act(() => {
      vi.advanceTimersByTime(ms);
    });
  }

  it("blinks every so often, and clears the blink when done", () => {
    const { result } = renderHook(() => useAnvilBuddyAnimation());
    expect(result.current.animation).toBeNull();

    advance(ANVIL_BUDDY_BLINK_MAX_MS);
    expect(ANVIL_BUDDY_BLINKS).toContain(result.current.animation);

    act(() => result.current.done());
    expect(result.current.animation).toBeNull();
  });

  it("plays an idle now and then, cutting a blink short but never cut short by one", () => {
    const { result } = renderHook(() => useAnvilBuddyAnimation());

    // Blinks come first and are never cleared here, so the idle has to cut in.
    advance(ANVIL_BUDDY_IDLE_MAX_MS);
    const idle = result.current.animation;
    expect(ANVIL_BUDDY_IDLE_ANIMATIONS).toContain(idle);

    advance(ANVIL_BUDDY_BLINK_MAX_MS * 2);
    expect(result.current.animation).toBe(idle);

    act(() => result.current.done());
    expect(result.current.animation).toBeNull();
  });

  it("stays still in a hidden tab", () => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    const { result } = renderHook(() => useAnvilBuddyAnimation());

    advance(ANVIL_BUDDY_IDLE_MAX_MS * 3);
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

    advance(ANVIL_BUDDY_IDLE_MAX_MS * 3);
    expect(result.current.animation).toBeNull();
  });

  it("lets a bonk cut in, and an idle or a blink never cut a bonk short", () => {
    const { result } = renderHook(() => useAnvilBuddyAnimation());

    act(() => result.current.bonk());
    advance(ANVIL_BUDDY_IDLE_MAX_MS);
    expect(result.current.animation).toBe("bonk");

    act(() => result.current.done());
    advance(ANVIL_BUDDY_IDLE_MAX_MS);
    expect(result.current.animation).not.toBe("bonk");

    act(() => result.current.bonk());
    expect(result.current.animation).toBe("bonk");
  });

  it("perks up over an idle or a blink, but never over a bonk", () => {
    const { result } = renderHook(() => useAnvilBuddyAnimation());

    // The first idle comes later than any first blink.
    advance(ANVIL_BUDDY_BLINK_MAX_MS);
    expect(ANVIL_BUDDY_BLINKS).toContain(result.current.animation);
    act(() => result.current.perk());
    expect(result.current.animation).toBe("perk");

    act(() => result.current.done());
    advance(ANVIL_BUDDY_IDLE_MAX_MS);
    expect(ANVIL_BUDDY_IDLE_ANIMATIONS).toContain(result.current.animation);
    act(() => result.current.perk());
    expect(result.current.animation).toBe("perk");

    // Neither an idle nor a blink cuts the perk short.
    advance(ANVIL_BUDDY_IDLE_MAX_MS);
    expect(result.current.animation).toBe("perk");

    act(() => result.current.bonk());
    act(() => result.current.perk());
    expect(result.current.animation).toBe("bonk");
  });

  it("sleeps while told to, and wakes only for a pointer", () => {
    const { result } = renderHook(() => useAnvilBuddyAnimation({ asleep: true }));
    expect(result.current.animation).toBe("sleep");

    act(() => {
      vi.advanceTimersByTime(ANVIL_BUDDY_IDLE_MAX_MS * 2);
    });
    expect(result.current.animation).toBe("sleep");

    act(() => result.current.perk());
    expect(result.current.animation).toBe("perk");
    act(() => result.current.done());
    expect(result.current.animation).toBe("sleep");
  });
});
