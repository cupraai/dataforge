import { afterEach, describe, expect, it } from "vite-plus/test";
import type { FolderFavorite } from "@/shared/types";
import { readCachedFolderFavorites } from "./folderFavorites";

const homeFavorite: FolderFavorite = { name: "Home", path: "C:\\Photos" };

describe("folderFavorites", () => {
  afterEach(() => {
    localStorage.clear();
  });

  it("ignores malformed entries in the mirror", () => {
    localStorage.setItem(
      "gallery-folder-favorites",
      JSON.stringify([homeFavorite, { name: 3 }, "C:\\Other"]),
    );

    expect(readCachedFolderFavorites()).toEqual([homeFavorite]);
  });
});
