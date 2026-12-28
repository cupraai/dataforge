import { memo, useLayoutEffect, type Dispatch, type SetStateAction } from "react";
import type { ListingPatch } from "@/entities/asset/model/folderItemPatch";
import type { WorkspaceTransition } from "@/shared/hooks/useWorkspaceTransitions";
import type { FolderResponse, GalleryItem } from "@/shared/types";
import { useGallerySessionStore } from "./gallerySessionStore";
import { useGallerySession } from "./useGallerySession";

interface GallerySessionSyncProps {
  items: GalleryItem[];
  models: GalleryItem[];
  folderPath: string | undefined;
  viewKey: string | undefined;
  setFolder: Dispatch<SetStateAction<FolderResponse | null>>;
  patchItems: (patch: ListingPatch) => void;
  refreshFolder: () => Promise<void>;
  syncBaseline: () => Promise<void> | void;
  requestTransition?: WorkspaceTransition;
}

/** Renders nothing; keeps `useGallerySessionStore` synced without re-rendering `AppContent`. */
export const GallerySessionSync = memo(function GallerySessionSync(props: GallerySessionSyncProps) {
  const session = useGallerySession(props);

  useLayoutEffect(() => {
    useGallerySessionStore.getState().setSession(session);
  }, [session]);

  useLayoutEffect(
    () => () => {
      useGallerySessionStore.getState().setSession(null);
    },
    [],
  );

  return null;
});
