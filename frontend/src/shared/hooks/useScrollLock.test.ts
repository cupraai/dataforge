import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { getScrollLockDepth, resetScrollLockManagerForTests } from "./scrollLockManager";
import { settleScrollPosition } from "@/shared/lib/scrollSettle";
import { useScrollLock } from "./useScrollLock";

describe("useScrollLock", () => {
  afterEach(() => {
    resetScrollLockManagerForTests();
    document.documentElement.className = "";
    document.body.style.paddingRight = "";
  });

  it("does not block wheel events inside data-scroll-lock-allow regions", () => {
    const scrollHost = document.createElement("main");
    scrollHost.className = "main";
    document.body.appendChild(scrollHost);

    const allowed = document.createElement("div");
    allowed.setAttribute("data-scroll-lock-allow", "");
    const scroller = document.createElement("div");
    scroller.className = "cm-scroller";
    Object.defineProperty(scroller, "clientHeight", { configurable: true, value: 100 });
    Object.defineProperty(scroller, "scrollHeight", { configurable: true, value: 100 });
    scroller.appendChild(document.createElement("p"));
    allowed.appendChild(scroller);
    scrollHost.appendChild(allowed);

    renderHook(() =>
      useScrollLock(true, "folder-instructions-dialog-open", { current: scrollHost }),
    );

    const wheel = new WheelEvent("wheel", { deltaY: 120, bubbles: true, cancelable: true });
    const preventDefault = vi.spyOn(wheel, "preventDefault");

    scroller.dispatchEvent(wheel);

    expect(preventDefault).not.toHaveBeenCalled();

    scrollHost.remove();
  });

  it("does not block wheel events on CodeMirror scrollers", () => {
    const scrollHost = document.createElement("main");
    scrollHost.className = "main";
    document.body.appendChild(scrollHost);

    const scroller = document.createElement("div");
    scroller.className = "cm-scroller";
    Object.defineProperty(scroller, "clientHeight", { configurable: true, value: 100 });
    Object.defineProperty(scroller, "scrollHeight", { configurable: true, value: 200 });
    scroller.appendChild(document.createElement("p"));
    scrollHost.appendChild(scroller);

    renderHook(() => useScrollLock(true, "gallery-item-dialog-open", { current: scrollHost }));

    const wheel = new WheelEvent("wheel", { deltaY: 120, bubbles: true, cancelable: true });
    const preventDefault = vi.spyOn(wheel, "preventDefault");

    scroller.dispatchEvent(wheel);

    expect(preventDefault).not.toHaveBeenCalled();

    scrollHost.remove();
  });

  it("blocks wheel events outside data-scroll-lock-allow regions", () => {
    const scrollHost = document.createElement("main");
    scrollHost.className = "main";
    document.body.appendChild(scrollHost);

    renderHook(() =>
      useScrollLock(true, "folder-instructions-dialog-open", { current: scrollHost }),
    );

    const wheel = new WheelEvent("wheel", { deltaY: 120, bubbles: true, cancelable: true });
    const preventDefault = vi.spyOn(wheel, "preventDefault");

    scrollHost.dispatchEvent(wheel);

    expect(preventDefault).toHaveBeenCalled();

    scrollHost.remove();
  });

  it("shares one wheel listener across nested hooks", () => {
    const addSpy = vi.spyOn(document, "addEventListener");
    const removeSpy = vi.spyOn(document, "removeEventListener");

    expect(getScrollLockDepth()).toBe(0);
    const first = renderHook(() => useScrollLock(true, "gallery-item-dialog-open"));
    expect(getScrollLockDepth()).toBe(1);

    const second = renderHook(() => useScrollLock(true, "dialog-open"));
    expect(getScrollLockDepth()).toBe(2);

    const wheelAdds = addSpy.mock.calls.filter(([eventName]) => eventName === "wheel");
    expect(wheelAdds).toHaveLength(1);
    expect(document.documentElement.classList.contains("gallery-item-dialog-open")).toBe(false);
    expect(document.documentElement.classList.contains("dialog-open")).toBe(true);

    second.unmount();
    expect(getScrollLockDepth()).toBe(1);
    expect(document.documentElement.classList.contains("dialog-open")).toBe(false);
    expect(document.documentElement.classList.contains("gallery-item-dialog-open")).toBe(true);

    first.unmount();
    expect(getScrollLockDepth()).toBe(0);
    expect(document.documentElement.classList.contains("gallery-item-dialog-open")).toBe(false);
    const wheelRemoves = removeSpy.mock.calls.filter(([eventName]) => eventName === "wheel");
    expect(wheelRemoves).toHaveLength(1);
  });

  it("updates the lock class without releasing the handle", () => {
    const removeSpy = vi.spyOn(document, "removeEventListener");
    const { rerender } = renderHook(
      ({ lockClass }: { lockClass: "gallery-item-dialog-open" | "issue-resolver-dialog-open" }) =>
        useScrollLock(true, lockClass),
      { initialProps: { lockClass: "gallery-item-dialog-open" } },
    );

    expect(document.documentElement.classList.contains("gallery-item-dialog-open")).toBe(true);

    rerender({ lockClass: "issue-resolver-dialog-open" });
    expect(document.documentElement.classList.contains("gallery-item-dialog-open")).toBe(false);
    expect(document.documentElement.classList.contains("issue-resolver-dialog-open")).toBe(true);
    const wheelRemoves = removeSpy.mock.calls.filter(([eventName]) => eventName === "wheel");
    expect(wheelRemoves).toHaveLength(0);
  });

  it("keeps a new scroll position settled while a closing drawer still holds the lock", () => {
    const scrollHost = document.createElement("main");
    scrollHost.className = "main";
    scrollHost.scrollTop = 1200;
    document.body.appendChild(scrollHost);

    const view = renderHook(() => useScrollLock(true, "jobs-dialog-open", { current: scrollHost }));

    // A drawer navigates to another folder before its exit animation unmounts the lock.
    const cancel = settleScrollPosition(scrollHost, 0);
    expect(scrollHost.scrollTop).toBe(0);

    view.unmount();
    cancel();

    expect(scrollHost.scrollTop).toBe(0);
    scrollHost.remove();
  });
});
