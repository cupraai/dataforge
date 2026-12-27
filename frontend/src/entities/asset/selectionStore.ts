import { create } from "zustand";
import { registerStoreReset } from "@/shared/stores/storeRegistry";

function rangeBetween(ordered: readonly string[], anchor: string | null, target: string): string[] {
  const targetIndex = ordered.indexOf(target);
  if (targetIndex === -1) return [target];
  const anchorIndex = anchor === null ? -1 : ordered.indexOf(anchor);
  if (anchorIndex === -1) return [target];
  const start = Math.min(anchorIndex, targetIndex);
  const end = Math.max(anchorIndex, targetIndex);
  return ordered.slice(start, end + 1);
}

interface SelectionStoreState {
  folderResetToken: number;
  selectedPaths: ReadonlySet<string>;
  /** Last-clicked path for Shift+click range extension; kept out of card selectors. */
  anchorPath: string | null;
  toggle: (path: string) => void;
  selectRange: (orderedPaths: readonly string[], path: string) => void;
  replace: (paths: readonly string[]) => void;
  selectAll: (paths: readonly string[]) => void;
  invert: (paths: readonly string[]) => void;
  remove: (paths: readonly string[]) => void;
  clear: () => void;
  resetFolder: () => void;
}

export const useSelectionStore = create<SelectionStoreState>((set) => ({
  folderResetToken: 0,
  selectedPaths: new Set<string>(),
  anchorPath: null,

  toggle(path) {
    set((state) => {
      const next = new Set(state.selectedPaths);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }
      return { selectedPaths: next, anchorPath: path };
    });
  },

  // Additive range from the anchor; the anchor stays put so repeated Shift+clicks extend from it.
  selectRange(orderedPaths, path) {
    set((state) => {
      const range = rangeBetween(orderedPaths, state.anchorPath, path);
      const next = new Set(state.selectedPaths);
      for (const item of range) {
        next.add(item);
      }
      return {
        selectedPaths: next,
        anchorPath: state.anchorPath === null ? path : state.anchorPath,
      };
    });
  },

  // The one replacing setter: retrying a job scopes to its failed files and nothing else.
  replace(paths) {
    set({ selectedPaths: new Set(paths), anchorPath: null });
  },

  // Union, not replace: hidden selections from a wider filter survive narrowing.
  selectAll(paths) {
    set((state) => {
      const next = new Set(state.selectedPaths);
      for (const path of paths) {
        next.add(path);
      }
      return { selectedPaths: next };
    });
  },

  // Flip only the visible paths; hidden membership stays so widening restores it.
  invert(paths) {
    set((state) => {
      const next = new Set(state.selectedPaths);
      for (const path of paths) {
        if (next.has(path)) next.delete(path);
        else next.add(path);
      }
      return { selectedPaths: next };
    });
  },

  remove(paths) {
    if (paths.length === 0) return;
    set((state) => {
      let changed = false;
      const next = new Set(state.selectedPaths);
      for (const path of paths) {
        if (next.delete(path)) changed = true;
      }
      return changed ? { selectedPaths: next } : state;
    });
  },

  clear() {
    set((state) =>
      state.selectedPaths.size === 0 && state.anchorPath === null
        ? state
        : { selectedPaths: new Set<string>(), anchorPath: null },
    );
  },

  // Folder navigation only; filters keep hidden paths inert until widened.
  resetFolder() {
    set((state) => ({
      folderResetToken: state.folderResetToken + 1,
      selectedPaths: new Set<string>(),
      anchorPath: null,
    }));
  },
}));

registerStoreReset(() => {
  useSelectionStore.setState({
    folderResetToken: 0,
    selectedPaths: new Set<string>(),
    anchorPath: null,
  });
});

export function useSelectionMode(): boolean {
  return useSelectionStore((state) => state.selectedPaths.size > 0);
}

/** Subscribes one card to its own selection state so sibling cards never re-render. */
export function useIsPathSelected(path: string): boolean {
  return useSelectionStore((state) => state.selectedPaths.has(path));
}

export function useSelectedPaths(): ReadonlySet<string> {
  return useSelectionStore((state) => state.selectedPaths);
}

export function useFolderResetToken(): number {
  return useSelectionStore((state) => state.folderResetToken);
}
