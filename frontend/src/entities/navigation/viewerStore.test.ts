import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";
import {
  successorPath,
  useInspectedPath,
  useViewerEditExpanded,
  useViewerFocusView,
  useViewerOpenIntent,
  useViewerStore,
} from "./viewerStore";

describe("viewerStore", () => {
  it("opens, renames, removes with successor selection, and closes cleanly", () => {
    const { result } = renderHook(() => ({
      path: useInspectedPath(),
      intent: useViewerOpenIntent(),
      editExpanded: useViewerEditExpanded(),
    }));

    expect(result.current.path).toBeNull();

    act(() => {
      useViewerStore
        .getState()
        .open("/photos/b.png", ["/photos/a.png", "/photos/b.png", "/photos/c.png"], {
          mode: "edit",
        });
    });
    expect(result.current.path).toBe("/photos/b.png");
    expect(result.current.intent).toEqual({ mode: "edit" });

    // Removing the current item advances to the next survivor.
    act(() => {
      useViewerStore.getState().removePaths(["/photos/b.png"]);
    });
    expect(result.current.path).toBe("/photos/c.png");

    // Renaming updates both selectedPath and navigationPaths.
    act(() => {
      useViewerStore.getState().renamePath("/photos/c.png", "/photos/c-renamed.png");
    });
    expect(result.current.path).toBe("/photos/c-renamed.png");
    expect(useViewerStore.getState().navigationPaths).toEqual([
      "/photos/a.png",
      "/photos/c-renamed.png",
    ]);

    // Removing the last item falls back to the nearest earlier survivor.
    act(() => {
      useViewerStore.getState().removePaths(["/photos/c-renamed.png"]);
    });
    expect(result.current.path).toBe("/photos/a.png");

    // Removing the final remaining item closes selection.
    act(() => {
      useViewerStore.getState().removePaths(["/photos/a.png"]);
    });
    expect(result.current.path).toBeNull();

    act(() => {
      useViewerStore.getState().setEditExpanded(true);
    });
    expect(result.current.editExpanded).toBe(true);
  });

  it("hydrates and persists focusView via localStorage", () => {
    window.localStorage.setItem("gallery-focus-view", "true");
    const { result } = renderHook(() => useViewerFocusView());
    expect(result.current).toBe(true);

    act(() => {
      useViewerStore.getState().setFocusView(false);
    });
    expect(result.current).toBe(false);
    expect(window.localStorage.getItem("gallery-focus-view")).toBe("false");
  });

  it("computes next survivor or nearest previous survivor with successorPath", () => {
    const paths = ["a", "b", "c"];
    expect(successorPath(paths, "b", (p) => p !== "b")).toBe("c");
    expect(successorPath(paths, "c", (p) => p !== "c")).toBe("b");
    expect(successorPath(paths, "a", () => false)).toBeNull();
  });
});
