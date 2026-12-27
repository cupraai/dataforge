import { describe, expect, it } from "vite-plus/test";
import { SIZE_FIT_CASES } from "@/test/parityCases";
import { fittedSize } from "./sizeFit";

describe("fittedSize", () => {
  it("reproduces every answer backend/dataforge/platform/imaging/size_fit.py gives", () => {
    expect(SIZE_FIT_CASES.length).toBeGreaterThanOrEqual(18);
    for (const { size, fit, even, expected } of SIZE_FIT_CASES) {
      expect(fittedSize(size, fit, even)).toEqual(expected);
    }
  });
});
