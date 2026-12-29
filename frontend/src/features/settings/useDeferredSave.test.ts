import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { useDeferredSave } from "./useDeferredSave";

describe("useDeferredSave", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows each step at once but saves only where the drag ends", () => {
    const save = vi.fn<(value: number) => void>();
    const { result } = renderHook(() => useDeferredSave<number>(1, save));

    act(() => result.current[1](2));
    act(() => result.current[1](3));
    expect(result.current[0]).toBe(3);
    expect(save).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(save).toHaveBeenCalledExactlyOnceWith(3);
  });

  it("saves what is pending when its control goes away", () => {
    const save = vi.fn<(value: number) => void>();
    const { result, unmount } = renderHook(() => useDeferredSave<number>(1, save));

    act(() => result.current[1](5));
    unmount();

    expect(save).toHaveBeenCalledExactlyOnceWith(5);
  });

  it("drops a pending edit when cancelled", () => {
    const save = vi.fn<(value: number) => void>();
    const { result } = renderHook(() => useDeferredSave<number>(1, save));

    act(() => result.current[1](5));
    expect(result.current[0]).toBe(5);
    act(() => result.current[2]());
    expect(result.current[0]).toBe(1);

    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(save).not.toHaveBeenCalled();
  });
});
