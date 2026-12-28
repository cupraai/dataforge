import { useCallback, useEffect, useMemo, type Dispatch, type SetStateAction } from "react";
import { useSelectionStore } from "@/entities/asset/selectionStore";
import { useGalleryView } from "@/entities/folder/useGalleryView";
import { useGalleryOverlays } from "@/workspaces/library/useGalleryOverlays";
import { useGalleryQuery } from "@/features/gallery/hooks/useGalleryQuery";
import {
  applyFolderCaptionSave,
  applyFolderItemRename,
  type ListingPatch,
} from "@/entities/asset/model/folderItemPatch";
import { isModel, jobEligibleItems, jobEligiblePaths } from "@/entities/asset/model/itemKind";
import { processModels } from "@/entities/folder/models";
import { searchRegexError } from "@/entities/folder/query";
import { useRegexSearch } from "@/features/gallery/hooks/useRegexSearch";
import { countResolvableIssues } from "@/entities/asset/model/issues";
import { instructionApplies, type InstructionKind } from "@/entities/caption/folderInstructions";
import type {
  CaptionSaveResponse,
  FolderResponse,
  GalleryItem,
  InstructionFileResponse,
} from "@/shared/types";
import type { WorkspaceTransition } from "@/shared/hooks/useWorkspaceTransitions";

const NO_MODELS: GalleryItem[] = [];

type UseGallerySessionOptions = {
  items: GalleryItem[];
  /** Model files, listed in their own section; the item dialog pages through them apart. */
  models?: GalleryItem[];
  folderPath: string | undefined;
  /** Where the view's sort and filters are remembered; the folder's path by default. */
  viewKey?: string;
  setFolder: Dispatch<SetStateAction<FolderResponse | null>>;
  /** Patches the items of whichever listing the gallery shows. */
  patchItems: (patch: ListingPatch) => void;
  refreshFolder: () => Promise<void>;
  syncBaseline: () => Promise<void> | void;
  requestTransition?: WorkspaceTransition;
};

