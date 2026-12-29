import { useCallback, useInsertionEffect, useMemo, useRef } from "react";
import { pathBaseName } from "@/entities/asset/mediaActionMessages";
import { countResolvableIssues } from "@/entities/asset/model/issues";
import { useSelectedPaths } from "@/entities/asset/selectionStore";
import { useComfyPresetsAvailable } from "@/entities/comfy/useComfyPresets";
import type { InstructionKind } from "@/entities/caption/folderInstructions";
import type { FolderTab, ReviewQueueId } from "@/entities/navigation/folderHistory";
import { isOperation } from "@/entities/operation/jobMeta";
import { jobDialogSettings } from "@/entities/operation/jobSettings";
import { useAutomationHost } from "@/features/operations/useAutomationHost";
import type { useFolderAutomation } from "@/features/operations/useFolderAutomation";
import { computeReviewSummary } from "@/features/review/reviewSummary";
import { openSettingsDialog } from "@/features/settings/openSettingsDialog";
import type { WorkspaceTransition } from "@/shared/hooks/useWorkspaceTransitions";
import { useNotify } from "@/shared/notifications/notifications";
import type { FolderResponse, GalleryItem, Job, OperationId } from "@/shared/types";
import {
  useGallerySessionSnapshot,
  useGallerySessionStore,
} from "@/workspaces/library/gallerySessionStore";

interface UseFolderAutomationHostOptions {
  folder: FolderResponse | null;
  folderNotFound: boolean;
  items: GalleryItem[];
  folderAutomation: ReturnType<typeof useFolderAutomation>;
  requestTransition: WorkspaceTransition;
  selectTab: (
    nextTab: FolderTab,
    options?: { queue?: ReviewQueueId; doc?: InstructionKind; replace?: boolean },
  ) => unknown;
  openReviewTab: (queue: ReviewQueueId, focusPath?: string) => void;
}

/**
 * Connects folder automation jobs, ComfyUI preset availability, result navigation,
 * and retry/re-run callbacks to the live gallery session and selection.
 */
export function useFolderAutomationHost({
  folder,
  folderNotFound,
  items,
  folderAutomation,
  requestTransition,
  selectTab,
  openReviewTab,
}: UseFolderAutomationHostOptions) {
  const notify = useNotify();
  const comfyPresets = useComfyPresetsAvailable();
  const session = useGallerySessionSnapshot();
  const selectedPaths = useSelectedPaths();

  const openSyspromptTab = useCallback(
    () => void selectTab("instructions", { doc: "sysprompt" }),
    [selectTab],
  );
  const openInstructionsTab = useCallback(
    (kind: "sysprompt" | "caption_rules") => void selectTab("instructions", { doc: kind }),
    [selectTab],
  );

  // A job's file may be gone or filtered out by now; say so instead of opening nothing.
  const openJobResultItem = useCallback(
    (path: string) => {
      const currentSession = useGallerySessionStore.getState().session;
      const outcome = currentSession ? currentSession.openGalleryItem(path) : "missing";
      if (outcome !== "opened") {
        const name = pathBaseName(path);
        notify({
          variant: "warning",
          message:
            outcome === "missing"
              ? `${name} is no longer in this folder.`
              : `${name} is hidden by the current filters or search.`,
        });
      }
      return outcome;
    },
    [notify],
  );

  // Set from useAutomationHost's return below, which in turn needs these handlers.
  const requestJobStartRef = useRef<
    (
      jobType: OperationId,
      paths?: string[],
      kind?: "selected" | "visible",
      initialSettings?: unknown,
    ) => void
  >(() => {});

  const retryFailedFiles = useCallback((job: Job, paths: string[]) => {
    if (!isOperation(job.job_type)) return;
    useGallerySessionStore.getState().session?.selectOnlyPaths(paths);
    requestJobStartRef.current(job.job_type, paths, "selected", jobDialogSettings(job));
  }, []);
  const runJobAgain = useCallback((job: Job) => {
    if (!isOperation(job.job_type)) return;
    requestJobStartRef.current(job.job_type, undefined, undefined, jobDialogSettings(job));
  }, []);

  const getJobPaths = useCallback(
    () => useGallerySessionStore.getState().session?.getJobPaths(),
    [],
  );
  const getScopeKind = useCallback(
    () => useGallerySessionStore.getState().session?.getJobScopeKind() ?? "visible",
    [],
  );

  const viewItems = session?.query.filteredItems ?? items;
  const sort = session?.query.sort ?? "name-asc";
  const isFiltered = Boolean(
    session && (session.query.hasActiveSearch || session.query.hasActiveFilters),
  );
  const activeSelectionPaths = useMemo(() => {
    if (selectedPaths.size === 0) return null;
    const visible = new Set<string>();
    for (const item of viewItems) {
      if (selectedPaths.has(item.file.path)) visible.add(item.file.path);
    }
    return visible.size > 0 ? visible : null;
  }, [selectedPaths, viewItems]);
  const jobSelectedItems = useMemo(
    () =>
      activeSelectionPaths
        ? viewItems.filter((item) => activeSelectionPaths.has(item.file.path))
        : [],
    [activeSelectionPaths, viewItems],
  );

  const orphanedCandidateCount = folderNotFound ? 0 : (folder?.orphaned_candidate_count ?? 0);
  const reviewSummary = useMemo(
    () =>
      computeReviewSummary(
        items,
        viewItems,
        sort,
        isFiltered,
        activeSelectionPaths,
        orphanedCandidateCount,
      ),
    [activeSelectionPaths, isFiltered, items, orphanedCandidateCount, sort, viewItems],
  );
  const issueCount = useMemo(() => countResolvableIssues(items), [items]);
  const { counts } = reviewSummary;

  const automation = useAutomationHost({
    folder: folderNotFound ? undefined : folder?.path,
    breadcrumbs: folder?.breadcrumbs ?? [],
    items: reviewSummary.orderedItems,
    viewItems,
    selectedItems: jobSelectedItems,
    syspromptApplies: folder?.sysprompt_applies ?? false,
    hasCaptionBackup: folder?.has_caption_backup ?? false,
    comfyEditPresetsAvailable: comfyPresets.edit,
    comfyRunPresetsAvailable: comfyPresets.run,
    comfyShowcasePresetsAvailable: comfyPresets.showcase,
    getJobPaths,
    getScopeKind,
    jobScopeKind: activeSelectionPaths ? "selected" : "visible",
    requestTransition,
    automation: folderAutomation,
    onEditSysprompt: openSyspromptTab,
    onEditInstructions: openInstructionsTab,
    onOpenSettingsPage: openSettingsDialog,
    reviewScope: reviewSummary.reviewScope,
    issueCount,
    onResolveIssues: counts.issues > 0 ? () => openReviewTab("issues") : undefined,
    duplicateGroupCount: counts.duplicates,
    onResolveDuplicates:
      counts.duplicates > 0 && folder?.path ? () => openReviewTab("duplicates") : undefined,
    qualityCount: counts.quality,
    onReviewQuality: counts.quality > 0 ? () => openReviewTab("quality") : undefined,
    candidateCount: counts.candidates,
    onReviewCandidates:
      counts.candidates > 0 && folder?.path ? () => openReviewTab("candidates") : undefined,
    onOpenItem: openJobResultItem,
    onRetryFailed: retryFailedFiles,
    onRunAgain: runJobAgain,
  });

  const { requestStart } = automation;
  useInsertionEffect(() => {
    requestJobStartRef.current = requestStart;
  });

  return automation;
}
