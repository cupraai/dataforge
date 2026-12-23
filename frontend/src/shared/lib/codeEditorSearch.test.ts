import { describe, expect, it, vi } from "vite-plus/test";
import { closeCodeEditorSearchPanel } from "./codeEditorSearch";

describe("closeCodeEditorSearchPanel", () => {
  it("returns false when no find bar is open", () => {
    const root = document.createElement("div");
    expect(closeCodeEditorSearchPanel(root)).toBe(false);
    expect(closeCodeEditorSearchPanel(null)).toBe(false);
  });

  it("closes an open find bar", () => {
    const root = document.createElement("div");
    root.innerHTML = '<div role="search"><button type="button" data-find-close></button></div>';
    const close = vi.fn<() => void>();
    root.querySelector("button")!.addEventListener("click", close);

    expect(closeCodeEditorSearchPanel(root)).toBe(true);
    expect(close).toHaveBeenCalledOnce();
  });
});
