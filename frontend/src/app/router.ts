import {
  createRootRoute,
  createRoute,
  createRouter,
  redirect,
  type RouterHistory,
} from "@tanstack/react-router";
import {
  FOLDER_TAB_PATHS,
  isInstructionKind,
  isReviewQueue,
  STARRED_PATHNAME,
  type ReviewQueueId,
} from "@/entities/navigation/folderHistory";
import { EDITOR_ROUTE, isEditorKind } from "@/entities/navigation/editorLocation";
import { STUDIO_ROUTE } from "@/entities/navigation/studioLocation";
import type { InstructionKind } from "@/entities/caption/folderInstructions";
import { installHistoryPopGate } from "@/shared/lib/historyPopGate";

/**
 * The folder's four tabs (files, review, statistics, instructions), Starred, the video editor and
 * Studio.
 * The routes render nothing: the always-mounted shell reads the location.
 */

declare module "@tanstack/react-router" {
  interface Register {
    router: AppRouter;
  }
  interface HistoryState {
    /** The folder view's scroll memory key; the editor's entry copies its gallery's. */
    entryKey?: string;
    /** The editor's entry was pushed over the gallery, so leaving it can step back. */
    editorOverGallery?: boolean;
  }
}

export interface GallerySearch {
  /** The folder shown; the server's default folder when absent. */
  path?: string;
}

export interface ReviewSearch extends GallerySearch {
  queue?: ReviewQueueId;
}

export interface InstructionsSearch extends GallerySearch {
  doc?: InstructionKind;
}

export interface EditorSearch {
  /** The video or project edited, or for a new video project the folder it is made in. */
  path: string;
}

function pathParam(search: Record<string, unknown>): string | undefined {
  return typeof search.path === "string" && search.path ? search.path : undefined;
}

function validateFolderSearch(search: Record<string, unknown>): GallerySearch {
  const path = pathParam(search);
  return path ? { path } : {};
}

export function createAppRouter(history?: RouterHistory) {
  if (!history && typeof window !== "undefined") installHistoryPopGate();
  const rootRoute = createRootRoute();
  const galleryRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: FOLDER_TAB_PATHS.files,
    validateSearch: validateFolderSearch,
  });
  const reviewRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: FOLDER_TAB_PATHS.review,
    validateSearch: (search): ReviewSearch => {
      const path = pathParam(search);
      const queue = isReviewQueue(search.queue) ? search.queue : undefined;
      return { ...(path ? { path } : {}), ...(queue ? { queue } : {}) };
    },
  });
  const statisticsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: FOLDER_TAB_PATHS.statistics,
    validateSearch: validateFolderSearch,
  });
  const instructionsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: FOLDER_TAB_PATHS.instructions,
    validateSearch: (search): InstructionsSearch => {
      const path = pathParam(search);
      const doc = isInstructionKind(search.doc) ? search.doc : undefined;
      return { ...(path ? { path } : {}), ...(doc ? { doc } : {}) };
    },
  });
  const starredRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: STARRED_PATHNAME,
  });
  const editorRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: EDITOR_ROUTE,
    validateSearch: (search): EditorSearch => ({ path: pathParam(search) ?? "" }),
    beforeLoad: ({ params, search }) => {
      if (!isEditorKind(params.kind) || !search.path) throw redirect({ to: "/", replace: true });
    },
  });
  const studioRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: STUDIO_ROUTE,
    validateSearch: (search): EditorSearch => ({ path: pathParam(search) ?? "" }),
    beforeLoad: ({ search }) => {
      if (!search.path) throw redirect({ to: "/", replace: true });
    },
  });
  // Any other address opens the gallery rather than an empty page.
  const fallbackRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "$",
    beforeLoad: () => {
      throw redirect({ to: "/", replace: true });
    },
  });

  return createRouter({
    routeTree: rootRoute.addChildren([
      galleryRoute,
      reviewRoute,
      statisticsRoute,
      instructionsRoute,
      starredRoute,
      editorRoute,
      studioRoute,
      fallbackRoute,
    ]),
    history,
  });
}

export type AppRouter = ReturnType<typeof createAppRouter>;
