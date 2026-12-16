import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { BUSY_FAVICON, useBusyFavicon } from "./useBusyFavicon";

describe("useBusyFavicon", () => {
  let link: HTMLLinkElement;

  beforeEach(() => {
    link = document.createElement("link");
    link.rel = "icon";
    link.setAttribute("href", "/favicon.svg");
    document.head.append(link);
  });

  afterEach(() => {
    link.remove();
  });

  it("shows the busy icon while busy and the usual one again after", () => {
    const { rerender } = renderHook(({ busy }) => useBusyFavicon(busy), {
      initialProps: { busy: false },
    });
    expect(link.getAttribute("href")).toBe("/favicon.svg");

    rerender({ busy: true });
    expect(link.getAttribute("href")).toBe(BUSY_FAVICON);

    rerender({ busy: false });
    expect(link.getAttribute("href")).toBe("/favicon.svg");
  });

  it("puts the usual icon back when unmounted while busy", () => {
    const { unmount } = renderHook(() => useBusyFavicon(true));
    expect(link.getAttribute("href")).toBe(BUSY_FAVICON);

    unmount();
    expect(link.getAttribute("href")).toBe("/favicon.svg");
  });
});
