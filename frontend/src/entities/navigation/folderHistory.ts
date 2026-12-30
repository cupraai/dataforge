import type { HistoryLocation, RegisteredRouter } from "@tanstack/react-router";
import { editorFolder, editorRequestAt } from "@/entities/navigation/editorLocation";
import { studioProjectAt } from "@/entities/navigation/studioLocation";
import type { InstructionKind } from "@/entities/caption/folderInstructions";
import { STARRED_VIEW_KEY } from "@/shared/constants";
import { parentFolderPath } from "@/shared/lib/folderPath";

/** Which folder and tab a history entry shows, and its scroll key. */

/** The Starred gallery's address; its entries report `STARRED_VIEW_KEY` as their folder. */
export const STARRED_PATHNAME = "/starred";

export const FOLDER_TABS = ["files", "review", "statistics", "instructions"] as const;
export type FolderTab = (typeof FOLDER_TABS)[number];

export const FOLDER_TAB_PATHS: Record<
  FolderTab,
  "/" | "/review" | "/statistics" | "/instructions"
> = {
  files: "/",
  review: "/review",
  statistics: "/statistics",
  instructions: "/instructions",
};

export const REVIEW_QUEUES = ["issues", "duplicates", "quality", "candidates"] as const;
export type ReviewQueueId = (typeof REVIEW_QUEUES)[number];

export function isReviewQueue(value: unknown): value is ReviewQueueId {
  return typeof value === "string" && (REVIEW_QUEUES as readonly string[]).includes(value);
}

export function isInstructionKind(value: unknown): value is InstructionKind {
  return value === "sysprompt" || value === "caption_rules";
}

function normalizedPathname(pathname: string): string {
  return pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
}

/** Which folder tab a pathname names; anything else (including `/` and `/starred`) is `files`. */
export function tabOfPathname(pathname: string): FolderTab {
  const clean = normalizedPathname(pathname);
  if (clean === FOLDER_TAB_PATHS.review) return "review";
  if (clean === FOLDER_TAB_PATHS.statistics) return "statistics";
  if (clean === FOLDER_TAB_PATHS.instructions) return "instructions";
  return "files";
}

// Random prefix plus a counter: `crypto.randomUUID` is absent over plain HTTP on a LAN address.
const ENTRY_KEY_PREFIX = `fs-${Math.random().toString(36).slice(2, 8)}`;
let entryKeyCounter = 0;

function mintEntryKey(): string {
  entryKeyCounter += 1;
  return `${ENTRY_KEY_PREFIX}-${entryKeyCounter}`;
}

/** The folder an open editor works in; null where the gallery itself shows. */
function folderUnderEditor(pathname: string, search: Record<string, unknown>): string | null {
  const request = editorRequestAt(pathname, search);
  if (request) return editorFolder(request);
  const project = studioProjectAt(pathname, search);
  return project && parentFolderPath(project);
}

export function folderOfLocation(
  router: RegisteredRouter,
  location: HistoryLocation = router.history.location,
): string | undefined {
  const search = router.options.parseSearch(location.search);
  if (normalizedPathname(location.pathname) === STARRED_PATHNAME) return STARRED_VIEW_KEY;
  const underEditor = folderUnderEditor(location.pathname, search);
  if (underEditor !== null) return underEditor;
  return typeof search.path === "string" && search.path ? search.path : undefined;
}

export function entryKeyOf(location: HistoryLocation): string | undefined {
  const key: unknown = location.state.entryKey;
  return typeof key === "string" ? key : undefined;
}

export type HistoryMode = "push" | "replace" | "swap" | "none";

export interface FolderTabTarget {
  tab: FolderTab;
  queue?: ReviewQueueId;
  doc?: InstructionKind;
}

function searchForTab(
  path: string | undefined,
  tab: FolderTab,
  options?: { queue?: ReviewQueueId; doc?: InstructionKind },
): Record<string, string> {
  const search: Record<string, string> = {};
  if (path) search.path = path;
  if (tab === "review" && options?.queue) search.queue = options.queue;
  if (tab === "instructions" && options?.doc) search.doc = options.doc;
  return search;
}

/** Records ``path`` and returns the entry's key; a replace keeps the key and active tab. */
export function syncFolderHistory(
  router: RegisteredRouter,
  path: string | undefined,
  mode: HistoryMode,
  tabTarget?: FolderTabTarget,
): string | undefined {
  if (mode === "none") return undefined;
  const location = router.history.location;
  const starred = path === STARRED_VIEW_KEY;
  const currentSearch = router.options.parseSearch(location.search);
  const resolvedTab =
    tabTarget?.tab ?? (mode === "replace" ? tabOfPathname(location.pathname) : "files");
  const to = starred ? STARRED_PATHNAME : FOLDER_TAB_PATHS[resolvedTab];
  const resolvedQueue =
    tabTarget?.queue ??
    (mode === "replace" && isReviewQueue(currentSearch.queue) ? currentSearch.queue : undefined);
  const resolvedDoc =
    tabTarget?.doc ??
    (mode === "replace" && isInstructionKind(currentSearch.doc) ? currentSearch.doc : undefined);
  const search = starred
    ? {}
    : searchForTab(path, resolvedTab, { queue: resolvedQueue, doc: resolvedDoc });

  if (mode === "swap") {
    const entryKey = mintEntryKey();
    void router.navigate({ to, search, replace: true, ignoreBlocker: true, state: { entryKey } });
    return entryKey;
  }

  if (mode === "replace") {
    const entryKey = entryKeyOf(location) ?? mintEntryKey();
    if (folderUnderEditor(location.pathname, currentSearch) === null) {
      void router.navigate({ to, search, replace: true, state: (s) => ({ ...s, entryKey }) });
    } else {
      router.history.replace(location.href, { ...location.state, entryKey });
    }
    return entryKey;
  }

  const entryKey = mintEntryKey();
  void router.navigate({ to, search, state: { entryKey } });
  return entryKey;
}
