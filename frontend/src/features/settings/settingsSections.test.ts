import { describe, expect, it } from "vite-plus/test";
import { findSettings } from "./settingsSections";

const found = (query: string) => findSettings(query).map((hit) => `${hit.label} (${hit.where})`);

describe("findSettings", () => {
  it("finds a setting by its name and says which page it stands on", () => {
    expect(found("repeat")).toEqual(["Repeat penalty (Sampling)"]);
    expect(findSettings("fizgig url")[0]).toMatchObject({
      section: "integrations",
      page: "trainers",
    });
  });

  it("finds everything on a page by the page's name", () => {
    expect(found("storage")).toContain("Cache limit (Storage)");
    expect(found("storage")).toContain("Storage (Data)");
  });

  it("wants every word, in any order", () => {
    expect(found("sampling top")).toEqual(["Top-p (Sampling)"]);
    expect(found("nothing like this")).toEqual([]);
  });

  it("finds settings by documented search aliases", () => {
    expect(found("draft caption")).toEqual(["Draft threshold (Server)"]);
    expect(found("draft caption threshold")).toEqual(["Draft threshold (Server)"]);
    expect(findSettings("draft caption")[0]).toMatchObject({
      section: "vision",
      page: "server",
    });
    expect(found("continuous batching")).toEqual([
      "Parallel requests (Server)",
      "Parallel video requests (Server)",
    ]);
  });
});
