import { describe, expect, it } from "vite-plus/test";
import { HOME_PATH, mediaItem } from "@/test/fixtures";
import { processModels, type ModelQuery } from "@/entities/folder/models";
import { splitModels } from "./models";

const NO_QUERY: ModelQuery = {
  searchQuery: "",
  searchRegex: false,
  sort: "name-asc",
};

function model(name: string, modifiedAt: string) {
  return mediaItem(name, HOME_PATH, { file: { modified_at: modifiedAt } });
}

const MODELS = [
  model("subject_b.safetensors", "2026-03-20T10:00:00.000Z"),
  model("Style.safetensors", "2026-03-01T10:00:00.000Z"),
  model("subject_a.safetensors", "2026-03-10T10:00:00.000Z"),
];

function names(query: Partial<ModelQuery>): string[] {
  return processModels(MODELS, { ...NO_QUERY, ...query }).map((item) => item.file.name);
}

describe("splitModels", () => {
  it("takes model files out of the media", () => {
    const image = mediaItem("photo.png", HOME_PATH);
    const { media, models } = splitModels([image, ...MODELS]);

    expect(media).toEqual([image]);
    expect(models).toEqual(MODELS);
  });
});

describe("processModels", () => {
  it("sorts by the gallery's order", () => {
    expect(names({ sort: "name-asc" })).toEqual([
      "Style.safetensors",
      "subject_a.safetensors",
      "subject_b.safetensors",
    ]);
    expect(names({ sort: "date-desc" })).toEqual([
      "subject_b.safetensors",
      "subject_a.safetensors",
      "Style.safetensors",
    ]);
  });

  it("falls back to name order for a sort models have no value for", () => {
    expect(names({ sort: "megapixels-desc" })).toEqual(names({ sort: "name-asc" }));
  });

  it("matches the search against names, plain or regex", () => {
    expect(names({ searchQuery: "SUBJECT" })).toEqual([
      "subject_a.safetensors",
      "subject_b.safetensors",
    ]);
    expect(names({ searchQuery: "^style", searchRegex: true })).toEqual(["Style.safetensors"]);
  });
});
