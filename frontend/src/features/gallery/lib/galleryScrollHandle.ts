/** Imperative handle exposed by gallery views so the folder strip can seek to any index. */
export interface GalleryScrollHandle {
  scrollToIndex: (index: number) => void;
}
