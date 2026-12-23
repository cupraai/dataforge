import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";
import { useGallerySelection } from "./useGallerySelection";

describe("useGallerySelection", () => {
  it("selects while anything is selected", () => {
    const { result } = renderHook(() => useGallerySelection());

    act(() => {
      result.current.toggleSelectedPath("/photos/a.png");
      result.current.toggleSelectedPath("/photos/b.png");
    });

    expect(result.current.selectionMode).toBe(true);
    expect(result.current.selectedPathsList).toEqual(["/photos/a.png", "/photos/b.png"]);
  });

  it("stops selecting when the selection is cleared", () => {
    const { result } = renderHook(() => useGallerySelection());

    act(() => {
      result.current.toggleSelectedPath("/photos/a.png");
      result.current.clearSelectedPaths();
    });

    expect(result.current.selectionMode).toBe(false);
    expect(result.current.selectedPathsList).toEqual([]);
  });

  // A click on a file selects it while this is on, and opens it otherwise.
  it("stops selecting once the last file is deselected", () => {
    const { result } = renderHook(() => useGallerySelection());

    act(() => result.current.toggleSelectedPath("/photos/a.png"));
    expect(result.current.selectionMode).toBe(true);
    act(() => result.current.toggleSelectedPath("/photos/a.png"));
    expect(result.current.selectionMode).toBe(false);
  });

  it("adds to the selection rather than replacing it when selecting all", () => {
    const { result } = renderHook(() => useGallerySelection());

    // "All" gets only visible paths, so a replace would drop off-screen selections.
    act(() => {
      result.current.selectAllPaths(["/photos/a.png"]);
      result.current.selectAllPaths(["/photos/b.png"]);
    });

    expect(result.current.selectedPathsList).toEqual(["/photos/a.png", "/photos/b.png"]);
  });

  it("inverts the given paths and leaves anything else selected", () => {
    const { result } = renderHook(() => useGallerySelection());

    act(() => {
      result.current.selectAllPaths(["/photos/a.png", "/photos/hidden.png"]);
      result.current.invertSelectedPaths(["/photos/a.png", "/photos/b.png"]);
    });

    expect(result.current.selectedPathsList).toEqual(["/photos/hidden.png", "/photos/b.png"]);
  });

  it("removes only the deleted paths from the current selection", () => {
    const { result } = renderHook(() => useGallerySelection());

    act(() => {
      result.current.toggleSelectedPath("/photos/a.png");
      result.current.toggleSelectedPath("/photos/b.png");
      result.current.removeSelectedPaths(["/photos/a.png"]);
    });

    expect(result.current.selectedPathsList).toEqual(["/photos/b.png"]);
  });

  it("clears everything on folder reset", () => {
    const { result } = renderHook(() => useGallerySelection());

    act(() => {
      result.current.toggleSelectedPath("/photos/a.png");
      result.current.clearSelection();
    });

    expect(result.current.selectionMode).toBe(false);
    expect(result.current.selectedPathsList).toEqual([]);
  });
});
