import { describe, expect, it } from "vite-plus/test";
import { isJsonCaption, jsonCaptionError } from "./jsonCaption";

describe("isJsonCaption", () => {
  it("reads a caption that opens with a brace as JSON", () => {
    expect(isJsonCaption('  \n{"a": 1}', ".txt")).toBe(true);
    expect(isJsonCaption("{", null)).toBe(true);
  });

  it("keeps prose and bracketed tags as text", () => {
    expect(isJsonCaption("A lighthouse at dusk.", ".txt")).toBe(false);
    expect(isJsonCaption("[style] a lighthouse", ".txt")).toBe(false);
    expect(isJsonCaption("", null)).toBe(false);
  });

  it("treats anything in a .json sidecar as JSON", () => {
    expect(isJsonCaption("", ".json")).toBe(true);
    expect(isJsonCaption("not json yet", ".json")).toBe(true);
  });
});

describe("jsonCaptionError", () => {
  it("is null for valid or blank text", () => {
    expect(jsonCaptionError('{"a": [1, 2]}')).toBeNull();
    expect(jsonCaptionError("   ")).toBeNull();
  });

  it("names the line and column of the problem", () => {
    expect(jsonCaptionError('{\n  "a": 1\n  "b": 2\n}')).toMatch(/line 3, column 3$/);
  });

  it("reports a cut-off document", () => {
    expect(jsonCaptionError('{"a": ')).toMatch(/end of input/);
  });
});
