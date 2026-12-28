import { afterEach, describe, expect, it } from "vite-plus/test";
import { cacheGallerySessionQuery, readGallerySessionQuery } from "./sessionPreferences";

const SESSION_QUERY_CACHE_KEY = "gallery-session-query";

describe("gallery session preferences", () => {
  afterEach(() => {
    window.sessionStorage.clear();
  });

  it("reads and writes the search under the session key", () => {
    cacheGallerySessionQuery({ searchQuery: "sunset", searchRegex: true });

    expect(window.sessionStorage.getItem(SESSION_QUERY_CACHE_KEY)).toBe(
      JSON.stringify({ searchQuery: "sunset", searchRegex: true }),
    );
    expect(readGallerySessionQuery()).toEqual({
      searchQuery: "sunset",
      searchRegex: true,
    });
  });

  it("merges partial updates with the current session query", () => {
    cacheGallerySessionQuery({ searchQuery: "lake", searchRegex: true });

    cacheGallerySessionQuery({ searchQuery: "mountain" });

    expect(readGallerySessionQuery()).toEqual({
      searchQuery: "mountain",
      searchRegex: true,
    });
  });

  it("falls back safely when stored JSON is invalid", () => {
    window.sessionStorage.setItem(SESSION_QUERY_CACHE_KEY, "{not-json");

    expect(readGallerySessionQuery()).toEqual({
      searchQuery: "",
      searchRegex: false,
    });
  });

  it("falls back when stored values have the wrong type", () => {
    window.sessionStorage.setItem(
      SESSION_QUERY_CACHE_KEY,
      JSON.stringify({ searchQuery: 42, searchRegex: "" }),
    );

    expect(readGallerySessionQuery()).toEqual({
      searchQuery: "",
      searchRegex: false,
    });
  });

  it("ignores legacy stored keys", () => {
    window.sessionStorage.setItem(
      SESSION_QUERY_CACHE_KEY,
      JSON.stringify({ searchQuery: "sun", searchRegex: false, searchNames: false }),
    );

    expect(readGallerySessionQuery()).toEqual({
      searchQuery: "sun",
      searchRegex: false,
    });
  });
});
