let started = false;

/** Loads the lazy `GalleryItemDialog` chunk; shared by `LibraryInspector` and idle preloading. */
export function loadGalleryItemDialog() {
  started = true;
  return import("@/workspaces/library/GalleryItemDialog").then((module) => ({
    default: module.GalleryItemDialog,
  }));
}

/** Warms the lazy inspector chunk ahead of the first card click. */
export function preloadGalleryItemDialog(): void {
  if (started || import.meta.env.MODE === "test") return;
  void loadGalleryItemDialog().catch(() => undefined);
}
