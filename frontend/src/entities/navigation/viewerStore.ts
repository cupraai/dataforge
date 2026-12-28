import { create } from "zustand";
import { readStored, writeStored } from "@/shared/lib/storage";
import { registerStoreReset } from "@/shared/stores/storeRegistry";

export type GalleryItemOpenMode = "edit" | "frame";

/** A new object per request, so asking again for the same mode is seen as a new request. */
export type GalleryItemOpenIntent = { mode: GalleryItemOpenMode };

const FOCUS_VIEW_STORAGE_KEY = "gallery-focus-view";
export const UNSET_VIEWER_RESET_TOKEN = Symbol("unset-viewer-reset-token");

/** The item taking over from `removedPath`: the next survivor, else the nearest one before it. */
export function successorPath(
  paths: readonly string[],
  removedPath: string,
  isPresent: (path: string) => boolean,
): string | null {
  const index = paths.indexOf(removedPath);
  const after = paths.slice(index + 1).find(isPresent);
  if (after !== undefined) return after;
  for (let before = index - 1; before >= 0; before -= 1) {
    if (isPresent(paths[before])) return paths[before];
  }
  return null;
}

interface ViewerStoreState {
  selectedPath: string | null;
  navigationPaths: string[] | null;
  resetToken: unknown;
  focusView: boolean;
  focusViewHydrated: boolean;
  /** Editing or capture expands a docked view for its duration without saving that layout. */
  editExpanded: boolean;
  openIntent: GalleryItemOpenIntent | null;
  /** Keeps a just-renamed item selected while the listing patch catches up. */
  pendingRename: { from: string; to: string } | null;
  open: (path: string, navigationPaths: string[], intent?: GalleryItemOpenIntent | null) => void;
  setSelectedPath: (path: string | null) => void;
  setAfterMissing: (successor: string | null) => void;
  syncResetToken: (resetToken: unknown) => void;
  close: () => void;
  removePaths: (deletedPaths: readonly string[]) => void;
  renamePath: (oldPath: string, renamedPath: string) => void;
  clearPendingRename: () => void;
  setFocusView: (expanded: boolean) => void;
  setEditExpanded: (expanded: boolean) => void;
  setOpenIntent: (intent: GalleryItemOpenIntent | null) => void;
}

export const useViewerStore = create<ViewerStoreState>((set) => ({
  selectedPath: null,
  navigationPaths: null,
  resetToken: UNSET_VIEWER_RESET_TOKEN,
  focusView: false,
  focusViewHydrated: false,
  editExpanded: false,
  openIntent: null,
  pendingRename: null,

  open(path, navigationPaths, intent) {
    set((state) => ({
      selectedPath: path,
      navigationPaths,
      openIntent: intent === undefined ? state.openIntent : intent,
    }));
  },

  setSelectedPath(path) {
    set({ selectedPath: path });
  },

  setAfterMissing(successor) {
    set((state) => ({
      selectedPath: successor,
      navigationPaths: successor ? state.navigationPaths : null,
    }));
  },

  syncResetToken(resetToken) {
    set((state) => {
      if (Object.is(state.resetToken, resetToken)) return state;
      if (state.resetToken === UNSET_VIEWER_RESET_TOKEN) {
        return { resetToken };
      }
      return {
        resetToken,
        selectedPath: null,
        navigationPaths: null,
      };
    });
  },

  close() {
    set((state) =>
      state.selectedPath === null && state.navigationPaths === null
        ? state
        : { selectedPath: null, navigationPaths: null },
    );
  },

  removePaths(deletedPaths) {
    if (deletedPaths.length === 0) return;
    const removed = new Set(deletedPaths);
    set((state) => {
      const nextNav = state.navigationPaths
        ? state.navigationPaths.filter((path) => !removed.has(path))
        : null;
      const nextSelected =
        state.selectedPath && removed.has(state.selectedPath)
          ? successorPath(state.navigationPaths ?? [], state.selectedPath, (p) => !removed.has(p))
          : state.selectedPath;
      return {
        navigationPaths: nextNav,
        selectedPath: nextSelected,
      };
    });
  },

  renamePath(oldPath, renamedPath) {
    set((state) => ({
      navigationPaths:
        state.navigationPaths &&
        state.navigationPaths.map((entry) => (entry === oldPath ? renamedPath : entry)),
      selectedPath: state.selectedPath === oldPath ? renamedPath : state.selectedPath,
      pendingRename: { from: oldPath, to: renamedPath },
    }));
  },

  clearPendingRename() {
    set((state) => (state.pendingRename === null ? state : { pendingRename: null }));
  },

  setFocusView(expanded) {
    writeStored(FOCUS_VIEW_STORAGE_KEY, String(expanded));
    set({ focusView: expanded, focusViewHydrated: true });
  },

  setEditExpanded(expanded) {
    set({ editExpanded: expanded });
  },

  setOpenIntent(intent) {
    set({ openIntent: intent });
  },
}));

registerStoreReset(() => {
  useViewerStore.setState({
    selectedPath: null,
    navigationPaths: null,
    resetToken: UNSET_VIEWER_RESET_TOKEN,
    focusView: false,
    focusViewHydrated: false,
    editExpanded: false,
    openIntent: null,
    pendingRename: null,
  });
});

export function useInspectedPath(): string | null {
  return useViewerStore((state) => state.selectedPath);
}

/** Subscribes one card to its own inspected state so sibling cards never re-render. */
export function useIsPathInspected(path: string): boolean {
  return useViewerStore((state) => state.selectedPath === path);
}

export function useViewerFocusView(): boolean {
  return useViewerStore((state) =>
    state.focusViewHydrated ? state.focusView : readStored(FOCUS_VIEW_STORAGE_KEY) === "true",
  );
}

export function useViewerEditExpanded(): boolean {
  return useViewerStore((state) => state.editExpanded);
}

export function useViewerOpenIntent(): GalleryItemOpenIntent | null {
  return useViewerStore((state) => state.openIntent);
}
