import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  NO_GALLERY_FILTERS,
  fetchGalleryView,
  readCachedGalleryView,
  updateGalleryView,
  type GalleryView,
} from "./galleryDisplayPreferences";

const requestJsonMock = vi.fn<(...args: unknown[]) => unknown>();
const putJsonMock = vi.fn<(...args: unknown[]) => unknown>();

vi.mock("@/shared/api/http", () => ({
  requestJson: (...args: unknown[]) => requestJsonMock(...args),
  putJson: (...args: unknown[]) => putJsonMock(...args),
}));

function viewWith(overrides: Partial<GalleryView>): GalleryView {
  return { mode: "large", sort: "date-desc", ...NO_GALLERY_FILTERS, ...overrides };
}

describe("galleryDisplayPreferences", () => {
  afterEach(() => {
    requestJsonMock.mockReset();
    putJsonMock.mockReset();
    localStorage.clear();
  });

  it("loads a folder's view from the backend and mirrors it locally", async () => {
    requestJsonMock.mockResolvedValue({
      mode: "list",
      sort: "name-asc",
      caption_filter: "issue",
      media_type_filter: "video",
      file_filter: "not-edited",
      ranges: { megapixels: null, duration: { min: 2, max: null }, caption_length: null },
      folder_path: "C:\\Photos\\Trip",
    });

    const view = await fetchGalleryView("C:\\Photos\\Trip");

    expect(requestJsonMock).toHaveBeenCalledWith(
      expect.stringContaining("/api/preferences/gallery-display?"),
    );
    expect(view).toEqual(
      viewWith({
        mode: "list",
        sort: "name-asc",
        filter: "issue",
        mediaTypeFilter: "video",
        fileFilter: "not-edited",
        ranges: { duration: { min: 2, max: null } },
      }),
    );
    expect(readCachedGalleryView("C:\\Photos\\Trip")).toEqual(view);
  });

  it("sends filter changes under their wire names", async () => {
    putJsonMock.mockResolvedValue({
      mode: "large",
      sort: "date-desc",
      caption_filter: "uncaptioned",
      media_type_filter: "image",
      file_filter: "duplicates",
      ranges: { megapixels: { min: 1, max: null }, duration: null, caption_length: null },
      folder_path: "C:\\Photos\\A",
    });
    const filters = {
      filter: "uncaptioned",
      mediaTypeFilter: "image",
      fileFilter: "duplicates",
      ranges: { megapixels: { min: 1, max: null } },
    } as const;

    const view = await updateGalleryView("C:\\Photos\\A", viewWith(filters), filters);

    expect(putJsonMock).toHaveBeenCalledWith("/api/preferences/gallery-display", {
      caption_filter: "uncaptioned",
      media_type_filter: "image",
      file_filter: "duplicates",
      ranges: { megapixels: { min: 1, max: null } },
      folder_path: "C:\\Photos\\A",
    });
    expect(view).toEqual(viewWith(filters));
  });

  it("sends only the changed field and mirrors the whole view", async () => {
    putJsonMock.mockResolvedValue({
      mode: "small",
      sort: "size-desc",
      file_filter: "all",
      folder_path: "C:\\Photos\\A",
    });

    const view = await updateGalleryView(
      "C:\\Photos\\A",
      viewWith({ mode: "small", sort: "size-desc", fileFilter: "all" }),
      { sort: "size-desc" },
    );

    expect(putJsonMock).toHaveBeenCalledWith("/api/preferences/gallery-display", {
      sort: "size-desc",
      folder_path: "C:\\Photos\\A",
    });
    expect(view).toEqual(viewWith({ mode: "small", sort: "size-desc", fileFilter: "all" }));
    expect(readCachedGalleryView("C:\\Photos\\A")).toEqual(view);
  });

  it("mirrors the choice before the save answers", () => {
    putJsonMock.mockReturnValue(new Promise(() => {}));

    void updateGalleryView(
      "C:\\Photos\\A",
      viewWith({ mode: "list", sort: "name-desc", fileFilter: "candidates" }),
      { sort: "name-desc" },
    );

    expect(readCachedGalleryView("C:\\Photos\\A")).toEqual(
      viewWith({ mode: "list", sort: "name-desc", fileFilter: "candidates" }),
    );
  });

  it("caches under a separator- and case-insensitive key", async () => {
    putJsonMock.mockResolvedValue({
      mode: "list",
      sort: "date-desc",
      file_filter: "all",
      folder_path: "C:\\Photos\\A",
    });
    await updateGalleryView(
      "C:\\Photos\\A",
      viewWith({ mode: "list", sort: "date-desc", fileFilter: "all" }),
      { mode: "list" },
    );

    expect(readCachedGalleryView("c:/photos/a")?.mode).toBe("list");
  });

  it("reports no cached view for an unknown folder", () => {
    expect(readCachedGalleryView("C:\\Photos\\Nope")).toBeNull();
    expect(readCachedGalleryView(undefined)).toBeNull();
  });

  it("ignores a cache entry holding an unknown choice", () => {
    const valid = viewWith({});
    localStorage.setItem(
      "gallery-views",
      JSON.stringify({
        "c:\\photos\\a": { ...valid, mode: "mosaic" },
        "c:\\photos\\b": { ...valid, sort: "shuffle" },
        "c:\\photos\\c": { ...valid, filter: "bogus" },
        "c:\\photos\\d": { ...valid, mediaTypeFilter: "bogus" },
        "c:\\photos\\e": { ...valid, fileFilter: "not-sorted" },
      }),
    );

    for (const folder of ["A", "B", "C", "D", "E"]) {
      expect(readCachedGalleryView(`C:\\Photos\\${folder}`)).toBeNull();
    }
  });

  it("keeps only usable ranges from the mirror", () => {
    localStorage.setItem(
      "gallery-views",
      JSON.stringify({
        "c:\\photos\\a": viewWith({
          ranges: { duration: { min: 8, max: 2 }, caption_length: { min: 400, max: null } },
        }),
      }),
    );

    expect(readCachedGalleryView("C:\\Photos\\A")?.ranges).toEqual({
      caption_length: { min: 400, max: null },
    });
  });
});
