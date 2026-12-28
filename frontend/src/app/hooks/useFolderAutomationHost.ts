import { useCallback, useInsertionEffect, useMemo, useRef } from "react";
import { pathBaseName } from "@/entities/asset/mediaActionMessages";
import type { ReviewSummary } from "@/features/review/reviewSummary";
import { useComfyPresetsAvailable, useLiveComfyPresets } from "@/entities/comfy/useComfyPresets";
import type { InstructionKind } from "@/entities/caption/folderInstructions";
import type { FolderTab, ReviewQueueId } from "@/entities/navigation/folderHistory";
import { jobDialogSettings } from "@/entities/operation/jobSettings";
import { useAutomationHost } from "@/features/operations/useAutomationHost";
import type { useFolderAutomation } from "@/features/operations/useFolderAutomation";
import { openSettingsDialog } from "@/features/settings/openSettingsDialog";
import type { WorkspaceTransition } from "@/shared/hooks/useWorkspaceTransitions";
import { useNotify } from "@/shared/notifications/notifications";
import type { FolderResponse, GalleryItem, Job, JobType } from "@/shared/types";
import type { useGallerySession } from "@/workspaces/library/useGallerySession";

interface UseFolderAutomationHostOptions {
  folder: FolderResponse | null;
  folderNotFound: boolean;
  gallery: ReturnType<typeof useGallerySession>;
  reviewSummary: ReviewSummary;
  selectedPaths: Set<string> | null;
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
 * and retry/re-run callbacks to the active gallery session.
 */
export function useFolderAutomationHost({
  folder,
  folderNotFound,
  gallery,
  reviewSummary,
  selectedPaths,
  folderAutomation,
  requestTransition,
  selectTab,
  openReviewTab,
}: UseFolderAutomationHostOptions) {
  const notify = useNotify();
  const comfyPresets = useComfyPresetsAvailable();
  useLiveComfyPresets();

  const openSyspromptTab = useCallback(
    () => void selectTab("instructions", { doc: "sysprompt" }),
    [selectTab],
  );
  const openInstructionsTab = useCallback(
    (kind: "sysprompt" | "caption_rules") => void selectTab("instructions", { doc: kind }),
    [selectTab],
  );

  // A job's file may be gone or filtered out by now; say so instead of opening nothing.
  const { openGalleryItem } = gallery;
  const openJobResultItem = useCallback(
    (path: string) => {
      const outcome = openGalleryItem(path);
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
    [notify, openGalleryItem],
  );

  // Set from useAutomationHost's return below, which in turn needs these handlers.
  const requestJobStartRef = useRef<
    (
      jobType: JobType,
      paths?: string[],
      kind?: "selected" | "visible",
      initialSettings?: unknown,
    ) => void
  >(() => {});

  const { selectOnlyPaths } = gallery;
  const retryFailedFiles = useCallback(
    (job: Job, paths: string[]) => {
      selectOnlyPaths(paths);
      requestJobStartRef.current(job.job_type, paths, "selected", jobDialogSettings(job));
    },
    [selectOnlyPaths],
  );
  const runJobAgain = useCallback((job: Job) => {
    requestJobStartRef.current(job.job_type, undefined, undefined, jobDialogSettings(job));
  }, []);

  const jobSelectedItems = useMemo(
    () =>
      selectedPaths
        ? gallery.query.filteredItems.filter((item) => selectedPaths.has(item.file.path))
        : [],
    [gallery.query.filteredItems, selectedPaths],
  );

  const { counts } = reviewSummary;
  const automation = useAutomationHost({
    folder: folderNotFound ? undefined : folder?.path,
    breadcrumbs: folder?.breadcrumbs ?? [],
    items: reviewSummary.orderedItems,
    viewItems: gallery.query.filteredItems,
    selectedItems: jobSelectedItems,
    syspromptApplies: folder?.sysprompt_applies ?? false,
    hasCaptionBackup: folder?.has_caption_backup ?? false,
    comfyEditPresetsAvailable: comfyPresets.edit,
    comfyRunPresetsAvailable: comfyPresets.run,
    comfyShowcasePresetsAvailable: comfyPresets.showcase,
    getJobPaths: gallery.getJobPaths,
    jobScopeKind: gallery.jobScopeKind,
    requestTransition,
    automation: folderAutomation,
    onEditSysprompt: openSyspromptTab,
    onEditInstructions: openInstructionsTab,
    onOpenSettingsPage: openSettingsDialog,
    reviewScope: reviewSummary.reviewScope,
    issueCount: counts.issues,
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

  const autoCaptionSingle = useCallback(
    (item: GalleryItem) => {
      requestStart("auto_caption", [item.file.path], "selected");
    },
    [requestStart],
  );

  return { automation, autoCaptionSingle };
}
