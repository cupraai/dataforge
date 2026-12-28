import { lazy, Suspense, type ComponentProps, type RefObject } from "react";
import { useSelectionStore } from "@/entities/asset/selectionStore";
import type { EmbeddedGenerateWorkflow } from "@/entities/operation/types";
import type { WorkspaceTransition } from "@/shared/hooks/useWorkspaceTransitions";
import { parentFolderPath } from "@/shared/lib/folderPath";
import type { CaptionSaveResponse, GalleryItem } from "@/shared/types";
import type { GalleryItemDialog as GalleryItemDialogType } from "@/workspaces/library/GalleryItemDialog";

const GalleryItemDialog = lazy(() =>
  import("@/workspaces/library/GalleryItemDialog").then((module) => ({
    default: module.GalleryItemDialog,
  })),
);

interface LibraryInspectorProps {
  itemDialog: Omit<
    ComponentProps<typeof GalleryItemDialogType>,
    | "onCaptionSaved"
    | "onResolveIssue"
    | "onReviewCandidate"
    | "onResolveDuplicate"
    | "onReviewQuality"
    | "onAutoCaptionItem"
    | "onGenerateFromWorkflow"
    | "onShowcaseModel"
    | "onToggleStar"
    | "onShowInFolder"
    | "currentFolder"
    | "hasCaptionBackup"
    | "selected"
    | "selecting"
    | "onToggleSelect"
    | "transitionRef"
    | "suspended"
  > & { selectedPath?: string | null };
  folderPath: string | undefined;
  starredView: boolean;
  hasCaptionBackup: boolean;
  transitionRef: RefObject<WorkspaceTransition | null>;
  suspended: boolean;
  onCaptionSaved: (path: string, update: CaptionSaveResponse) => void;
  onResolveIssue: (item: GalleryItem) => void;
  onReviewCandidate: (item: GalleryItem) => void;
  onResolveDuplicate: (item: GalleryItem) => void;
  onReviewQuality: (item: GalleryItem) => void;
  onAutoCaptionItem: ((item: GalleryItem) => void) | undefined;
  onGenerateFromWorkflow: (workflow: EmbeddedGenerateWorkflow) => void;
  onShowcaseModel: (() => void) | undefined;
  onToggleStar: (item: GalleryItem) => void;
  onShowInFolder: ((item: GalleryItem) => void) | undefined;
}

/**
 * Lazy inspector wrapper that reads item selection state straight from `useSelectionStore`
 * and derives `currentFolder` for Starred items.
 */
export function LibraryInspector({
  itemDialog,
  folderPath,
  starredView,
  hasCaptionBackup,
  transitionRef,
  suspended,
  onCaptionSaved,
  onResolveIssue,
  onReviewCandidate,
  onResolveDuplicate,
  onReviewQuality,
  onAutoCaptionItem,
  onGenerateFromWorkflow,
  onShowcaseModel,
  onToggleStar,
  onShowInFolder,
}: LibraryInspectorProps) {
  const selectedPath = itemDialog.selectedPath;
  const selected = useSelectionStore((state) =>
    selectedPath ? state.selectedPaths.has(selectedPath) : false,
  );
  const selecting = useSelectionStore((state) => state.selectedPaths.size > 0);
  const toggle = useSelectionStore((state) => state.toggle);
  const itemFolder = starredView && selectedPath ? parentFolderPath(selectedPath) : folderPath;

  return (
    <Suspense fallback={null}>
      <GalleryItemDialog
        {...itemDialog}
        hasCaptionBackup={hasCaptionBackup}
        transitionRef={transitionRef}
        suspended={suspended}
        currentFolder={itemFolder}
        onCaptionSaved={onCaptionSaved}
        onResolveIssue={onResolveIssue}
        onReviewCandidate={onReviewCandidate}
        onResolveDuplicate={onResolveDuplicate}
        onReviewQuality={onReviewQuality}
        onAutoCaptionItem={onAutoCaptionItem}
        onGenerateFromWorkflow={onGenerateFromWorkflow}
        onShowcaseModel={onShowcaseModel}
        onToggleStar={onToggleStar}
        onShowInFolder={onShowInFolder}
        selected={selected}
        selecting={selecting}
        onToggleSelect={toggle}
      />
    </Suspense>
  );
}
