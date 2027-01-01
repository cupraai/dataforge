import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { fetchCaption, saveCaption } from "@/entities/caption/api/captions";
import { captionUpdateDiffers } from "@/entities/asset/model/folderItemPatch";
import { isCaptionable } from "@/entities/asset/model/itemKind";
import type { CaptionReadError, CaptionSaveResponse, GalleryItem } from "@/shared/types";
import { isApiErrorCode } from "@/shared/api/http";
import { deferNonCriticalWork } from "@/shared/lib/defer";
import { useChanged } from "@/shared/hooks/useChanged";
import { useDebouncedSave } from "@/shared/hooks/useDebouncedSave";
import { useStaleRequest } from "@/shared/hooks/useStaleRequest";

type CaptionFields = Pick<
  CaptionSaveResponse,
  "description" | "caption_status" | "has_description" | "caption_revision"
>;

/** Identifies what the listing shows, so a changed revision with unchanged text still syncs. */
function captionFieldsOf(
  item: GalleryItem,
): CaptionFields & Pick<CaptionSaveResponse, "caption_read_error"> {
  return {
    description: item.caption.description ?? null,
    has_description: item.caption.has_description,
    caption_status: item.caption.status,
    caption_revision: item.caption.revision ?? null,
    caption_read_error: item.caption.read_error ?? null,
  };
}

function itemCaptionRevision(item: CaptionFields): string {
  return JSON.stringify({
    description: item.description,
    caption_status: item.caption_status,
    has_description: item.has_description,
    caption_revision: item.caption_revision ?? null,
  });
}

type CaptionSavePayload = {
  path: string;
  text: string;
};

interface UseGalleryItemCaptionOptions {
  item: GalleryItem | undefined;
  onCaptionSaved: (path: string, update: CaptionSaveResponse) => void;
  autoSave?: boolean;
}

const isCaptionConflict = (error: unknown) => isApiErrorCode(error, "caption_conflict");

