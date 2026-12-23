import { describe, expect, it } from "vite-plus/test";
import type { Subfolder } from "@/shared/types";
import { folderCardLabel, folderFindings } from "./folderCards";

function makeFolder(overrides: Partial<Subfolder> = {}): Subfolder {
  return {
    name: "Album",
    path: "C:\\Photos\\Album",
    hidden: false,
    file_count: 2,
    captioned_count: 1,
    issue_count: 0,
    duplicate_count: 0,
    cover: [],
    ...overrides,
  };
}

describe("folderFindings", () => {
  it("counts caption issues, singular and plural", () => {
    expect(folderFindings(makeFolder({ issue_count: 1 }))).toEqual(["1 caption issue"]);
    expect(folderFindings(makeFolder({ issue_count: 3 }))).toEqual(["3 caption issues"]);
  });

  it("does not report duplicates", () => {
    expect(folderFindings(makeFolder({ duplicate_count: 4 }))).toEqual([]);
    expect(folderFindings(makeFolder({ issue_count: 2, duplicate_count: 4 }))).toEqual([
      "2 caption issues",
    ]);
  });

  it("reports nothing while the counts have not arrived", () => {
    const pending = makeFolder({ issue_count: null, duplicate_count: null });

    expect(folderFindings(pending)).toEqual([]);
  });
});

describe("folderCardLabel", () => {
  it("appends the findings to the name, and only then", () => {
    expect(folderCardLabel(makeFolder({ name: "Clean" }))).toBe("Clean");
    expect(folderCardLabel(makeFolder({ name: "Needs review", issue_count: 3 }))).toBe(
      "Needs review (3 caption issues)",
    );
  });
});
