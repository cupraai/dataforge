import { useMemo } from "react";
import { useSelectionStore } from "@/entities/asset/selectionStore";

export function useGallerySelection() {
  const folderResetToken = useSelectionStore((state) => state.folderResetToken);
  const selectedPaths = useSelectionStore((state) => state.selectedPaths);
  const toggleSelectedPath = useSelectionStore((state) => state.toggle);
  const selectPathRange = useSelectionStore((state) => state.selectRange);
  const replaceSelectedPaths = useSelectionStore((state) => state.replace);
  const selectAllPaths = useSelectionStore((state) => state.selectAll);
  const invertSelectedPaths = useSelectionStore((state) => state.invert);
  const removeSelectedPaths = useSelectionStore((state) => state.remove);
  const clearSelectedPaths = useSelectionStore((state) => state.clear);
  const clearSelection = useSelectionStore((state) => state.resetFolder);

  // Not a mode of its own: with nothing selected, a click opens a file again.
  const selectionMode = selectedPaths.size > 0;
  const selectedPathsList = useMemo(() => Array.from(selectedPaths), [selectedPaths]);

  return {
    folderResetToken,
    clearSelection,
    selectionMode,
    selectedPaths,
    selectedPathsList,
    toggleSelectedPath,
    selectPathRange,
    replaceSelectedPaths,
    selectAllPaths,
    invertSelectedPaths,
    removeSelectedPaths,
    clearSelectedPaths,
  };
}
