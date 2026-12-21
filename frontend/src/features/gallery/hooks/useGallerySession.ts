import { useCallback, useEffect, useMemo, type Dispatch, type SetStateAction } from "react";
import { useGalleryView } from "@/features/gallery/hooks/useGalleryView";
import { useGalleryOverlays } from "@/features/gallery/hooks/useGalleryOverlays";
import { useGalleryQuery } from "@/features/gallery/hooks/useGalleryQuery";
import type { useGallerySelection } from "@/features/gallery/hooks/useGallerySelection";
import { useIssueResolverOverlay } from "@/features/gallery/hooks/useIssueResolverOverlay";
import {
  applyFolderCaptionSave,
  applyFolderItemRename,
  type ListingPatch,
} from "@/features/gallery/lib/folderItemPatch";
import { isModel, jobEligibleItems, jobEligiblePaths } from "@/features/gallery/lib/itemKind";
import { processModels } from "@/features/gallery/lib/models";
import { searchRegexError } from "@/features/gallery/lib/query";
import { useRegexSearch } from "@/features/gallery/hooks/useRegexSearch";
import { countResolvableIssues, isResolvableIssueItem } from "@/features/gallery/lib/issues";
import { instructionApplies, type InstructionKind } from "@/shared/api/folderInstructions";
import type {
  CaptionSaveResponse,
  FolderResponse,
  GalleryItem,
  InstructionFileResponse,
} from "@/shared/types";
import type { WorkspaceTransition } from "@/app/hooks/useWorkspaceTransitions";
import { useLatestRef } from "@/shared/hooks/useLatestRef";

type GallerySelection = ReturnType<typeof useGallerySelection>;

const NO_MODELS: GalleryItem[] = [];

