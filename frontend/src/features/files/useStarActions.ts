import { useCallback } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { folderKeys, invalidateStarredCoverStats } from "@/entities/folder/folderQuery";
import { folderKey, parentFolderPath } from "@/shared/lib/folderPath";
import { failureMessage } from "@/entities/asset/mediaActionMessages";
import { updateStars } from "@/entities/folder/stars";
import {
  applyStarredListingTimes,
  applyStarTimes,
  isStarred,
  starTimes,
  type StarTimes,
} from "@/entities/asset/model/starPatch";
import { starredKeys } from "@/entities/folder/starredQuery";
import { useLatestRef } from "@/shared/hooks/useLatestRef";
import { formatCount } from "@/shared/lib/format";
import { useNotify } from "@/shared/notifications/notifications";
import type { FolderResponse, GalleryItem, StarredResponse, StarState } from "@/shared/types";

/** Every cached listing shows the change at once; the folder watcher confirms it later. */
function patchStarTimes(
  queryClient: QueryClient,
  times: StarTimes,
  restored: readonly GalleryItem[],
): void {
  for (const [key, listing] of queryClient.getQueriesData<FolderResponse>({
    queryKey: folderKeys.allFolders,
  })) {
    if (!listing?.items) continue;
    const next = applyStarTimes(listing, times);
    if (next !== listing) queryClient.setQueryData(key, next);
  }
  queryClient.setQueryData<StarredResponse>(
    starredKeys.listing,
    (listing) => listing && applyStarredListingTimes(listing, times, restored),
  );
}

interface StarActionsOptions {
  /** An unstar there removes the card, so it can be undone. */
  starredView: boolean;
  /** The visible selected files, which the selection's Star button acts on. */
  selectedItems: readonly GalleryItem[];
}

/** Stars and unstars files everywhere they are listed; `toggleStar` keeps its identity. */
export function useStarActions({ starredView, selectedItems }: StarActionsOptions) {
  const queryClient = useQueryClient();
  const notify = useNotify();
  const starredViewRef = useLatestRef(starredView);

  /**
   * Shows `planned` at once, then the server's answer; a file it refuses keeps the star it had.
   * Resolves the stars that were saved.
   */
  const write = useCallback(
    async (
      items: readonly GalleryItem[],
      planned: StarState[],
      verb: "star" | "unstar",
    ): Promise<StarState[]> => {
      const before = starTimes(items.map((item) => item.file));
      patchStarTimes(queryClient, starTimes(planned), items);
      try {
        const { stars, failed } = await updateStars(planned);
        const kept = failed.map(({ path }) => ({ path, starred_at: before.get(folderKey(path)) }));
        patchStarTimes(queryClient, starTimes([...stars, ...kept]), items);
        if (failed.length > 0) {
          notify({
            variant: "danger",
            message: failureMessage(
              verb,
              failed.map(({ path, detail }) => ({ path, error: detail })),
            ),
          });
        }
        return stars;
      } catch (error) {
        patchStarTimes(queryClient, before, items);
        notify({
          variant: "danger",
          message: failureMessage(
            verb,
            items.map((item) => ({ path: item.file.path, error })),
          ),
        });
        return [];
      } finally {
        void queryClient.invalidateQueries({ queryKey: starredKeys.listing });
        invalidateStarredCoverStats(
          queryClient,
          items.map((item) => parentFolderPath(item.file.path)),
        );
      }
    },
    [notify, queryClient],
  );

  /** `undoable` confirms with a toast whose Undo gives every file its star back, time included. */
  const setStarred = useCallback(
    async (
      items: readonly GalleryItem[],
      starred: boolean,
      { undoable = false }: { undoable?: boolean } = {},
    ): Promise<void> => {
      const changing = items.filter((item) => isStarred(item) !== starred);
      if (changing.length === 0) return;

      const starredAt = starred ? new Date().toISOString() : null;
      const saved = await write(
        changing,
        changing.map((item) => ({ path: item.file.path, starred_at: starredAt })),
        starred ? "star" : "unstar",
      );
      if (!undoable || saved.length === 0) return;

      const savedKeys = new Set(saved.map((star) => folderKey(star.path)));
      const changed = changing.filter((item) => savedKeys.has(folderKey(item.file.path)));
      const done = starred ? "Starred" : "Unstarred";
      notify({
        variant: "success",
        message:
          changed.length === 1
            ? `${done} ${changed[0].file.name}.`
            : `${done} ${formatCount(changed.length)} files.`,
        undo: async () => {
          const restored = await write(
            changed.map((item) => ({ ...item, file: { ...item.file, starred_at: starredAt } })),
            changed.map((item) => ({
              path: item.file.path,
              starred_at: item.file.starred_at ?? null,
            })),
            starred ? "unstar" : "star",
          );
          return restored.length === changed.length;
        },
      });
    },
    [notify, write],
  );

  const toggleStar = useCallback(
    (item: GalleryItem) => {
      const starred = isStarred(item);
      void setStarred([item], !starred, { undoable: starred && starredViewRef.current });
    },
    [setStarred, starredViewRef],
  );

  const selectionStarred = selectedItems.length > 0 && selectedItems.every(isStarred);
  const starSelection = useCallback(() => {
    void setStarred(selectedItems, !selectionStarred, { undoable: true });
  }, [selectedItems, selectionStarred, setStarred]);

  return { setStarred, toggleStar, selectionStarred, starSelection };
}
