import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import * as api from "@/entities/asset/api/quality";
import { makeItem } from "@/test/galleryItemDialog";
import { useQualityKeep } from "./useQualityKeep";

describe("useQualityKeep", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("hides kept findings, and shows the findings of a later check", async () => {
    vi.spyOn(api, "dismissQualityFindings").mockResolvedValue({ cleared: [], failed: [] });
    const flagged = makeItem("sunset.png", {
      review: { quality_findings: [{ check: "noise", severity: "warning", message: "Noisy." }] },
    });
    const { result, rerender } = renderHook(({ item }) => useQualityKeep(item, undefined), {
      initialProps: { item: flagged },
    });
    expect(result.current.shown).toBe(true);

    await act(() => result.current.keep());
    expect(result.current.shown).toBe(false);

    rerender({
      item: makeItem("sunset.png", {
        review: {
          quality_findings: [{ check: "dark", severity: "error", message: "Too dark to train." }],
        },
      }),
    });
    expect(result.current.shown).toBe(true);
  });
});
