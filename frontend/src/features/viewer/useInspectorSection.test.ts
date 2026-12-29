import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";
import { useInspectorSection } from "./useInspectorSection";

const STORAGE_KEY = "workspace-inspector-sections";

describe("useInspectorSection", () => {
  it("uses each section's default open state when nothing is stored", () => {
    const details = renderHook(() => useInspectorSection("details"));
    const metadata = renderHook(() => useInspectorSection("modelMetadata"));
    const workflow = renderHook(() => useInspectorSection("comfyWorkflow"));
    const related = renderHook(() => useInspectorSection("relatedFiles"));

    expect(details.result.current[0]).toBe(true);
    expect(metadata.result.current[0]).toBe(true);
    expect(workflow.result.current[0]).toBe(true);
    expect(related.result.current[0]).toBe(false);
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it("remembers toggled states independently across sections and remounts", () => {
    const details = renderHook(() => useInspectorSection("details"));
    const related = renderHook(() => useInspectorSection("relatedFiles"));

    act(() => details.result.current[1]());
    act(() => related.result.current[1]());

    expect(details.result.current[0]).toBe(false);
    expect(related.result.current[0]).toBe(true);
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}")).toEqual({
      details: false,
      relatedFiles: true,
    });

    details.unmount();
    related.unmount();

    const remountedDetails = renderHook(() => useInspectorSection("details"));
    const remountedRelated = renderHook(() => useInspectorSection("relatedFiles"));
    const untouchedWorkflow = renderHook(() => useInspectorSection("comfyWorkflow"));

    expect(remountedDetails.result.current[0]).toBe(false);
    expect(remountedRelated.result.current[0]).toBe(true);
    expect(untouchedWorkflow.result.current[0]).toBe(true);
  });

  it("falls back to defaults when stored values are malformed", () => {
    localStorage.setItem(STORAGE_KEY, "{not-json");
    expect(renderHook(() => useInspectorSection("details")).result.current[0]).toBe(true);
    expect(renderHook(() => useInspectorSection("relatedFiles")).result.current[0]).toBe(false);

    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ details: "no", relatedFiles: 1, comfyWorkflow: false }),
    );
    expect(renderHook(() => useInspectorSection("details")).result.current[0]).toBe(true);
    expect(renderHook(() => useInspectorSection("relatedFiles")).result.current[0]).toBe(false);
    expect(renderHook(() => useInspectorSection("comfyWorkflow")).result.current[0]).toBe(false);
  });
});