export function useGalleryItemCaption({
  item,
  onCaptionSaved,
  autoSave = true,
}: UseGalleryItemCaptionOptions) {
  const [captionOverride, setCaptionOverride] = useState<{ path: string; text: string } | null>(
    null,
  );
  const [readErrorOverride, setReadErrorOverride] = useState<{
    path: string;
    error: CaptionReadError | null;
  } | null>(null);
  // Path whose unreadable caption the user chose to replace; clears automatically on item change.
  const [replacingPath, setReplacingPath] = useState<string | undefined>(undefined);
  const itemPath = item?.file.path;
  const caption =
    captionOverride !== null && captionOverride.path === itemPath
      ? captionOverride.text
      : (item?.caption.description ?? "");
  const readError =
    readErrorOverride !== null && readErrorOverride.path === itemPath
      ? readErrorOverride.error
      : (item?.caption.read_error ?? null);
  const { next, isCurrent } = useStaleRequest();
  const captionRef = useRef(caption);
  const captionRevisionRef = useRef<string | null>(null);
  // Per path, since a save for the previous item can run after the next opens.
  const serverRevisionsRef = useRef(new Map<string, string | null>());
  // Revisions shown since this item opened.
  const shownRevisionsRef = useRef(new Set<string>());
  // Armed by a save: an older poll can echo a revision; a restore to earlier text still syncs.
  const staleRevisionsRef = useRef<Set<string> | null>(null);

  const markRevision = useCallback((revision: string) => {
    captionRevisionRef.current = revision;
    shownRevisionsRef.current.add(revision);
  }, []);

  const armStaleRevisions = useCallback((saved: string) => {
    const stale = new Set(shownRevisionsRef.current);
    stale.delete(saved);
    staleRevisionsRef.current = stale;
  }, []);

  const rememberServerRevision = useCallback((path: string, fields: CaptionFields) => {
    serverRevisionsRef.current.set(path, fields.caption_revision ?? null);
  }, []);

  const itemPathRef = useRef(itemPath);
  // Read by effects and async saves; layout effects run before any effect of this render.
  useLayoutEffect(() => {
    captionRef.current = caption;
    itemPathRef.current = itemPath;
  });

  const pathChanged = useChanged(itemPath);
  if (pathChanged && replacingPath !== undefined) setReplacingPath(undefined);
  const replacingUnreadable = replacingPath !== undefined && replacingPath === itemPath;
  const itemRevision = item ? itemCaptionRevision(captionFieldsOf(item)) : null;

  const persistCaption = useCallback(
    async (payload: CaptionSavePayload) => {
      const result = await saveCaption(payload.path, payload.text, {
        baseRevision: serverRevisionsRef.current.get(payload.path) ?? null,
      });
      rememberServerRevision(payload.path, result);

      if (itemPathRef.current !== payload.path) {
        onCaptionSaved(payload.path, result);
        return;
      }

      setReadErrorOverride((current) =>
        current === null
          ? null
          : current.path === payload.path
            ? { path: payload.path, error: null }
            : null,
      );
      setCaptionOverride((current) => {
        const text = current?.path === payload.path ? current.text : captionRef.current;
        if (text.trim() !== payload.text) return current;
        if (text === result.description || text.trim() === (result.description ?? "")) {
          return current;
        }
        return { path: payload.path, text: result.description ?? "" };
      });
      // Match the folder revision from onCaptionSaved so background sync does not wipe a save.
      const saved = itemCaptionRevision(result);
      armStaleRevisions(saved);
      markRevision(saved);
      onCaptionSaved(payload.path, result);
    },
    [armStaleRevisions, markRevision, onCaptionSaved, rememberServerRevision],
  );

  const {
    saveState,
    saveError,
    scheduleSave,
    flushPendingSave,
    retrySave,
    resolveConflict,
    markConflict,
    setBaseline,
    invalidateInFlight,
    hasUnsavedChanges,
    discardPendingSave,
    saving,
  } = useDebouncedSave<CaptionSavePayload>({
    errorMessage: "Failed to save caption",
    save: persistCaption,
    isUnchanged: (pending, lastSaved) => pending.text === lastSaved.text,
    isConflict: isCaptionConflict,
  });

  /** Shows the server's caption as the clean state; `fields` is a listing item or a fresh read. */
  const adoptServerCaption = useCallback(
    (
      path: string,
      fields: CaptionFields & Pick<CaptionSaveResponse, "caption_read_error">,
      fromListing = false,
    ) => {
      const text = fields.description ?? "";
      const error = fields.caption_read_error ?? null;
      if (fromListing) {
        setCaptionOverride((current) => (current === null ? null : null));
        setReadErrorOverride((current) => (current === null ? null : null));
      } else {
        setCaptionOverride({ path, text });
        setReadErrorOverride({ path, error });
      }
      setBaseline({ path, text });
      rememberServerRevision(path, fields);
      markRevision(itemCaptionRevision(fields));
    },
    [markRevision, rememberServerRevision, setBaseline],
  );

  useEffect(() => {
    if (!itemPath || !item) return;

    if (autoSave) {
      void flushPendingSave();
    }
    invalidateInFlight();
    shownRevisionsRef.current.clear();
    staleRevisionsRef.current = null;
    // The listing's caption shows at once; the read below replaces it, so this is server sync.
    // oxlint-disable-next-line react-hooks/set-state-in-effect -- adopts server state with the fetch
    adoptServerCaption(itemPath, captionFieldsOf(item), true);
    // A model file takes no caption; the server refuses to read one for it.
    if (!isCaptionable(item.file)) return;

    const requestId = next();

    const cancelDeferredCaptionLoad = deferNonCriticalWork(() => {
      void fetchCaption(itemPath)
        .then((fresh) => {
          if (!isCurrent(requestId)) return;

          if (hasUnsavedChanges({ path: itemPath, text: captionRef.current })) {
            return;
          }

          if (!captionUpdateDiffers(item, fresh)) return;

          adoptServerCaption(itemPath, fresh);
          onCaptionSaved(itemPath, fresh);
        })
        .catch(() => {});
    });

    return cancelDeferredCaptionLoad;
    // itemPath only, not item: onCaptionSaved replaces the item object and would retrigger.
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- isCurrent/next/item omitted on purpose
  }, [
    adoptServerCaption,
    autoSave,
    flushPendingSave,
    hasUnsavedChanges,
    invalidateInFlight,
    itemPath,
    onCaptionSaved,
  ]);

  useEffect(() => {
    if (!itemPath || !item || itemRevision === null) return;

    const stale = staleRevisionsRef.current;
    if (stale) {
      // Stale poller echo from before the last save; applying it would undo the save.
      if (stale.has(itemRevision)) return;
      // The save itself, or something newer: the server has caught up.
      staleRevisionsRef.current = null;
    }

    if (captionRevisionRef.current === itemRevision) return;

    const hadPreviousRevision = captionRevisionRef.current !== null;

    markRevision(itemRevision);

    if (!hadPreviousRevision) return;

    if (hasUnsavedChanges({ path: itemPath, text: captionRef.current })) {
      return;
    }

    const incomingCaption = item.caption.description ?? "";
    const current = captionRef.current;
    if (current === incomingCaption || current.trim() === incomingCaption) {
      // Our own save echoed back: keep the buffer, take the revision.
      rememberServerRevision(itemPath, captionFieldsOf(item));
      const incomingError = item.caption.read_error ?? null;
      setReadErrorOverride((cur) =>
        cur === null ? null : { path: itemPath, error: incomingError },
      );
      return;
    }

    adoptServerCaption(itemPath, captionFieldsOf(item), true);
  }, [
    adoptServerCaption,
    hasUnsavedChanges,
    item,
    itemPath,
    itemRevision,
    markRevision,
    rememberServerRevision,
  ]);

  const captionLocked = readError !== null && !replacingUnreadable;

  const handleCaptionChange = useCallback(
    (value: string) => {
      if (!item || captionLocked) return;
      setCaptionOverride({ path: item.file.path, text: value });
      if (!autoSave) return;
      // Persist trimmed so server echoes match backend normalization; the local buffer keeps exact input.
      scheduleSave({ path: item.file.path, text: value.trim() });
    },
    [autoSave, captionLocked, item, scheduleSave],
  );

  /** Throws away the draft and shows the caption as it is on disk now. */
  const reloadCaption = useCallback(async (): Promise<boolean> => {
    if (!item) return false;
    const path = item.file.path;
    let fresh: CaptionSaveResponse;
    try {
      fresh = await fetchCaption(path);
    } catch {
      return false;
    }
    if (itemPathRef.current !== path) return false;

    discardPendingSave();
    setReplacingPath(undefined);
    adoptServerCaption(path, fresh);
    onCaptionSaved(path, fresh);
    return true;
  }, [adoptServerCaption, discardPendingSave, item, onCaptionSaved]);

  /** Saves the draft over whatever the caption became meanwhile. */
  const overwriteCaption = useCallback(async (): Promise<boolean> => {
    if (!item) return false;
    const path = item.file.path;
    let fresh: CaptionSaveResponse;
    try {
      fresh = await fetchCaption(path);
    } catch {
      return false;
    }
    if (itemPathRef.current !== path) return false;

    rememberServerRevision(path, fresh);
    resolveConflict();
    return flushPendingSave(true);
  }, [flushPendingSave, item, rememberServerRevision, resolveConflict]);

  /** Saves the caption as it stands and clears the file's findings; null on success. */
  const resolveIssue = useCallback(async (): Promise<string | null> => {
    if (!item || captionLocked) return "The caption cannot be saved right now.";
    const path = item.file.path;
    if (autoSave && !(await flushPendingSave())) {
      return "The caption could not be saved, so the issue was not resolved.";
    }
    // Paged away mid-save: the next file has nothing to report about this one.
    if (itemPathRef.current !== path) return null;
    const text = captionRef.current.trim();
    let result: CaptionSaveResponse;
    try {
      result = await saveCaption(path, text, {
        baseRevision: serverRevisionsRef.current.get(path) ?? null,
        resolveIssue: true,
      });
    } catch (error) {
      if (!isCaptionConflict(error)) return "The issue could not be resolved.";
      // The editor's own Reload and Overwrite, with the word diff, settle it before a retry.
      if (itemPathRef.current === path) {
        markConflict({ path, text }, error instanceof Error ? error.message : "Caption changed");
      }
      return "The caption changed elsewhere. Reload or overwrite it, then resolve.";
    }
    rememberServerRevision(path, result);
    if (itemPathRef.current === path) {
      const saved = itemCaptionRevision(result);
      armStaleRevisions(saved);
      markRevision(saved);
      setBaseline({ path, text });
    }
    onCaptionSaved(path, result);
    return null;
  }, [
    armStaleRevisions,
    autoSave,
    captionLocked,
    flushPendingSave,
    item,
    markConflict,
    markRevision,
    onCaptionSaved,
    rememberServerRevision,
    setBaseline,
  ]);

  return {
    caption,
    saveState,
    saveError,
    conflict: saveState === "conflict",
    hasUnsavedChanges:
      item && captionOverride?.path === item.file.path
        ? hasUnsavedChanges({ path: item.file.path, text: caption.trim() })
        : false,
    handleCaptionChange,
    retrySave,
    saving,
    flushPendingSave,
    reloadCaption,
    overwriteCaption,
    resolveIssue,
    /** Why the caption file could not be shown; `null` once it can be, or is being replaced. */
    readError: captionLocked ? readError : null,
    captionLocked,
    replaceUnreadableCaption: () => setReplacingPath(itemPath),
    /** What a save made outside this hook must name as its base. */
    baseRevisionFor: (path: string) => serverRevisionsRef.current.get(path) ?? null,
    discardCaptionChanges: () => {
      discardPendingSave();
      if (item) adoptServerCaption(item.file.path, captionFieldsOf(item), true);
    },
  };
}
