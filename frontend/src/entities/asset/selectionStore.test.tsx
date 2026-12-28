import { act, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";
import {
  useFolderResetToken,
  useIsPathSelected,
  useSelectionMode,
  useSelectionStore,
} from "./selectionStore";

describe("selectionStore", () => {
  it("preserves hidden selections across selectAll and invert while clearing on folder reset", () => {
    const store = useSelectionStore.getState();
    store.toggle("/photos/hidden.png");
    store.selectAll(["/photos/a.png"]);
    expect([...useSelectionStore.getState().selectedPaths]).toEqual([
      "/photos/hidden.png",
      "/photos/a.png",
    ]);

    // Inverting only visible paths leaves hidden selection intact.
    store.invert(["/photos/a.png", "/photos/b.png"]);
    expect([...useSelectionStore.getState().selectedPaths]).toEqual([
      "/photos/hidden.png",
      "/photos/b.png",
    ]);

    const tokenBefore = useSelectionStore.getState().folderResetToken;
    store.resetFolder();
    expect(useSelectionStore.getState().folderResetToken).toBe(tokenBefore + 1);
    expect(useSelectionStore.getState().selectedPaths.size).toBe(0);
  });

  it("extends Shift+click ranges additively without moving the anchor", () => {
    const ordered = ["/p/1.png", "/p/2.png", "/p/3.png", "/p/4.png"];
    const store = useSelectionStore.getState();

    store.toggle("/p/2.png");
    store.selectRange(ordered, "/p/4.png");
    expect([...useSelectionStore.getState().selectedPaths]).toEqual([
      "/p/2.png",
      "/p/3.png",
      "/p/4.png",
    ]);

    // Second Shift+click still anchors at /p/2.png and adds /p/1.png.
    store.selectRange(ordered, "/p/1.png");
    expect(useSelectionStore.getState().selectedPaths.has("/p/1.png")).toBe(true);
    expect(useSelectionStore.getState().selectedPaths.has("/p/4.png")).toBe(true);

    // Replace scopes strictly to the requested subset.
    store.replace(["/p/3.png"]);
    expect([...useSelectionStore.getState().selectedPaths]).toEqual(["/p/3.png"]);

    // Removing absent paths keeps the same Set reference.
    const refBefore = useSelectionStore.getState().selectedPaths;
    store.remove(["/p/missing.png"]);
    expect(useSelectionStore.getState().selectedPaths).toBe(refBefore);
  });

  it("falls back to the clicked item when selectRange has no visible anchor or targets itself", () => {
    const ordered = ["/p/1.png", "/p/2.png", "/p/3.png"];
    const store = useSelectionStore.getState();

    store.resetFolder();
    store.selectRange(ordered, "/p/2.png");
    expect([...useSelectionStore.getState().selectedPaths]).toEqual(["/p/2.png"]);

    // Anchor persists when filtered out; Shift+click selects only the clicked item.
    store.resetFolder();
    store.toggle("/p/hidden.png");
    store.selectRange(ordered, "/p/3.png");
    expect([...useSelectionStore.getState().selectedPaths]).toEqual(["/p/hidden.png", "/p/3.png"]);

    store.resetFolder();
    store.toggle("/p/2.png");
    store.selectRange(ordered, "/p/2.png");
    expect([...useSelectionStore.getState().selectedPaths]).toEqual(["/p/2.png"]);
  });

  it("re-renders only the card subscribed to the toggled path", () => {
    const onRenderA = vi.fn<(selected: boolean) => void>();
    const onRenderB = vi.fn<(selected: boolean) => void>();

    function CardProbe({
      path,
      onRender,
    }: {
      path: string;
      onRender: (selected: boolean) => void;
    }) {
      const selected = useIsPathSelected(path);
      onRender(selected);
      return <span>{`${path}:${selected}`}</span>;
    }

    function ModeProbe() {
      const mode = useSelectionMode();
      const token = useFolderResetToken();
      return <span data-testid="mode">{`${mode}:${token}`}</span>;
    }

    const { getByTestId } = render(
      <>
        <ModeProbe />
        <CardProbe path="/photos/a.png" onRender={onRenderA} />
        <CardProbe path="/photos/b.png" onRender={onRenderB} />
      </>,
    );

    expect(getByTestId("mode")).toHaveTextContent("false:0");
    onRenderA.mockClear();
    onRenderB.mockClear();

    act(() => {
      useSelectionStore.getState().toggle("/photos/a.png");
    });

    expect(getByTestId("mode")).toHaveTextContent("true:0");
    expect(onRenderA).toHaveBeenCalledExactlyOnceWith(true);
    expect(onRenderB).not.toHaveBeenCalled();
  });
});
