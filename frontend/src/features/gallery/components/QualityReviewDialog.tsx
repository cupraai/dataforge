import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { deleteMedia, openMediaInViewer } from "@/features/gallery/api/media";
import { checkMediaQuality, dismissQualityFindings } from "@/features/gallery/api/quality";
import { videoOriginalUrl } from "@/features/gallery/api/videoEdit";
import { useImageEdit } from "@/features/gallery/hooks/useImageEdit";
import { useMediaResolution } from "@/features/gallery/hooks/useMediaResolution";
import { useVideoEdit } from "@/features/gallery/hooks/useVideoEdit";
import type { AdjustedPicture } from "@/features/gallery/lib/adjustedPicture";
import {
  collectAdjacentDialogMediaTargets,
  schedulePrefetchDialogMedia,
} from "@/features/gallery/lib/dialogMediaPrefetch";
import {
  isEditableImage,
  isEditableVideo,
  isMotion,
  isVideo,
  isWebp,
} from "@/features/gallery/lib/itemKind";
import { qualityCheckLabel, worstQualitySeverity } from "@/features/gallery/lib/quality";
import { StageHintSlot } from "@/features/gallery/lib/stageHintSlot";
import { galleryItemMediaUrl } from "@/features/gallery/lib/thumbnail";
import { evenTrunc } from "@/features/gallery/lib/videoEdit";
import { formatApiError } from "@/shared/api/http";
import { CAPTION_SIDECAR_EXTENSION_LIST } from "@/shared/lib/captionSidecar";
import { useChanged } from "@/shared/hooks/useChanged";
import { useDiscardChanges } from "@/shared/hooks/useDiscardChanges";
import { useEscapeKey } from "@/shared/hooks/useEscapeKey";
import { useGlobalShortcut } from "@/shared/hooks/useGlobalShortcut";
import {
  iconArrowUpRight,
  iconCircleAlert,
  iconCircleCheck,
  iconRefresh,
  iconSquarePen,
  iconTriangleAlert,
  iconX,
} from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { isEditableTarget } from "@/shared/lib/isEditableTarget";
import { trashName } from "@/shared/lib/platform";
import { matchesShortcut, queueIndexAfter, queueStepFor, SHORTCUTS } from "@/shared/lib/shortcuts";
import { useNotify } from "@/shared/notifications/notifications";
import type { GalleryItem, MediaDeleteResponse, QualitySeverity } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { ConfirmDialog } from "@/shared/ui/ConfirmDialog";
import { DialogShell } from "@/shared/ui/DialogShell";
import { DialogSuspendedContext } from "@/shared/ui/dialogSuspendedContext";
import { DiscardChangesDialog } from "@/shared/ui/DiscardChangesDialog";
import { Icon } from "@/shared/ui/Icon";
import { IconButton } from "@/shared/ui/IconButton";
import { PlaybackCheckedVideo } from "@/shared/ui/PlaybackCheckedVideo";
import { Tooltip } from "@/shared/ui/Tooltip";
import { AdjustCanvas } from "./AdjustCanvas";
import { CropOverlay } from "./CropOverlay";
import { ImageEditPanel } from "./ImageEditPanel";
import { ImageEditStage } from "./ImageEditStage";
import { MaskOverlay } from "./MaskOverlay";
import { MediaInfoBar } from "./MediaInfoBar";
import { VideoEditPanel } from "./VideoEditPanel";
import { ZoomableImage } from "./ZoomableImage";

type Outcome = "kept" | "deleted" | "fixed";
type GuardedAction = () => void | Promise<void>;
type PendingAction = "keep" | "delete" | null;

const SEVERITY_GROUPS: ReadonlyArray<{ severity: QualitySeverity; label: string }> = [
  { severity: "error", label: "Errors" },
  { severity: "warning", label: "Warnings" },
];

const OUTCOME_COPY: Record<Outcome, { label: string; text: string }> = {
  kept: { label: "Kept", text: "The findings were cleared; the file is unchanged." },
  deleted: { label: "Deleted", text: "The file and its sidecars were deleted." },
  fixed: { label: "Fixed", text: "Check quality finds nothing wrong with the edited file." },
};

interface QualityReviewDialogProps {
  items: GalleryItem[];
  index: number;
  onClose: () => void;
  onIndexChange: (index: number) => void;
  /** After a file was deleted, so the gallery and the undo notice can follow. */
  onDeleted: (path: string, result: MediaDeleteResponse) => void;
  /** After an applied edit was checked again, so the gallery can follow. */
  onEdited: () => void;
}