type UseGallerySessionOptions = {
  selection: GallerySelection;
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

export function useGallerySession({
  selection,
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
  const {
    folderResetToken,
    selectionMode,
    selectedPaths,
    selectedPathsList,
    enterSelectionMode,
    exitSelectionMode,
    toggleSelectedPath,
    selectPathRange,
    replaceSelectedPaths,
    selectAllPaths,
    invertSelectedPaths,
    removeSelectedPaths,
    clearSelectedPaths,
  } = selection;

  // Prune paths gone from disk; filters never prune, `visibleSelectedPaths` scopes to the view.
  useEffect(() => {
    if (selectedPathsList.length === 0) return;
    const present = new Set(items.map((item) => item.path));
    const stale = selectedPathsList.filter((path) => !present.has(path));
    if (stale.length > 0) {
      removeSelectedPaths(stale);
    }
  }, [items, removeSelectedPaths, selectedPathsList]);

  const { displayMode, setDisplayMode, ...folderQueryChoices } = useGalleryView(viewKey);
  const query = useGalleryQuery(items, folderQueryChoices, viewKey);
  const { searchQuery, searchRegex, searchNames, sort } = query;
  const modelNames = useMemo(() => models.map((model) => model.name), [models]);
  const trimmedSearch = searchQuery.trim();
  const modelRegex = useRegexSearch(
    searchRegex && searchNames && trimmedSearch && !searchRegexError(trimmedSearch)
      ? trimmedSearch
      : null,
    modelNames,
  );
  const modelMatches = modelRegex.status === "idle" ? null : modelRegex.matches;
  const filteredModels = useMemo(
    () =>
      processModels(models, {
        searchQuery,
        searchRegex,
        searchNames,
        regexMatches: modelMatches,
        sort,
      }),
    [models, searchQuery, searchRegex, searchNames, modelMatches, sort],
  );
  const dialogImages = useMemo(() => [...items, ...models], [items, models]);
  const dialogFilteredItems = useMemo(
    () => [...query.filteredItems, ...filteredModels],
    [query.filteredItems, filteredModels],
  );

  // Derived, not pruned: hidden paths stay so widening restores them and no delete reaches them.
  const visibleSelectedPaths = useMemo(() => {
    const visible = new Set<string>();
    for (const item of query.filteredItems) {
      if (selectedPaths.has(item.path)) {
        visible.add(item.path);
      }
    }
    return visible;
  }, [query.filteredItems, selectedPaths]);

  const visibleSelectedCount = visibleSelectedPaths.size;

  const getJobPaths = useCallback((): string[] | undefined => {
    if (!selectionMode || visibleSelectedCount === 0)
      return jobEligibleItems(query.filteredItems).map((item) => item.path);
    return jobEligiblePaths(visibleSelectedPaths);
  }, [query.filteredItems, selectionMode, visibleSelectedCount, visibleSelectedPaths]);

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
    renameGalleryItem,
    openSysPrompt,
    openInstructions,
    closeInstructions,
    instructionsOpen,
    instructionsTab,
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

  // openGalleryItem skips paths out of the filtered set itself.
  const issueResolver = useIssueResolverOverlay(openGalleryItem);
  const { openIssueResolver } = issueResolver;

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

  // Same commit, so the item dialog never overlaps the resolver.
  const onResolveGalleryItemIssue = useCallback(
    (item: GalleryItem) => {
      if (!isResolvableIssueItem(item)) return;
      closeGalleryItem();
      openIssueResolver([item], item.path);
    },
    [closeGalleryItem, openIssueResolver],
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
      if (selectedPaths.has(path)) {
        replaceSelectedPaths(
          selectedPathsList.map((entry) => (entry === path ? renamedPath : entry)),
        );
      }
      void refreshFolder();
    },
    [
      patchItems,
      refreshFolder,
      renameGalleryItem,
      replaceSelectedPaths,
      selectedPaths,
      selectedPathsList,
    ],
  );

  // Deleted and moved files both leave the folder.
  const onGalleryItemsRemoved = useCallback(
    async (paths: string[]) => {
      for (const path of paths) {
        removeGalleryItem(path);
      }
      removeSelectedPaths(paths);
      await refreshFolder();
    },
    [removeGalleryItem, removeSelectedPaths, refreshFolder],
  );

  const handleToggleSelectPath = useCallback(
    (path: string) => {
      enterSelectionMode();
      toggleSelectedPath(path);
    },
    [enterSelectionMode, toggleSelectedPath],
  );

  // Ref so this handler keeps identity; a new function per folder change re-renders the grid.
  const filteredItemsRef = useLatestRef(query.filteredItems);

  const handleExtendSelectionTo = useCallback(
    (path: string) => {
      enterSelectionMode();
      selectPathRange(
        filteredItemsRef.current.map((item) => item.path),
        path,
      );
    },
    [enterSelectionMode, filteredItemsRef, selectPathRange],
  );

  const handleSelectAllPaths = useCallback(() => {
    enterSelectionMode();
    selectAllPaths(query.filteredItems.map((item) => item.path));
  }, [enterSelectionMode, query.filteredItems, selectAllPaths]);

  /** Scopes the next job to exactly these files. Filters still narrow what a job receives. */
  const selectOnlyPaths = useCallback(
    (paths: readonly string[]) => {
      enterSelectionMode();
      replaceSelectedPaths(paths);
    },
    [enterSelectionMode, replaceSelectedPaths],
  );

  // A model has no media to expand, so it stays in the inspector whatever the saved layout.
  const focusView = savedFocusView && !(selectedIndex >= 0 && isModel(dialogItems[selectedIndex]));

  const handleInvertSelection = useCallback(() => {
    if (!selectionMode) return;
    invertSelectedPaths(query.filteredItems.map((item) => item.path));
  }, [invertSelectedPaths, query.filteredItems, selectionMode]);

  return {
    selectionMode,
    selectedPaths,
    visibleSelectedPaths,
    visibleSelectedCount,
    getJobPaths,
    jobScopeKind:
      selectionMode && visibleSelectedCount > 0 ? ("selected" as const) : ("visible" as const),
    enterSelectionMode,
    exitSelectionMode,
    handleToggleSelectPath,
    handleExtendSelectionTo,
    clearSelectedPaths,
    handleSelectAllPaths,
    handleInvertSelection,
    selectOnlyPaths,
    query,
    models,
    filteredModels,
    displayMode,
    setDisplayMode,
    issueCount,
    selectedPath,
    focusView,
    editExpanded,
    openGalleryItem,
    closeGalleryItem,
    openSysPrompt,
    openInstructions,
    issueResolver,
    onResolveGalleryItemIssue,
    onCaptionSaved,
    onGalleryItemRenamed,
    onGalleryItemsDeleted: onGalleryItemsRemoved,
    onGalleryItemsMoved: onGalleryItemsRemoved,
    onGalleryItemsCopied: refreshFolder,
    /** The item viewer's props that the session owns; the app adds the rest. */
    itemDialog: {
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
      onResolveIssue: onResolveGalleryItemIssue,
    },
    instructions: {
      open: instructionsOpen,
      folderPath,
      tab: instructionsTab,
      onClose: closeInstructions,
      onSaved: onInstructionsSaved,
    },
  };
}