/** Computes filtered items, models, and viewer state without subscribing to `selectedPaths`. */
export function useGallerySession({
  items,
  models = NO_MODELS,
  folderPath,
  viewKey = folderPath,
  setFolder,
  patchItems,
  refreshFolder,
  syncBaseline,
  requestTransition,
}: UseGallerySessionOptions) {
  const folderResetToken = useSelectionStore((state) => state.folderResetToken);
  const removeSelectedPaths = useSelectionStore((state) => state.remove);
  const replaceSelectedPaths = useSelectionStore((state) => state.replace);
  const selectAllPaths = useSelectionStore((state) => state.selectAll);
  const invertSelectedPaths = useSelectionStore((state) => state.invert);

  // Prune paths gone from disk without subscribing this hook to every selection toggle.
  useEffect(() => {
    const currentSelected = useSelectionStore.getState().selectedPaths;
    if (currentSelected.size === 0) return;
    const present = new Set(items.map((item) => item.file.path));
    const stale: string[] = [];
    for (const path of currentSelected) {
      if (!present.has(path)) stale.push(path);
    }
    if (stale.length > 0) {
      removeSelectedPaths(stale);
    }
  }, [items, removeSelectedPaths]);

  const { displayMode, setDisplayMode, ...folderQueryChoices } = useGalleryView(viewKey);
  const query = useGalleryQuery(items, folderQueryChoices, viewKey);
  const { searchQuery, searchRegex, sort } = query;
  const modelNames = useMemo(() => models.map((model) => model.file.name), [models]);
  const trimmedSearch = searchQuery.trim();
  const modelRegex = useRegexSearch(
    searchRegex && trimmedSearch && !searchRegexError(trimmedSearch) ? trimmedSearch : null,
    modelNames,
  );
  const modelMatches = modelRegex.status === "idle" ? null : modelRegex.matches;
  const filteredModels = useMemo(
    () =>
      processModels(models, {
        searchQuery,
        searchRegex,
        regexMatches: modelMatches,
        sort,
      }),
    [models, searchQuery, searchRegex, modelMatches, sort],
  );
  const dialogImages = useMemo(() => [...items, ...models], [items, models]);
  const dialogFilteredItems = useMemo(
    () => [...query.filteredItems, ...filteredModels],
    [query.filteredItems, filteredModels],
  );

  const getVisibleSelectedPaths = useCallback((): Set<string> => {
    const selected = useSelectionStore.getState().selectedPaths;
    const visible = new Set<string>();
    if (selected.size === 0) return visible;
    for (const item of query.filteredItems) {
      if (selected.has(item.file.path)) visible.add(item.file.path);
    }
    return visible;
  }, [query.filteredItems]);

  const getJobPaths = useCallback((): string[] | undefined => {
    const visibleSelected = getVisibleSelectedPaths();
    if (visibleSelected.size === 0) {
      return jobEligibleItems(query.filteredItems).map((item) => item.file.path);
    }
    return jobEligiblePaths(visibleSelected);
  }, [getVisibleSelectedPaths, query.filteredItems]);

  const getJobScopeKind = useCallback((): "selected" | "visible" => {
    return getVisibleSelectedPaths().size > 0 ? "selected" : "visible";
  }, [getVisibleSelectedPaths]);

  const issueCount = countResolvableIssues(items);

  const {
    selectedPath,
    selectedIndex,
    dialogItems,
    openIntent,
    openGalleryItem,
    closeGalleryItem,
    goToPrevious,
    goToNext,
    goToIndex,
    removeGalleryItem,
    removeGalleryItems,
    renameGalleryItem,
    focusView: savedFocusView,
    setFocusView,
    editExpanded,
    setEditExpanded,
  } = useGalleryOverlays({
    images: dialogImages,
    filteredItems: dialogFilteredItems,
    folderResetToken,
    requestTransition,
  });

  const onCaptionSaved = useCallback(
    (path: string, update: CaptionSaveResponse) => {
      patchItems((listing) => applyFolderCaptionSave(listing, path, update));
      void syncBaseline();
    },
    [patchItems, syncBaseline],
  );

  const onInstructionsSaved = useCallback(
    (kind: InstructionKind, saved: InstructionFileResponse) => {
      const patch =
        kind === "sysprompt"
          ? { has_sysprompt: saved.has_file, sysprompt_applies: instructionApplies(saved) }
          : { has_caption_rules: saved.has_file };
      setFolder((current) => current && { ...current, ...patch });
      void syncBaseline();
    },
    [setFolder, syncBaseline],
  );

  const onGalleryItemDeleted = useCallback(
    (path: string) => {
      removeGalleryItem(path);
      void refreshFolder();
    },
    [removeGalleryItem, refreshFolder],
  );

  const onGalleryItemRenamed = useCallback(
    (path: string, renamedPath: string) => {
      // The old path is gone, so the open item and the selection follow before the reload.
      patchItems((listing) => applyFolderItemRename(listing, path, renamedPath));
      renameGalleryItem(path, renamedPath);
      const selected = useSelectionStore.getState().selectedPaths;
      if (selected.has(path)) {
        replaceSelectedPaths(
          Array.from(selected, (entry) => (entry === path ? renamedPath : entry)),
        );
      }
      void refreshFolder();
    },
    [patchItems, refreshFolder, renameGalleryItem, replaceSelectedPaths],
  );

  // Deleted and moved files both leave the folder.
  const onGalleryItemsRemoved = useCallback(
    async (paths: string[]) => {
      removeGalleryItems(paths);
      removeSelectedPaths(paths);
      await refreshFolder();
    },
    [removeGalleryItems, removeSelectedPaths, refreshFolder],
  );

  const handleSelectAllPaths = useCallback(() => {
    selectAllPaths(query.filteredItems.map((item) => item.file.path));
  }, [query.filteredItems, selectAllPaths]);

  /** Scopes the next job to exactly these files. Filters still narrow what a job receives. */
  const selectOnlyPaths = useCallback(
    (paths: readonly string[]) => {
      replaceSelectedPaths(paths);
    },
    [replaceSelectedPaths],
  );

  // A model has no media to expand, so it stays in the inspector whatever the saved layout.
  const focusView =
    savedFocusView && !(selectedIndex >= 0 && isModel(dialogItems[selectedIndex].file));

  const handleInvertSelection = useCallback(() => {
    if (useSelectionStore.getState().selectedPaths.size === 0) return;
    invertSelectedPaths(query.filteredItems.map((item) => item.file.path));
  }, [invertSelectedPaths, query.filteredItems]);

  const itemDialog = useMemo(
    () => ({
      selectedPath,
      items: dialogItems,
      index: selectedIndex,
      openIntent,
      searchQuery: query.highlightQuery,
      searchRegex: query.searchRegex,
      focusView,
      onFocusViewChange: setFocusView,
      onEditExpandedChange: setEditExpanded,
      onClose: closeGalleryItem,
      onPrevious: goToPrevious,
      onNext: goToNext,
      onGoTo: goToIndex,
      onDeleted: onGalleryItemDeleted,
      onRenamed: onGalleryItemRenamed,
      onMoved: onGalleryItemsRemoved,
      onCopied: refreshFolder,
    }),
    [
      closeGalleryItem,
      dialogItems,
      focusView,
      goToIndex,
      goToNext,
      goToPrevious,
      onGalleryItemDeleted,
      onGalleryItemRenamed,
      onGalleryItemsRemoved,
      openIntent,
      query.highlightQuery,
      query.searchRegex,
      refreshFolder,
      selectedIndex,
      selectedPath,
      setEditExpanded,
      setFocusView,
    ],
  );

  return useMemo(
    () => ({
      items,
      models,
      filteredModels,
      query,
      displayMode,
      setDisplayMode,
      issueCount,
      selectedPath,
      focusView,
      editExpanded,
      getJobPaths,
      getJobScopeKind,
      handleSelectAllPaths,
      handleInvertSelection,
      selectOnlyPaths,
      openGalleryItem,
      closeGalleryItem,
      onCaptionSaved,
      onInstructionsSaved,
      onGalleryItemRenamed,
      onGalleryItemsDeleted: onGalleryItemsRemoved,
      onGalleryItemsMoved: onGalleryItemsRemoved,
      onGalleryItemsCopied: refreshFolder,
      itemDialog,
    }),
    [
      closeGalleryItem,
      displayMode,
      editExpanded,
      filteredModels,
      focusView,
      getJobPaths,
      getJobScopeKind,
      handleInvertSelection,
      handleSelectAllPaths,
      issueCount,
      itemDialog,
      items,
      models,
      onCaptionSaved,
      onGalleryItemRenamed,
      onGalleryItemsRemoved,
      onInstructionsSaved,
      openGalleryItem,
      query,
      refreshFolder,
      selectOnlyPaths,
      selectedPath,
      setDisplayMode,
    ],
  );
}

export type GallerySession = ReturnType<typeof useGallerySession>;
