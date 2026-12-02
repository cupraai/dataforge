import { describe, expect, it } from "vite-plus/test";
import { mediaItem } from "@/test/fixtures";
import { applyFileFilter } from "./query";
import { countQualityFindings, qualitySummary, worstQualitySeverity } from "./quality";
import type { QualityFinding } from "@/shared/types";

const SOFT: QualityFinding = { check: "soft", severity: "warning", message: "Soft." };
const CUT: QualityFinding = { check: "scene_cut", severity: "error", message: "Cut." };

describe("quality findings", () => {
  it("filters and counts only flagged files", () => {
    const flagged = mediaItem("soft.png", "C:/set", { quality_findings: [SOFT] });
    const clean = mediaItem("clean.png", "C:/set");

    expect(applyFileFilter([flagged, clean], "quality")).toEqual([flagged]);
    expect(countQualityFindings([flagged, clean])).toBe(1);
  });

  it("names one finding and counts several", () => {
    expect(qualitySummary([SOFT])).toBe("Soft or upscaled");
    expect(qualitySummary([SOFT, CUT])).toBe("2 findings");
  });

  it("reads as an error when any finding is one", () => {
    expect(worstQualitySeverity([SOFT])).toBe("warning");
    expect(worstQualitySeverity([SOFT, CUT])).toBe("error");
  });
});
