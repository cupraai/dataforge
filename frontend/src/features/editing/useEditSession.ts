import { useCallback, useState, type Dispatch, type RefObject, type SetStateAction } from "react";
import type { EditProgressEventKind } from "@/features/editing/editProgressEvent";
import { useDraftHistory } from "@/features/editing/useDraftHistory";
import { useEditRun, type EditResult } from "@/features/editing/useEditRun";
import { useLatestRef } from "@/shared/hooks/useLatestRef";
import type { GalleryItem } from "@/shared/types";

export interface UseEditSessionOptions<TDraft, TSpec> {
  item: GalleryItem | undefined;
  onEdited?: () => void | Promise<void>;
  /** Initial draft state; invoked only on mount. */
  initialDraft: () => TDraft;
  /** True once source metadata and the server's saved edit state have both loaded. */
  ready: boolean;
  /** Scope for undo/redo history; defaults to `ready ? item.path : null`. */
  historyScope?: string | null;
  progressEvent?: EditProgressEventKind;
  beforeRun?: () => void;
  /** Cancels in-flight side effects before apply, revert, or reset. */
  beforeAction?: (action: "apply" | "revert" | "reset") => void;
  /** Returns false to block Apply (e.g. an undecided fill result). */
  canApply?: () => boolean;
  isIdentity: (draft: TDraft) => boolean;
  toSpec: (draft: TDraft) => TSpec;
  specsEqual: (a: TSpec, b: TSpec) => boolean;
  /** Applies the serialized spec and returns its server result. */
  applyRequest: (path: string, spec: TSpec) => Promise<EditResult>;
  /** Describes a completed apply in the success toast. */
  describeApply: (name: string, draft: TDraft, spec: TSpec) => string;
  /** Reverts the file back to its original backup. */
  revertRequest: (path: string) => Promise<EditResult>;
  /** Optional cooperative cancel for long-running server renders (video/audio). */
  cancelRequest?: (path: string) => Promise<unknown>;
  /** Reseeds draft and domain UI state (aspect lock, mask selection, playhead) from `spec`. */
  onSeed: (spec: TSpec | null) => void;
}

export interface EditSession<TDraft, TSpec> {
  draft: TDraft;
  setDraft: Dispatch<SetStateAction<TDraft>>;
  draftRef: RefObject<TDraft>;
  savedSpec: TSpec | null;
  setSavedSpec: Dispatch<SetStateAction<TSpec | null>>;
  savedSpecRef: RefObject<TSpec | null>;
  applying: boolean;
  progress: number | null;
  hasBackup: boolean;
  setHasBackup: (hasBackup: boolean) => void;
  applyingRef: RefObject<boolean>;
  mountedRef: RefObject<boolean>;
  dirty: boolean;
  undoDraft: () => boolean;
  redoDraft: () => boolean;
  canUndo: boolean;
  canRedo: boolean;
  resetDraft: () => void;
  apply: () => void;
  cancel: () => void;
  revert: () => void;
}

/**
 * Shared edit-session controller for image, video, and audio editing: owns draft state,
 * undo/redo history, dirty tracking, apply/revert/cancel lifecycle, progress events, and
 * quality re-checking. Timeline uses only `entities/edit/historyCore` because it autosaves.
 */
export function useEditSession<TDraft, TSpec>(
  options: UseEditSessionOptions<TDraft, TSpec>,
): EditSession<TDraft, TSpec> {
  const optionsRef = useLatestRef(options);
  const [draft, setDraft] = useState<TDraft>(options.initialDraft);
  const [savedSpec, setSavedSpec] = useState<TSpec | null>(null);

  const draftRef = useLatestRef(draft);
  const savedSpecRef = useLatestRef(savedSpec);

  const historyScope =
    options.historyScope !== undefined
      ? options.historyScope
      : options.ready
        ? (options.item?.file.path ?? null)
        : null;
  const history = useDraftHistory(draft, setDraft, historyScope, savedSpec);

  const editRun = useEditRun({
    item: options.item,
    onEdited: options.onEdited,
    ready: options.ready,
    progressEvent: options.progressEvent,
    beforeRun: options.beforeRun,
  });
  const { run: runEdit, applyingRef } = editRun;

  const resetDraft = useCallback(() => {
    const current = optionsRef.current;
    current.beforeAction?.("reset");
    current.onSeed(savedSpecRef.current);
  }, [optionsRef, savedSpecRef]);

  const revert = useCallback(() => {
    const current = optionsRef.current;
    current.beforeAction?.("revert");
    runEdit(
      (mediaPath) => optionsRef.current.revertRequest(mediaPath),
      (name) => `Restored the original ${name}.`,
      () => {
        setSavedSpec(null);
        optionsRef.current.onSeed(null);
      },
    );
  }, [optionsRef, runEdit]);

  const apply = useCallback(() => {
    const current = optionsRef.current;
    if (current.canApply && !current.canApply()) return;
    const currentDraft = draftRef.current;

    // An identity draft restores the backup instead of re-encoding.
    if (current.isIdentity(currentDraft)) {
      revert();
      return;
    }

    current.beforeAction?.("apply");
    const spec = current.toSpec(currentDraft);
    runEdit(
      (mediaPath) => optionsRef.current.applyRequest(mediaPath, spec),
      (name) => optionsRef.current.describeApply(name, currentDraft, spec),
      () => setSavedSpec(spec),
    );
  }, [draftRef, optionsRef, revert, runEdit]);

  const cancel = useCallback(() => {
    const { item, cancelRequest } = optionsRef.current;
    if (!item || !cancelRequest || !applyingRef.current) return;
    void cancelRequest(item.file.path);
  }, [applyingRef, optionsRef]);

  // Dirty vs disk, not an untouched source: an identity draft after a write means Revert.
  const dirty =
    options.ready &&
    (savedSpec === null
      ? !options.isIdentity(draft)
      : !options.specsEqual(options.toSpec(draft), savedSpec));

  return {
    draft,
    setDraft,
    draftRef,
    savedSpec,
    setSavedSpec,
    savedSpecRef,
    applying: editRun.applying,
    progress: editRun.progress,
    hasBackup: editRun.hasBackup,
    setHasBackup: editRun.setHasBackup,
    applyingRef: editRun.applyingRef,
    mountedRef: editRun.mountedRef,
    dirty,
    undoDraft: history.undo,
    redoDraft: history.redo,
    canUndo: history.canUndo,
    canRedo: history.canRedo,
    resetDraft,
    apply,
    cancel,
    revert,
  };
}
