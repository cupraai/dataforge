import { act, fireEvent, renderHook } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { DRAFT_GESTURE_MS, useDraftHistory } from "./useDraftHistory";

function setup(initial: { scope: string | null; baseline?: unknown } = { scope: "a.png" }) {
  return renderHook(
    ({ scope, baseline }: { scope: string | null; baseline?: unknown }) => {
      const [draft, setDraft] = useState({ brightness: 0 });
      const history = useDraftHistory(draft, setDraft, scope, baseline ?? null);
      return { draft, setDraft, ...history };
    },
    { initialProps: initial },
  );
}

/** Moves the clock past a gesture, so the next change is its own step. */
function pause() {
  vi.advanceTimersByTime(DRAFT_GESTURE_MS + 1);
}

describe("useDraftHistory", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("undoes and redoes each change", () => {
    const { result } = setup();

    act(() => result.current.setDraft({ brightness: 10 }));
    pause();
    act(() => result.current.setDraft({ brightness: 20 }));

    act(() => void result.current.undo());
    expect(result.current.draft).toEqual({ brightness: 10 });
    act(() => void result.current.undo());
    expect(result.current.draft).toEqual({ brightness: 0 });
    expect(result.current.canUndo).toBe(false);

    act(() => void result.current.redo());
    expect(result.current.draft).toEqual({ brightness: 10 });
    expect(result.current.canRedo).toBe(true);
  });

  it("folds one gesture's rapid changes into a single step", () => {
    const { result } = setup();

    for (const brightness of [5, 10, 15, 20]) {
      act(() => result.current.setDraft({ brightness }));
      vi.advanceTimersByTime(30);
    }
    act(() => void result.current.undo());

    expect(result.current.draft).toEqual({ brightness: 0 });
  });

  it("makes a drag one step, also when it rests on the way", () => {
    const { result } = setup();

    act(() => result.current.setDraft({ brightness: 5 }));
    pause();
    fireEvent.pointerDown(document.body);
    for (const brightness of [10, 15, 20]) {
      act(() => result.current.setDraft({ brightness }));
      pause();
    }
    fireEvent.pointerUp(document.body);
    act(() => result.current.setDraft({ brightness: 30 }));

    act(() => void result.current.undo());
    expect(result.current.draft).toEqual({ brightness: 20 });
    act(() => void result.current.undo());
    expect(result.current.draft).toEqual({ brightness: 5 });
  });

  it("drops what was undone once a new change is made", () => {
    const { result } = setup();

    act(() => result.current.setDraft({ brightness: 10 }));
    act(() => void result.current.undo());
    pause();
    act(() => result.current.setDraft({ brightness: 30 }));

    expect(result.current.canRedo).toBe(false);
  });

  it("starts over for a new file", () => {
    const { result, rerender } = setup();

    act(() => result.current.setDraft({ brightness: 10 }));
    rerender({ scope: "b.png" });

    expect(result.current.canUndo).toBe(false);
  });

  it("starts over once the stored edit changes, as Apply does", () => {
    const { result, rerender } = setup({ scope: "a.png", baseline: "first" });

    act(() => result.current.setDraft({ brightness: 10 }));
    rerender({ scope: "a.png", baseline: "applied" });

    expect(result.current.canUndo).toBe(false);
  });

  it("records nothing before the editor is ready, such as the draft it opens on", () => {
    const { result, rerender } = setup({ scope: null });

    act(() => result.current.setDraft({ brightness: 40 }));
    rerender({ scope: "a.png" });

    expect(result.current.canUndo).toBe(false);
  });

  it("keeps the latest 50 steps", () => {
    const { result } = setup();

    for (let brightness = 1; brightness <= 60; brightness += 1) {
      pause();
      act(() => result.current.setDraft({ brightness }));
    }
    let undone = 0;
    while (result.current.canUndo) {
      act(() => void result.current.undo());
      undone += 1;
    }

    expect(undone).toBe(50);
    expect(result.current.draft).toEqual({ brightness: 10 });
  });
});
