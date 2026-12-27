import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { ANVIL_BUDDY_SCENES, SIDEBAR_IDLES, SIDEBAR_WAIT, type AnvilBuddyScene } from "./scenes";
import {
  BLINK_WAIT,
  DIZZY_PRESSES,
  PETTING_WAIT_MS,
  pickIdle,
  QUICK_PRESS_MS,
  randomDelay,
  useAnvilBuddyAnimation,
} from "./useAnvilBuddyAnimation";

const BLINKS = ["blink", "blink-twice"];
const SIDEBAR: AnvilBuddyScene = { idles: SIDEBAR_IDLES };
const [, IDLE_MAX_MS] = SIDEBAR_WAIT;
const [, BLINK_MAX_MS] = BLINK_WAIT;

describe("randomDelay", () => {
  it("waits between the minimum and the maximum", () => {
    expect(randomDelay([8000, 20_000], () => 0)).toBe(8000);
    expect(randomDelay([8000, 20_000], () => 0.999_999)).toBeLessThan(20_000);
    expect(randomDelay([8000, 20_000], () => 0.999_999)).toBeGreaterThan(19_000);
  });
});

describe("pickIdle", () => {
  it("never repeats the previous idle, unless it is the only one", () => {
    for (const previous of SIDEBAR_IDLES) {
      for (let at = 0; at < 1; at += 0.05) {
        expect(pickIdle(previous, SIDEBAR, () => at)).not.toBe(previous);
      }
    }
    expect(pickIdle("lens", { idles: ["lens"] })).toBe("lens");
    expect(pickIdle(null, {})).toBeNull();
  });

  it("can reach every idle", () => {
    const picked = SIDEBAR_IDLES.map((_, index) =>
      pickIdle(null, SIDEBAR, () => index / SIDEBAR_IDLES.length),
    );
    expect(new Set(picked).size).toBe(SIDEBAR_IDLES.length);
  });

  it("gives work every other turn", () => {
    const scene: AnvilBuddyScene = { idles: SIDEBAR_IDLES, work: ["shift"] };
    expect(pickIdle(null, scene)).toBe("shift");
    expect(pickIdle("hop", scene)).toBe("shift");
    expect(SIDEBAR_IDLES).toContain(pickIdle("shift", scene));
  });
});

describe("useAnvilBuddyAnimation", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function advance(ms: number) {
    act(() => {
      vi.advanceTimersByTime(ms);
    });
  }

  function setup(scene: AnvilBuddyScene = SIDEBAR) {
    const { result, rerender } = renderHook(
      (next: AnvilBuddyScene) => useAnvilBuddyAnimation(next),
      {
        initialProps: scene,
      },
    );
    return {
      playing: () => result.current.animation,
      done: () => act(() => result.current.onDone()),
      press: () => act(() => result.current.onPointerDown()),
      enter: () => act(() => result.current.onPointerEnter()),
      leave: () => act(() => result.current.onPointerLeave()),
      rerender,
    };
  }

  it("blinks every so often, and clears the blink when done", () => {
    const buddy = setup();
    expect(buddy.playing()).toBeNull();

    advance(BLINK_MAX_MS);
    expect(BLINKS).toContain(buddy.playing());

    buddy.done();
    expect(buddy.playing()).toBeNull();
  });

  it("plays an idle now and then, cutting a blink short but never cut short by one", () => {
    const buddy = setup();

    // Blinks come first and are never cleared here, so the idle has to cut in.
    advance(IDLE_MAX_MS);
    const idle = buddy.playing();
    expect(SIDEBAR_IDLES).toContain(idle);

    advance(BLINK_MAX_MS * 2);
    expect(buddy.playing()).toBe(idle);
  });

  it("joins in on a job that started during the wait", () => {
    const buddy = setup();
    buddy.rerender({ idles: SIDEBAR_IDLES, work: ["shift"] });
    advance(IDLE_MAX_MS);
    expect(buddy.playing()).toBe("shift");
  });

  it("stays still in a hidden tab", () => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    const buddy = setup();
    advance(IDLE_MAX_MS * 3);
    expect(buddy.playing()).toBeNull();
  });

  it("stays still under reduced motion", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("reduce") }));
    const buddy = setup();
    advance(IDLE_MAX_MS * 3);
    expect(buddy.playing()).toBeNull();
  });

  it("bonks and boings by turns, and nothing cuts a strike short", () => {
    const buddy = setup();
    buddy.press();
    expect(buddy.playing()).toBe("bonk");

    advance(QUICK_PRESS_MS);
    buddy.press();
    buddy.enter();
    advance(IDLE_MAX_MS);
    expect(buddy.playing()).toBe("bonk");

    buddy.done();
    buddy.press();
    expect(buddy.playing()).toBe("boing");
    buddy.done();
    advance(QUICK_PRESS_MS);
    buddy.press();
    expect(buddy.playing()).toBe("bonk");
  });

  it("gets dizzy from quick presses only", () => {
    const buddy = setup();
    const pressAll = (pause: number) => {
      for (let i = 0; i < DIZZY_PRESSES; i += 1) {
        buddy.press();
        advance(pause);
      }
    };
    pressAll(QUICK_PRESS_MS);
    expect(buddy.playing()).toBe("bonk");

    pressAll(100);
    expect(buddy.playing()).toBe("dizzy");
    buddy.press();
    expect(buddy.playing()).toBe("dizzy");
  });

  it("perks up over an idle or a blink", () => {
    const buddy = setup();
    advance(BLINK_MAX_MS);
    expect(BLINKS).toContain(buddy.playing());
    buddy.enter();
    expect(buddy.playing()).toBe("perk");

    // Neither an idle nor a blink cuts the perk short.
    advance(IDLE_MAX_MS);
    expect(buddy.playing()).toBe("perk");
  });

  it("is petted while the pointer rests on it, until it leaves", () => {
    const buddy = setup();
    buddy.enter();
    buddy.done();
    expect(buddy.playing()).toBeNull();
    advance(PETTING_WAIT_MS);
    expect(buddy.playing()).toBe("petting");

    buddy.leave();
    expect(buddy.playing()).toBeNull();
    advance(PETTING_WAIT_MS);
    expect(buddy.playing()).not.toBe("petting");
  });

  it("sleeps through everything but a pointer", () => {
    const buddy = setup({ rest: "sleep" });
    advance(IDLE_MAX_MS * 2);
    expect(buddy.playing()).toBe("sleep");

    buddy.enter();
    expect(buddy.playing()).toBe("perk");
    buddy.leave();
    buddy.done();
    expect(buddy.playing()).toBe("sleep");
  });

  it("plays soon in an empty folder and again later, but celebrates a cleared queue once", () => {
    /** The seconds at which the buddy began one of the scene's idles. */
    function idleSeconds(scene: AnvilBuddyScene): number[] {
      const buddy = setup(scene);
      return Array.from({ length: 100 }, (_, second) => second).filter(() => {
        advance(1000);
        const playing = buddy.playing();
        if (playing) buddy.done();
        return playing !== null && scene.idles?.includes(playing);
      });
    }
    const folder = idleSeconds(ANVIL_BUDDY_SCENES["empty-folder"]);
    expect(folder[0]).toBeLessThan(2);
    expect(folder.length).toBeGreaterThan(2);
    const cleared = idleSeconds(ANVIL_BUDDY_SCENES["queue-cleared"]);
    expect(cleared).toHaveLength(1);
  });
});
