import { describe, expect, it } from "vite-plus/test";
import { parseNumber, readScaled, withDecimalPoint } from "./numberText";

describe("numberText", () => {
  it("reads a number and the unit after it", () => {
    expect(parseNumber("1,5 s")).toEqual({ value: 1.5, suffix: "s" });
    expect(parseNumber("−3 dB")).toEqual({ value: -3, suffix: "db" });
    expect(parseNumber("1.25×")).toEqual({ value: 1.25, suffix: "×" });
    expect(readScaled(100)("35%")).toBe(0.35);
  });

  it("refuses text that is not one number", () => {
    for (const text of ["", "abc", "1.2.3", "5 - 3", "--1"]) {
      expect(parseNumber(text)).toBeNull();
    }
    expect(readScaled(1)("half")).toBeNull();
  });

  it("puts a point only where a single comma is a decimal one", () => {
    expect(withDecimalPoint("2,5")).toBe("2.5");
    expect(withDecimalPoint("-0,25")).toBe("-0.25");
    expect(withDecimalPoint("1,000,000")).toBe("1,000,000");
    expect(withDecimalPoint("2,")).toBe("2,");
  });
});