export function QualityReviewDialog({
  items,
  index,
  onClose,
  onIndexChange,
  onDeleted,
  onEdited,
}: QualityReviewDialogProps) {
  // Frozen at mount: settling a file changes the listing and would reshuffle it under the index.
  // Only a recheck replaces a file, in place.
  const [queue, setQueue] = useState(() => items);
  const item = queue[index];
  const notify = useNotify();
  const { recordResolution, getResolution } = useMediaResolution();
  const [outcomes, setOutcomes] = useState<ReadonlyMap<string, Outcome>>(() => new Map());
  const [pending, setPending] = useState<PendingAction>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [openingInViewer, setOpeningInViewer] = useState(false);
  const [viewerError, setViewerError] = useState<string | null>(null);
  const [checking, setChecking] = useState<ReadonlySet<string>>(() => new Set());
  // Sticks across files, as in the viewer, so a run of similar fixes needs no re-toggling.
  const [editMode, setEditMode] = useState(false);
  const [revertConfirmOpen, setRevertConfirmOpen] = useState(false);
  const [videoPicture, setVideoPicture] = useState<AdjustedPicture | null>(null);
  const [hintSlot, setHintSlot] = useState<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const standbyVideoRef = useRef<HTMLVideoElement | null>(null);
  const recheckTokensRef = useRef(new Map<string, number>());
  const parentSuspended = useContext(DialogSuspendedContext);
  const outcome = item ? outcomes.get(item.path) : undefined;
  const editTarget = outcome === "deleted" ? undefined : item;
  const itemChecking = item ? checking.has(item.path) : false;

  const recheck = useCallback(
    async (path: string, name: string) => {
      const token = (recheckTokensRef.current.get(path) ?? 0) + 1;
      recheckTokensRef.current.set(path, token);
      setChecking((current) => new Set(current).add(path));
      try {
        const { item: checked } = await checkMediaQuality(path);
        if (recheckTokensRef.current.get(path) !== token) return;
        setQueue((current) => current.map((entry) => (entry.path === path ? checked : entry)));
        setOutcomes((current) => {
          const next = new Map(current);
          if (checked.quality_findings.length === 0) next.set(path, "fixed");
          else next.delete(path);
          return next;
        });
      } catch (caught) {
        if (recheckTokensRef.current.get(path) !== token) return;
        notify({
          variant: "danger",
          message: `Could not check ${name} again: ${formatApiError(caught)}`,
        });
      } finally {
        if (recheckTokensRef.current.get(path) === token) {
          setChecking((current) => {
            const next = new Set(current);
            next.delete(path);
            return next;
          });
          onEdited();
        }
      }
    },
    [notify, onEdited],
  );

  // Not awaited: the editor would stay locked for the length of a video's check.
  const handleEdited = useCallback(() => {
    if (editTarget) void recheck(editTarget.path, editTarget.name);
  }, [editTarget, recheck]);

  const videoEdit = useVideoEdit({
    item: editTarget,
    videoRef,
    standbyVideoRef,
    onEdited: handleEdited,
    editMode,
    setEditMode,
  });
  const imageEdit = useImageEdit({
    item: editTarget,
    onEdited: handleEdited,
    editMode,
    setEditMode,
  });
  const canEditVideo = editTarget ? isEditableVideo(editTarget) : false;
  // The check already counted its frames; editing would keep only the first.
  const animatedWebp =
    editTarget !== undefined &&
    isWebp(editTarget) &&
    editTarget.quality_findings.some((finding) => finding.check === "animated");
  const canEditImage = editTarget ? isEditableImage(editTarget) && !animatedWebp : false;
  const editKind = canEditVideo ? "video" : canEditImage ? "image" : null;
  const activeEdit = canEditVideo ? videoEdit : imageEdit;
  const editing = editMode && editKind !== null;
  const editApplying = videoEdit.applying || imageEdit.applying;
  const busy = pending !== null || editApplying;
  // Pending work is unsaved too, though Apply would not write it.
  const unsavedEdits = editing && (activeEdit.dirty || activeEdit.pending);
  const discard = useDiscardChanges({
    unsavedChanges: unsavedEdits,
    busy,
    suspended: confirmingDelete || revertConfirmOpen,
    onNavigationDiscard: activeEdit.resetDraft,
  });
  const { request: requestDiscard } = discard;
  const childOverlayOpen = confirmingDelete || revertConfirmOpen || discard.confirming;

  if (useChanged(item?.path)) {
    setError(null);
    setConfirmingDelete(false);
    setRevertConfirmOpen(false);
    setOpeningInViewer(false);
    setViewerError(null);
  }

  if ((editMode || revertConfirmOpen) && editKind === null) {
    setEditMode(false);
    setRevertConfirmOpen(false);
  }

  const resetEditDraft = activeEdit.resetDraft;
  // Leaving the file asks before dropping unapplied edits, as the viewer does.
  const guard = useCallback(
    (action: GuardedAction) =>
      requestDiscard(async () => {
        if (unsavedEdits) resetEditDraft();
        await action();
      }),
    [requestDiscard, resetEditDraft, unsavedEdits],
  );

  useEffect(() => {
    return schedulePrefetchDialogMedia(collectAdjacentDialogMediaTargets(queue, index));
  }, [index, queue]);

  const goTo = useCallback(
    (next: number) => {
      if (busy || next < 0 || next >= queue.length || next === index) return;
      void guard(() => onIndexChange(next));
    },
    [busy, guard, index, onIndexChange, queue.length],
  );

  const requestClose = useCallback(() => {
    if (!busy) void guard(onClose);
  }, [busy, guard, onClose]);

  const settle = useCallback(
    (path: string, settled: Outcome) => {
      setOutcomes((current) => new Map(current).set(path, settled));
      if (index < queue.length - 1) {
        onIndexChange(index + 1);
      } else {
        onClose();
      }
    },
    [index, onClose, onIndexChange, queue.length],
  );

  const handleKeep = useCallback(async () => {
    if (!item || busy || outcome || itemChecking) return;

    setPending("keep");
    setError(null);
    try {
      const result = await dismissQualityFindings([item.path]);
      if (result.failed.length > 0) {
        setError(`Could not clear the findings for ${item.name}.`);
        return;
      }
      onEdited();
      settle(item.path, "kept");
    } catch (caught) {
      setError(formatApiError(caught));
    } finally {
      setPending(null);
    }
  }, [busy, item, itemChecking, onEdited, outcome, settle]);

  const requestKeep = useCallback(() => {
    void guard(handleKeep);
  }, [guard, handleKeep]);

  const requestDelete = useCallback(() => {
    if (!outcome && !itemChecking) void guard(() => setConfirmingDelete(true));
  }, [guard, itemChecking, outcome]);

  const toggleEditMode = useCallback(() => {
    void requestDiscard(activeEdit.toggleEditMode);
  }, [activeEdit.toggleEditMode, requestDiscard]);

  const exitEditMode = useCallback(() => {
    void requestDiscard(activeEdit.exitEditMode);
  }, [activeEdit.exitEditMode, requestDiscard]);

  // Escape steps back to viewing first; DialogShell stands down via escape="none".
  useEscapeKey(exitEditMode, editing && !busy && !childOverlayOpen);

  // Open Fill owns Ctrl+Z for its strokes; text fields keep their own undo.
  const draftHistoryKeys = {
    enabled:
      editing &&
      !busy &&
      !childOverlayOpen &&
      !parentSuspended &&
      !(activeEdit === imageEdit && imageEdit.fillActive),
    whenLocked: true,
  };
  useGlobalShortcut(SHORTCUTS.editUndo, () => activeEdit.undoDraft(), draftHistoryKeys);
  useGlobalShortcut(SHORTCUTS.editRedo, () => activeEdit.redoDraft(), draftHistoryKeys);

  const applyEditFromKeys = useCallback(() => {
    if (activeEdit.ready && !activeEdit.applying && activeEdit.dirty && !activeEdit.pending) {
      activeEdit.apply();
    }
  }, [activeEdit]);

  const handleDelete = useCallback(async () => {
    if (!item || busy || outcome) return;

    setConfirmingDelete(false);
    setPending("delete");
    setError(null);
    try {
      const result = await deleteMedia(item.path);
      onDeleted(item.path, result);
      settle(item.path, "deleted");
    } catch (caught) {
      setError(`Could not delete ${item.name}: ${formatApiError(caught)}`);
    } finally {
      setPending(null);
    }
  }, [busy, item, onDeleted, outcome, settle]);

  const handleOpenInViewer = useCallback(async () => {
    if (!item || openingInViewer) return;

    setViewerError(null);
    setOpeningInViewer(true);
    try {
      await openMediaInViewer(item.path);
    } catch (caught) {
      setViewerError(formatApiError(caught));
    } finally {
      setOpeningInViewer(false);
    }
  }, [item, openingInViewer]);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (busy || childOverlayOpen || parentSuspended) return;

      if (editing) {
        if (matchesShortcut(event, SHORTCUTS.applyEdit)) {
          event.preventDefault();
          applyEditFromKeys();
        }
        return;
      }

      if (matchesShortcut(event, SHORTCUTS.resolveOrAccept)) {
        event.preventDefault();
        void handleKeep();
        return;
      }
      if (isEditableTarget(event)) return;
      if (editKind && matchesShortcut(event, SHORTCUTS.editItem)) {
        event.preventDefault();
        toggleEditMode();
        return;
      }
      if (matchesShortcut(event, SHORTCUTS.deleteItem)) {
        event.preventDefault();
        requestDelete();
        return;
      }

      const step = queueStepFor(event);
      if (!step) return;
      event.preventDefault();
      goTo(queueIndexAfter(step, index, queue.length));
    };

    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [
    applyEditFromKeys,
    busy,
    childOverlayOpen,
    editKind,
    editing,
    goTo,
    handleKeep,
    index,
    parentSuspended,
    queue.length,
    requestDelete,
    toggleEditMode,
  ]);

  if (!item) return null;

  const findings = item.quality_findings;
  const tone = itemChecking ? "checking" : outcome ? "settled" : worstQualitySeverity(findings);
  const deleted = outcome === "deleted";

  return (
    <>
      <DialogShell
        block="quality-review-dialog"
        label={`Review quality of ${item.name}`}
        onClose={requestClose}
        busy={busy}
        suspended={childOverlayOpen}
        escape={editing ? "none" : "close"}
        scrollLock="quality-review-dialog-open"
      >
        <header className="quality-review-dialog__header">
          <div className="quality-review-dialog__header-text">
            <h2 className="quality-review-dialog__title">Review quality</h2>
            <span className="quality-review-dialog__counter">
              {index + 1} / {queue.length}
            </span>
          </div>
          <div className="quality-review-dialog__header-actions">
            {editKind && (
              <IconButton
                icon={iconSquarePen}
                label={editing ? `Exit ${editKind} editing for ${item.name}` : `Edit ${item.name}`}
                tooltip={editing ? `Exit ${editKind} editing` : `Edit ${editKind}`}
                tone="accent"
                pressed={editing}
                onClick={toggleEditMode}
                disabled={busy}
              />
            )}
            {!isMotion(item) && !deleted && (
              <IconButton
                icon={iconArrowUpRight}
                label="Open in image preview"
                tooltip={viewerError ?? "Open in image preview"}
                busy={openingInViewer}
                onClick={() => {
                  void handleOpenInViewer();
                }}
                tone="accent"
              />
            )}
            <IconButton
              icon={iconX}
              label="Close"
              onClick={requestClose}
              disabled={busy}
              tooltip={false}
            />
          </div>
        </header>

        <div className="quality-review-dialog__body">
          <div
            className={classNames(
              "quality-review-dialog__stage",
              editing && "quality-review-dialog__stage--editing",
            )}
          >
            {deleted ? (
              <p className="quality-review-dialog__gone">This file was deleted.</p>
            ) : editing && canEditVideo ? (
              <>
                <div className="quality-review-dialog__video-backdrop">
                  <PlaybackCheckedVideo
                    // Editing plays the original, which the edits are drawn over.
                    key={`${item.path}#original`}
                    videoRef={videoRef}
                    className="quality-review-dialog__video"
                    style={{ opacity: videoEdit.activeMediaRef !== standbyVideoRef ? 1 : 0 }}
                    aria-hidden={videoEdit.activeMediaRef === standbyVideoRef}
                    src={videoOriginalUrl(item.path)}
                    autoPlay
                    muted
                    playsInline
                    onLoadedMetadata={(event) => {
                      const video = event.currentTarget;
                      recordResolution(video.videoWidth, video.videoHeight, item.path);
                      videoEdit.handleLoadedMetadata(video);
                    }}
                    // Streamed MP4s report Infinity at loadedmetadata and settle later.
                    onDurationChange={(event) =>
                      videoEdit.handleLoadedMetadata(event.currentTarget)
                    }
                  />
                  <video
                    key={`${item.path}#standby`}
                    ref={standbyVideoRef}
                    className="quality-review-dialog__video quality-review-dialog__video--standby"
                    style={{ opacity: videoEdit.activeMediaRef === standbyVideoRef ? 1 : 0 }}
                    aria-hidden={videoEdit.activeMediaRef !== standbyVideoRef}
                    src={videoOriginalUrl(item.path)}
                    preload="auto"
                    muted
                    playsInline
                  />
                </div>
                <AdjustCanvas
                  key={item.path}
                  mediaRef={videoEdit.activeMediaRef}
                  sourceWidth={videoEdit.sourceWidth}
                  sourceHeight={videoEdit.sourceHeight}
                  crop={videoEdit.draft.crop}
                  scale={videoEdit.draft.scale}
                  effect={videoEdit.draft.effect}
                  controls={videoEdit.adjust}
                  onPictureChange={setVideoPicture}
                />
                {videoEdit.draft.masks.length > 0 && !videoEdit.adjust.zoomed && (
                  <MaskOverlay
                    mediaRef={videoEdit.activeMediaRef}
                    src={videoOriginalUrl(item.path)}
                    masks={videoEdit.draft.masks}
                    selectedId={videoEdit.selectedMaskId}
                    sourceWidth={videoEdit.sourceWidth}
                    sourceHeight={videoEdit.sourceHeight}
                    disabled={busy}
                    interactive={videoEdit.maskActive}
                    picture={videoPicture}
                    onSelect={videoEdit.selectMask}
                    onChange={videoEdit.setMaskRect}
                    onRemove={videoEdit.removeMask}
                  />
                )}
                {videoEdit.cropActive && (
                  <CropOverlay
                    mediaRef={videoEdit.activeMediaRef}
                    crop={videoEdit.draft.crop}
                    sourceWidth={videoEdit.sourceWidth}
                    sourceHeight={videoEdit.sourceHeight}
                    aspectRatio={videoEdit.aspectRatio}
                    round={evenTrunc}
                    disabled={busy}
                    onCropChange={videoEdit.setCrop}
                  />
                )}
              </>
            ) : editing ? (
              <ImageEditStage edit={imageEdit} path={item.path} alt={item.name} disabled={busy} />
            ) : isVideo(item) ? (
              <PlaybackCheckedVideo
                key={item.path}
                className="quality-review-dialog__video"
                src={galleryItemMediaUrl(item)}
                controls
                // Loop + muted so autoplay is permitted rather than blocked.
                autoPlay
                loop
                muted
                playsInline
                onLoadedMetadata={(event) => {
                  const video = event.currentTarget;
                  recordResolution(video.videoWidth, video.videoHeight, item.path);
                }}
              />
            ) : (
              <ZoomableImage
                key={item.path}
                className="quality-review-dialog__media-wrap"
                imgClassName="quality-review-dialog__img"
                zoomKeys={!childOverlayOpen && !parentSuspended && !busy}
                src={galleryItemMediaUrl(item)}
                alt={item.name}
                onLoad={(event) => {
                  const img = event.currentTarget;
                  recordResolution(img.naturalWidth, img.naturalHeight, item.path);
                }}
              />
            )}
            {/* The edit panels portal their hint here, over the media they describe. */}
            {editing && <div ref={setHintSlot} className="quality-review-dialog__hint-slot" />}
          </div>

          {editing ? (
            <div className="quality-review-dialog__edit">
              <StageHintSlot.Provider value={hintSlot}>
                {canEditVideo ? (
                  <VideoEditPanel
                    edit={videoEdit}
                    busy={pending !== null}
                    onRevertRequested={() => setRevertConfirmOpen(true)}
                  />
                ) : (
                  <ImageEditPanel
                    edit={imageEdit}
                    busy={pending !== null}
                    onRevertRequested={() => setRevertConfirmOpen(true)}
                  />
                )}
              </StageHintSlot.Provider>
            </div>
          ) : (
            <MediaInfoBar
              item={item}
              resolution={getResolution(item)}
              className="quality-review-dialog__meta"
              role="group"
            />
          )}

          <div className="quality-review-dialog__details" data-scroll-lock-allow>
            <Tooltip content={item.name} whenTruncated>
              <p className="quality-review-dialog__file-name">{item.name}</p>
            </Tooltip>
            <div
              className={classNames(
                "quality-review-dialog__card",
                `quality-review-dialog__card--${tone}`,
              )}
            >
              {itemChecking ? (
                <section className="quality-review-dialog__group">
                  <span className="quality-review-dialog__label">
                    <Icon icon={iconRefresh} className="quality-review-dialog__label-icon" />
                    Checking
                  </span>
                  <p className="quality-review-dialog__text">Checking the edited file again...</p>
                </section>
              ) : outcome ? (
                <section className="quality-review-dialog__group">
                  <span className="quality-review-dialog__label">
                    <Icon icon={iconCircleCheck} className="quality-review-dialog__label-icon" />
                    {OUTCOME_COPY[outcome].label}
                  </span>
                  <p className="quality-review-dialog__text">{OUTCOME_COPY[outcome].text}</p>
                </section>
              ) : (
                SEVERITY_GROUPS.map(({ severity, label }) => {
                  const entries = findings.filter((finding) => finding.severity === severity);
                  if (entries.length === 0) return null;
                  return (
                    <section
                      key={severity}
                      className={classNames(
                        "quality-review-dialog__group",
                        `quality-review-dialog__group--${severity}`,
                      )}
                    >
                      <span className="quality-review-dialog__label">
                        <Icon
                          icon={severity === "error" ? iconCircleAlert : iconTriangleAlert}
                          className="quality-review-dialog__label-icon"
                        />
                        {label}
                      </span>
                      <ul className="quality-review-dialog__list">
                        {entries.map((finding) => (
                          <li key={finding.check} className="quality-review-dialog__text">
                            <strong>{qualityCheckLabel(finding)}.</strong> {finding.message}
                          </li>
                        ))}
                      </ul>
                    </section>
                  );
                })
              )}
            </div>
            {!outcome && !itemChecking && (
              <p className="quality-review-dialog__hint">
                Keep clears the findings and leaves the file as it is. Check quality can flag it
                again on its next run.
                {editKind && " Edit fixes the file here, and every applied edit is checked again."}
              </p>
            )}
            {error && (
              <p className="quality-review-dialog__error" role="alert">
                <Icon icon={iconTriangleAlert} className="quality-review-dialog__error-icon" />
                {error}
              </p>
            )}
          </div>
        </div>

        <footer className="quality-review-dialog__footer">
          <Button disabled={busy || index === 0} onClick={() => goTo(index - 1)}>
            Back
          </Button>
          <Button disabled={busy || index === queue.length - 1} onClick={() => goTo(index + 1)}>
            Skip
          </Button>
          <Button
            variant="danger"
            busy={pending === "delete"}
            disabled={busy || itemChecking || Boolean(outcome)}
            onClick={requestDelete}
          >
            {pending === "delete" ? "Deleting..." : "Delete"}
          </Button>
          <Button
            variant="primary"
            busy={pending === "keep"}
            disabled={busy || itemChecking || Boolean(outcome)}
            onClick={requestKeep}
          >
            {pending === "keep" ? "Keeping..." : "Keep"}
          </Button>
        </footer>
      </DialogShell>

      {confirmingDelete && (
        <ConfirmDialog
          title="Delete file?"
          description={
            <span>
              This will delete <strong>{item.name}</strong>, any matching caption sidecars (
              {CAPTION_SIDECAR_EXTENSION_LIST}) in this folder, and the stored original if the file
              has been edited.
              <br />
              Files are moved to the {trashName()}.
            </span>
          }
          confirmLabel="Delete"
          confirmVariant="danger"
          onConfirm={() => {
            void handleDelete();
          }}
          onCancel={() => setConfirmingDelete(false)}
        />
      )}

      {revertConfirmOpen && (
        <ConfirmDialog
          title="Restore the original?"
          description={
            <span>
              This replaces <strong>{item.name}</strong> with the untouched original stored beside
              it, and discards every edit applied so far.
            </span>
          }
          confirmLabel="Restore"
          confirmVariant="danger"
          busy={editApplying}
          onConfirm={() => {
            setRevertConfirmOpen(false);
            activeEdit.revert();
          }}
          onCancel={() => setRevertConfirmOpen(false)}
        />
      )}

      {discard.promptProps && <DiscardChangesDialog {...discard.promptProps} />}
    </>
  );
}
