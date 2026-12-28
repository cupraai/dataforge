import { memo, useLayoutEffect } from "react";
import type { InstructionKind } from "@/entities/caption/folderInstructions";
import type { FolderTab, ReviewQueueId } from "@/entities/navigation/folderHistory";
import { useActivityPanelStore } from "@/entities/operation/activityPanelStore";
import { useJobOutcomeNotificationActions } from "@/features/activity/useJobOutcomeNotificationActions";
import type { useFolderAutomation } from "@/features/operations/useFolderAutomation";
import type { WorkspaceTransition } from "@/shared/hooks/useWorkspaceTransitions";
import type { FolderResponse, GalleryItem } from "@/shared/types";
import { useFolderAutomationStore } from "./folderAutomationStore";
import { useFolderAutomationHost } from "./useFolderAutomationHost";

interface FolderAutomationSyncProps {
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

/** Subscribes to gallery session & selection in isolation so AppContent stays unsubscribed. */
export const FolderAutomationSync = memo(function FolderAutomationSync(
  props: FolderAutomationSyncProps,
) {
  const automation = useFolderAutomationHost(props);
  const showJob = useActivityPanelStore((state) => state.showJob);

  useJobOutcomeNotificationActions({
    currentFolder: props.folder?.path,
    actions: automation.actions,
    showJob,
  });

  useLayoutEffect(() => {
    useFolderAutomationStore.getState().setSnapshot(automation);
  }, [automation]);

  useLayoutEffect(
    () => () => {
      useFolderAutomationStore.getState().setSnapshot(null);
    },
    [],
  );

  return null;
});
