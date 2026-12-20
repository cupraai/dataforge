import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";
import { useScrollViewport } from "./useScrollViewport";

describe("useScrollViewport", () => {
  it("reads a jump back at once, so the rows it reveals draw before the next frame", () => {
    const element = document.createElement("div");
    Object.defineProperty(element, "scrollTop", { value: 0, writable: true });
    const { result } = renderHook(() => useScrollViewport(element));

    act(() => result.current.scrollTo(900));

    expect(result.current.viewport.scrollTop).toBe(900);
  });
});
