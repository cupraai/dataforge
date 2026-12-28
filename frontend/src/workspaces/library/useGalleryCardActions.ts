import { createElement, useCallback, useMemo, useState, type ComponentProps } from "react";
import { openMediaInViewer, renameMedia, type MediaTransferMode } from "@/entities/asset/api/media";
import type { GalleryItemOpenMode } from "@/entities/navigation/viewerStore";
import { FileRenameDialog } from "@/features/files/FileRenameDialog";
import { formatApiError } from "@/shared/api/http";
import { useLatestRef } from "@/shared/hooks/useLatestRef";
import type { WorkspaceTransition } from "@/shared/hooks/useWorkspaceTransitions";
import { useNotify } from "@/shared/notifications/notifications";
import type { OverlayComponentProps } from "@/shared/overlays/overlayStore";
import { useOverlaySlot } from "@/shared/overlays/useOverlaySlot";
import type { GalleryCardAction, GalleryItem } from "@/shared/types";

type FileRenameOverlayProps = ComponentProps<typeof FileRenameDialog> & OverlayComponentProps;

function FileRenameOverlay({ onClose: _onClose, ...props }: FileRenameOverlayProps) {
  return createElement(FileRenameDialog, props);
}

interface UseGalleryCardActionsOptions {
  requestTransition: WorkspaceTransition;
  /** Runs its own transition. */
  openItem: (path: string, mode?: GalleryItemOpenMode) => void;
  openInVideoEditor: (path: string) => void;
  startTransferFor: (path: string, mode: MediaTransferMode) => void;
  openDeleteConfirmFor: (path: string) => void;
  onResolveIssue: (item: GalleryItem) => void;
  onReviewCandidate: (item: GalleryItem) => void;
  onResolveDuplicate: (item: GalleryItem) => void;
  onReviewQuality: (item: GalleryItem) => void;
  onRenamed: (path: string, renamedPath: string) => void;
  onToggleStar: (item: GalleryItem) => void;
}

/** One stable handler for memoized cards; file actions transition first. */
export function useGalleryCardActions(options: UseGalleryCardActionsOptions) {
  const { requestTransition } = options;
  const notify = useNotify();
  const optionsRef = useLatestRef(options);
  const [renameTarget, setRenameTarget] = useState<GalleryItem | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);

  const run = useCallback(
    (action: GalleryCardAction, item: GalleryItem) => {
      // A star lives in the app's database, not the file, so an unsaved caption need not flush.
      if (action === "star") {
        optionsRef.current.onToggleStar(item);
        return;
      }
      if (action === "edit" || action === "save_frame") {
        optionsRef.current.openItem(item.file.path, action === "edit" ? "edit" : "frame");
        return;
      }
      if (action === "open_in_image_preview") {
        void openMediaInViewer(item.file.path).catch((error: unknown) => {
          notify({ variant: "danger", message: formatApiError(error) });
        });
        return;
      }

      void requestTransition(() => {
        const handlers = optionsRef.current;
        switch (action) {
          case "open_in_video_editor":
            handlers.openInVideoEditor(item.file.path);
            break;
          case "copy_file":
            handlers.startTransferFor(item.file.path, "copy");
            break;
          case "move_file":
            handlers.startTransferFor(item.file.path, "move");
            break;
          case "rename_file":
            setRenameError(null);
            setRenameTarget(item);
            break;
          case "resolve_issue":
            handlers.onResolveIssue(item);
            break;
          case "review_candidate":
            handlers.onReviewCandidate(item);
            break;
          case "resolve_duplicate":
            handlers.onResolveDuplicate(item);
            break;
          case "review_quality":
            handlers.onReviewQuality(item);
            break;
          case "delete":
            handlers.openDeleteConfirmFor(item.file.path);
            break;
        }
      });
    },
    [notify, optionsRef, requestTransition],
  );

  const confirmRename = useCallback(
    async (name: string) => {
      if (!renameTarget || renaming) return;

      setRenaming(true);
      setRenameError(null);
      try {
        const result = await renameMedia(renameTarget.file.path, name);
        setRenameTarget(null);
        optionsRef.current.onRenamed(renameTarget.file.path, result.destination);
      } catch (error) {
        setRenameError(formatApiError(error));
      } finally {
        setRenaming(false);
      }
    },
    [optionsRef, renameTarget, renaming],
  );

  const cancelRename = useCallback(() => {
    if (!renaming) setRenameTarget(null);
  }, [renaming]);

  const renameOverlayProps = useMemo(
    () =>
      renameTarget
        ? {
            fileName: renameTarget.file.name,
            busy: renaming,
            error: renameError,
            onConfirm: (name: string) => {
              void confirmRename(name);
            },
            onCancel: cancelRename,
          }
        : null,
    [cancelRename, confirmRename, renameError, renameTarget, renaming],
  );
  useOverlaySlot(FileRenameOverlay, renameOverlayProps, {
    key: "rename-file",
    onDismiss: cancelRename,
  });

  return { run };
}
