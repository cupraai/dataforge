import { afterEach, describe, expect, it } from "vite-plus/test";
import { cacheGallerySessionQuery, readGallerySessionQuery } from "./sessionPreferences";

const SESSION_QUERY_CACHE_KEY = "gallery-session-query";

describe("gallery session preferences", () => {
  afterEach(() => {
    window.sessionStorage.clear();
  });

  it("reads and writes the search under the session key", () => {
    cacheGallerySessionQuery({ searchQuery: "sunset", searchRegex: true, searchNames: false });

    expect(window.sessionStorage.getItem(SESSION_QUERY_CACHE_KEY)).toBe(
      JSON.stringify({ searchQuery: "sunset", searchRegex: true, searchNames: false }),
    );
    expect(readGallerySessionQuery()).toEqual({
      searchQuery: "sunset",
      searchRegex: true,
      searchNames: false,
    });
  });

  it("merges partial updates with the current session query", () => {
    cacheGallerySessionQuery({ searchQuery: "lake", searchRegex: true, searchNames: false });

    cacheGallerySessionQuery({ searchQuery: "mountain" });

    expect(readGallerySessionQuery()).toEqual({
      searchQuery: "mountain",
      searchRegex: true,
      searchNames: false,
    });
  });

  it("falls back safely when stored JSON is invalid", () => {
    window.sessionStorage.setItem(SESSION_QUERY_CACHE_KEY, "{not-json");

    expect(readGallerySessionQuery()).toEqual({
      searchQuery: "",
      searchRegex: false,
      searchNames: true,
    });
  });

  it("falls back when stored values have the wrong type", () => {
    window.sessionStorage.setItem(
      SESSION_QUERY_CACHE_KEY,
      JSON.stringify({ searchQuery: 42, searchRegex: "", searchNames: "yes" }),
    );

    expect(readGallerySessionQuery()).toEqual({
      searchQuery: "",
      searchRegex: false,
      searchNames: true,
    });
  });

  it("defaults searchNames to true when the stored key is missing", () => {
    window.sessionStorage.setItem(
      SESSION_QUERY_CACHE_KEY,
      JSON.stringify({ searchQuery: "", searchRegex: false }),
    );

    expect(readGallerySessionQuery().searchNames).toBe(true);
  });
});
