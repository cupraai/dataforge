import { useCallback, useRef, useState, type RefObject } from "react";
import { formatApiError } from "@/shared/api/http";
import { useOptionalServerEvent } from "@/shared/events/serverEvents";
import { useNotify } from "@/shared/notifications/notifications";
import { checkMediaQuality } from "@/entities/asset/api/quality";
import { hasQualityFindings, qualityCheckLabel } from "@/entities/asset/model/quality";
import { replacedExternallyMessage } from "@/entities/asset/mediaActionMessages";
import type { GalleryItem } from "@/shared/types";
import {
  editProgressFromEvent,
  type EditProgressEventKind,
} from "@/features/editing/editProgressEvent";
import { useLatestRef } from "@/shared/hooks/useLatestRef";
import { useChanged } from "@/shared/hooks/useChanged";
import { useMountedRef } from "@/shared/hooks/useMountedRef";

export interface EditRunOptions {
  item: GalleryItem | undefined;
  onEdited?: () => void | Promise<void>;
  /** The saved spec has seeded the draft; a run before then would write a draft missing it. */
  ready: boolean;
  /** A server-side render whose events of this type report its progress. */
  progressEvent?: EditProgressEventKind;
  /** Runs right before the request, such as pausing playback. */
  beforeRun?: () => void;
}

export interface EditResult {
  has_backup: boolean;
  replaced_externally: boolean;
}

export interface EditRun {
  applying: boolean;
  /** Null when the output length could not be predicted. */
  progress: number | null;
  hasBackup: boolean;
  setHasBackup: (hasBackup: boolean) => void;
  /** Set as a run starts, so a double click or a shortcut cannot start a second one. */
  applyingRef: RefObject<boolean>;
  mountedRef: RefObject<boolean>;
  /** `settle` records what is now on disk so Apply stays quiet until the next change. */
  run: (
    request: (path: string) => Promise<EditResult>,
    describe: (name: string) => string,
    settle: () => void,
  ) => void;
}

/** The apply and revert round trip the gallery's edit hooks share. */
export function useEditRun(options: EditRunOptions): EditRun {
  const notify = useNotify();
  // An apply outliving an item swap keeps its starting values.
  const optionsRef = useLatestRef(options);
  const mountedRef = useMountedRef();
  const applyingRef = useRef(false);
  const [applying, setApplying] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [hasBackup, setHasBackup] = useState(false);

  // Separate from the editor's reset so a listing that learns about a backup keeps the draft.
  const { item } = options;
  const pathChanged = useChanged(item?.file.path);
  const listedBackupChanged = useChanged(item?.edit.has_backup);
  if (pathChanged || listedBackupChanged) setHasBackup(item?.edit.has_backup ?? false);

  useOptionalServerEvent((event) => {
    const { progressEvent, item: current } = optionsRef.current;
    if (!progressEvent || !current) return;
    const nextProgress = editProgressFromEvent(event, progressEvent, current.file.path);
    if (nextProgress !== undefined) setProgress(nextProgress);
  });

  // An edit drops the findings of the file it changes, whether or not it solved them. Not part of
  // the run: a video's check takes a while, and the editor is free meanwhile.
  const recheckQuality = useCallback(
    async (path: string, name: string, onEdited: EditRunOptions["onEdited"]) => {
      try {
        const { item: checked } = await checkMediaQuality(path);
        if (!hasQualityFindings(checked)) return;
        const labels = checked.review.quality_findings.map(qualityCheckLabel).join(", ");
        notify({ variant: "warning", message: `${name} still has a quality finding: ${labels}.` });
        await onEdited?.();
      } catch (error) {
        notify({
          variant: "danger",
          message: `Could not check the quality of ${name} again: ${formatApiError(error)}`,
        });
      }
    },
    [notify],
  );

  const run = useCallback<EditRun["run"]>(
    (request, describe, settle) => {
      const { item: currentItem, ready, beforeRun, onEdited } = optionsRef.current;
      if (applyingRef.current || !ready || !currentItem) return;

      // Snapshotted so an item swap mid-render cannot retarget the write.
      const mediaPath = currentItem.file.path;
      const name = currentItem.file.name;

      beforeRun?.();
      applyingRef.current = true;
      setApplying(true);
      setProgress(null);

      void (async () => {
        try {
          const result = await request(mediaPath);
          if (mountedRef.current) setHasBackup(result.has_backup);
          notify({ variant: "success", message: describe(name) });
          if (result.replaced_externally) {
            notify({ variant: "warning", message: replacedExternallyMessage(name) });
          }
          await onEdited?.();
          if (mountedRef.current) settle();
          if (hasQualityFindings(currentItem)) void recheckQuality(mediaPath, name, onEdited);
        } catch (error) {
          // Unguarded by mountedRef: the store outlives this dialog, so a finish after close reports.
          notify({
            variant: "danger",
            message: `Could not edit ${name}: ${formatApiError(error)}`,
          });
        } finally {
          applyingRef.current = false;
          if (mountedRef.current) {
            setApplying(false);
            setProgress(null);
          }
        }
      })();
    },
    [mountedRef, notify, optionsRef, recheckQuality],
  );

  return { applying, progress, hasBackup, setHasBackup, applyingRef, mountedRef, run };
}
