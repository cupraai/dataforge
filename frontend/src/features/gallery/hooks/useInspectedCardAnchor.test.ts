import { fireEvent, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";
import { useInspectedCardAnchor } from "./useInspectedCardAnchor";

const PATH = "C:\\Photos\\card.png";

/** jsdom has no layout: the test sets the offset as the browser's clamp or the user would. */
function scroller(scrollTop: number): HTMLElement {
  const element = document.createElement("div");
  Object.defineProperty(element, "scrollTop", { value: scrollTop, writable: true });
  return element;
}

function renderAnchor(element: HTMLElement, top: number) {
  const scrollTo = vi.fn<(offset: number) => void>((offset) => {
    element.scrollTop = offset;
  });
  const hook = renderHook(
    (props: { layoutKey: string; top: number }) =>
      useInspectedCardAnchor(element, PATH, props.layoutKey, () => props.top, scrollTo),
    { initialProps: { layoutKey: "wide", top } },
  );
  return { ...hook, scrollTo };
}

describe("useInspectedCardAnchor", () => {
  it("keeps the card in place when the shorter layout has already clamped the offset", () => {
    const element = scroller(2000);
    const { rerender, scrollTo } = renderAnchor(element, 2100);

    // Laying out the shorter gallery clamps scrollTop before its scroll event arrives.
    element.scrollTop = 400;
    rerender({ layoutKey: "narrow", top: 1500 });

    expect(scrollTo).toHaveBeenLastCalledWith(2000 + 1500 - 2100);
  });

  it("holds the card while rows measured after the reflow move it, until the user scrolls", () => {
    const element = scroller(300);
    const { rerender, scrollTo } = renderAnchor(element, 500);

    rerender({ layoutKey: "narrow", top: 800 });
    expect(scrollTo).toHaveBeenLastCalledWith(600);
    // A row above the card measured a commit later moves it again.
    rerender({ layoutKey: "narrow", top: 900 });
    expect(scrollTo).toHaveBeenLastCalledWith(700);

    fireEvent.wheel(element);
    rerender({ layoutKey: "narrow", top: 1000 });
    expect(scrollTo).toHaveBeenCalledTimes(2);
  });
});
