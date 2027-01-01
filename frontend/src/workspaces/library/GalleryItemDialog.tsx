import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import {
  singleFileCopySuccessMessage,
  singleFileEmptyPreviewMessage,
} from "@/entities/asset/mediaActionMessages";
import { isAudio, isModel, isVideo, isVideoProjectVideo } from "@/entities/asset/model/itemKind";
import { isStarred } from "@/entities/asset/model/starPatch";
import { mediaCacheKey } from "@/entities/asset/model/thumbnail";
import { useMediaAudioInfo } from "@/entities/asset/model/useMediaAudioInfo";
import { useModelInfo } from "@/entities/asset/model/useModelInfo";
import { reviewProgressLabel } from "@/entities/asset/reviewJump";
import { buildCaptionVocabulary } from "@/entities/caption/captionVocabulary";
import { useComfyWorkflowFlag } from "@/entities/comfy/useComfyWorkflowFlag";
import type { GalleryItemOpenIntent } from "@/entities/navigation/viewerStore";
import type { EmbeddedGenerateWorkflow } from "@/entities/operation/types";
import { useVideoEditorLauncher } from "@/entities/project/VideoEditorContext";
import { useCaptionBackup } from "@/features/captions/useCaptionBackup";
import { useGalleryItemCaption } from "@/features/captions/useGalleryItemCaption";
import { useSaveBeforeLeave } from "@/features/editing/useSaveBeforeLeave";
import { useMediaTransfer } from "@/features/files/useMediaTransfer";
import { useInspectorWidth } from "@/features/viewer/useInspectorWidth";
import { useMediaResolution } from "@/features/viewer/useMediaResolution";
import { useChanged } from "@/shared/hooks/useChanged";
import { useDialogNavigationDraft } from "@/shared/hooks/useDialogNavigationDraft";
import { useDiscardChanges } from "@/shared/hooks/useDiscardChanges";
import type { WorkspaceAction, WorkspaceTransition } from "@/shared/hooks/useWorkspaceTransitions";
import type { CaptionSaveResponse, GalleryItem } from "@/shared/types";
import { DialogSuspendedContext } from "@/shared/ui/dialogSuspendedContext";
import { GalleryItemOverlays } from "@/workspaces/library/GalleryItemActions";
import { GalleryItemDialogContent } from "@/workspaces/library/GalleryItemDialogViews";
import { useGalleryItemBoxes } from "@/workspaces/library/useGalleryItemBoxes";
import { useGalleryItemEditing } from "@/workspaces/library/useGalleryItemEditing";
import { useGalleryItemFileActions } from "@/workspaces/library/useGalleryItemFileActions";
import { useGalleryItemNavigation } from "@/workspaces/library/useGalleryItemNavigation";

const noop = () => {};

interface GalleryItemDialogProps {
  items: GalleryItem[];
  index: number;
  /** A card asked for this item in a mode; each new object enters it once. */
  openIntent?: GalleryItemOpenIntent | null;
  searchQuery?: string;
  searchRegex?: boolean;
  /** Whether this folder has a caption backup at all; gates the per-file restore. */
  hasCaptionBackup?: boolean;
  /** Transfer picker's origin; move/copy stay hidden without it. */
  currentFolder?: string;
  onClose: () => void;
  onPrevious: () => void;
  onNext: () => void;
  onGoTo?: (index: number) => void;
  onCaptionSaved: (path: string, update: CaptionSaveResponse) => void;
  onDeleted?: (path: string) => void;
  /** Renaming stays hidden without it. */
  onRenamed?: (path: string, renamedPath: string) => void;
  onMoved?: (paths: string[]) => void | Promise<void>;
  onCopied?: () => void | Promise<void>;
  onResolveIssue?: (item: GalleryItem) => void;
  onReviewCandidate?: (item: GalleryItem) => void;
  onResolveDuplicate?: (item: GalleryItem) => void;
  onReviewQuality?: (item: GalleryItem) => void;
  /** Runs auto-caption for just this file. */
  onAutoCaptionItem?: (item: GalleryItem) => void;
  /** Offered in the ComfyUI workflow dialog and summary for an output that can generate. */
  onGenerateFromWorkflow?: (workflow: EmbeddedGenerateWorkflow) => void;
  /** Opens the LoRA showcase from a LoRA's own page. */
  onShowcaseModel?: () => void;
  /** The star stays hidden without it; S toggles it too. */
  onToggleStar?: (item: GalleryItem) => void;
  /** Set where the file is shown away from its folder, as in the Starred gallery. */
  onShowInFolder?: (item: GalleryItem) => void;
  /** Whether the open item is in the gallery selection; X toggles it when this is given. */
  selected?: boolean;
  /** Whether any file of the gallery is selected. */
  selecting?: boolean;
  onToggleSelect?: (path: string) => void;
  focusView?: boolean;
  onFocusViewChange?: (focus: boolean) => void;
  /** Editing or capture expanded a docked view: the gallery is covered, its layout unsaved. */
  onEditExpandedChange?: (expanded: boolean) => void;
  transitionRef?: RefObject<WorkspaceTransition | null>;
  /** Another dialog covers the viewer; its keys and focus trap must stay off meanwhile. */
  suspended?: boolean;
}

export function GalleryItemDialog({
  items,
  index,
  openIntent = null,
  searchQuery = "",
  searchRegex = false,
  hasCaptionBackup = false,
  currentFolder,
  onClose,
  onPrevious,
  onNext,
  onGoTo,
  onCaptionSaved,
  onDeleted,
  onRenamed,
  onMoved,
  onCopied,
  onResolveIssue,
  onReviewCandidate,
  onResolveDuplicate,
  onReviewQuality,
  onAutoCaptionItem,
  onGenerateFromWorkflow,
  onShowcaseModel,
  onToggleStar,
  onShowInFolder,
  selected = false,
  selecting = false,
  onToggleSelect,
  focusView = true,
  onFocusViewChange,
  onEditExpandedChange,
  transitionRef,
  suspended = false,
}: GalleryItemDialogProps) {
  const item = items[index];
  const itemPath = item?.file.path ?? "";
  const { recordResolution, getResolution } = useMediaResolution();
  const hasComfyWorkflow = useComfyWorkflowFlag(
    item?.file.path,
    item ? mediaCacheKey(item.file.modified_at, item.file.size) : undefined,
  );

  const captionEditor = useGalleryItemCaption({ item, onCaptionSaved });
  const {
    caption,
    flushPendingSave,
    discardCaptionChanges,
    hasUnsavedChanges: captionDirty,
  } = captionEditor;
  const boxes = useGalleryItemBoxes({
    item,
    itemPath,
    caption,
    onCaptionChange: captionEditor.handleCaptionChange,
  });

  const saveLeave = useSaveBeforeLeave({
    unsavedChanges: captionDirty,
    flushPendingSave,
    retrySave: captionEditor.retrySave,
    overwriteCaption: captionEditor.overwriteCaption,
    conflict: captionEditor.conflict,
    saving: captionEditor.saving,
    discardCaptionChanges,
  });
  const { leaving, flushAndLeave: saveAndLeave } = saveLeave;

  const itemIsModel = item ? isModel(item.file) : false;
  const itemHasAudioInfo = item ? isVideo(item) || isAudio(item) : false;
  const audioInfo = useMediaAudioInfo(item && itemHasAudioInfo ? item.file : null);
  const modelInfo = useModelInfo(item && itemIsModel ? item.file : null);
  const modelArchitecture = modelInfo.status === "ready" ? modelInfo.info.architecture : null;
  const [videoDurationState, setVideoDurationState] = useState<{
    path: string;
    duration: number;
  } | null>(null);
  const videoDuration =
    videoDurationState && videoDurationState.path === item?.file.path
      ? videoDurationState.duration
      : undefined;
  const recordVideoDuration = useCallback((duration: number, path: string) => {
    if (!Number.isFinite(duration) || duration <= 0) return;
    setVideoDurationState((current) =>
      current && current.path === path && current.duration === duration
        ? current
        : { path, duration },
    );
  }, []);
  const starred = item ? isStarred(item) : false;
  const toggleStar = onToggleStar && item && !itemIsModel ? () => onToggleStar(item) : undefined;
  const {
    backup: backupCaption,
    createdAt: backupCreatedAt,
    pending: backupPending,
  } = useCaptionBackup(item?.file.path, hasCaptionBackup && !itemIsModel);
  const captionCompletions = useMemo(() => buildCaptionVocabulary(items), [items]);

  // Survives paging, so a review can step through the files without reopening it each time.
  const [comparingBackup, setComparingBackup] = useState(false);
  const showingBackupDiff = comparingBackup && (backupCaption !== null || backupPending);
  const [comfyWorkflowOpen, setComfyWorkflowOpen] = useState(false);
  const [focusCaptionOf, setFocusCaptionOf] = useState<string | null>(null);
  const itemPathChanged = useChanged(item?.file.path);
  if (itemPathChanged) {
    if (focusCaptionOf !== null && item?.file.path !== focusCaptionOf) setFocusCaptionOf(null);
    if (comfyWorkflowOpen) setComfyWorkflowOpen(false);
  }

  const dialogRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const inspector = useInspectorWidth(dialogRef);

  const transferPaths = useMemo(() => (item ? [item.file.path] : []), [item]);
  const transfer = useMediaTransfer({
    paths: transferPaths,
    onMoved: onMoved ?? noop,
    onCopied: onCopied ?? noop,
    emptyPreviewMessage: singleFileEmptyPreviewMessage,
    copySuccessMessage: singleFileCopySuccessMessage,
  });

  const media = useGalleryItemEditing({ item, openIntent, currentFolder, onCopied });
  const { transferring } = transfer;
  const fileActions = useGalleryItemFileActions({
    item,
    busyElsewhere:
      leaving ||
      transferring !== null ||
      media.animationToMp4.converting ||
      media.frameCapture.saving ||
      media.editApplying,
    flushPendingSave,
    onDeleted,
    onRenamed,
    onCopied,
  });
  const otherWorkBusy =
    leaving ||
    fileActions.deleting ||
    fileActions.renaming ||
    transferring !== null ||
    media.animationToMp4.converting;
  const busy =
    otherWorkBusy || media.frameCapture.saving || media.editApplying || fileActions.converting;
  const parentSuspended = useContext(DialogSuspendedContext);
  const otherOverlayOpen =
    parentSuspended ||
    suspended ||
    fileActions.deleteConfirmOpen ||
    fileActions.renameOpen ||
    media.revertConfirmOpen ||
    comfyWorkflowOpen ||
    transfer.transferDialogOpen ||
    media.animationToMp4.conflict !== null;

  useDialogNavigationDraft({
    unsavedChanges: captionDirty,
    blocked: busy,
    save: () => flushPendingSave(true),
    onDiscard: discardCaptionChanges,
  });
  const discard = useDiscardChanges({
    unsavedChanges: media.unsavedEdits,
    busy,
    suspended: otherOverlayOpen,
    onNavigationDiscard: media.activeEdit.resetDraft,
  });
  const renameDiscard = useDiscardChanges({
    unsavedChanges: media.unsavedEdits,
    busy,
    suspended: otherOverlayOpen && !fileActions.renameOpen,
    description: "Your unapplied media edits will be lost when this file is renamed.",
  });
  const { request: requestDiscard } = discard;
  const { request: requestRename } = renameDiscard;
  const flushAndLeave = useCallback(
    async (action: WorkspaceAction) => {
      if (!busy) await saveAndLeave(action);
    },
    [busy, saveAndLeave],
  );
  const resetEditDraft = media.activeEdit.resetDraft;
  const leave = useCallback(
    (action: WorkspaceAction) =>
      requestDiscard(async () => {
        if (media.unsavedEdits) resetEditDraft();
        await flushAndLeave(action);
      }),
    [requestDiscard, flushAndLeave, resetEditDraft, media.unsavedEdits],
  );

  useEffect(() => {
    if (!transitionRef) return;
    transitionRef.current = leave;
    return () => {
      if (transitionRef.current === leave) transitionRef.current = null;
    };
  }, [leave, transitionRef]);

  const childOverlayOpen = otherOverlayOpen || discard.confirming || renameDiscard.confirming;
  const canTransfer = Boolean(currentFolder) && Boolean(onMoved) && Boolean(onCopied);
  const toggleFrameMode = useCallback(() => {
    void requestDiscard(() => {
      media.setEditMode(false);
      media.frameCapture.toggleFrameMode();
    });
  }, [requestDiscard, media]);
  const toggleEditMode = useCallback(() => {
    void requestDiscard(() => {
      media.setFrameMode(false);
      media.activeEdit.toggleEditMode();
    });
  }, [requestDiscard, media]);
  const exitEditMode = useCallback(
    () => void requestDiscard(media.activeEdit.exitEditMode),
    [media.activeEdit.exitEditMode, requestDiscard],
  );
  const closeDialog = useCallback(() => {
    if (!busy) void leave(onClose);
  }, [busy, leave, onClose]);
  const confirmRename = useCallback(
    (name: string) => requestRename(() => fileActions.rename(name)),
    [fileActions, requestRename],
  );

  // A model has no picture to give the whole window to.
  const inline = Boolean(onFocusViewChange) && (!focusView || itemIsModel) && !media.editExpanded;
  const isFocusView = !inline && !media.editExpanded;
  const workspaceFocusView = Boolean(onFocusViewChange) && (isFocusView || media.editing);
  useEffect(() => {
    if (!media.editExpanded || !onEditExpandedChange) return;
    onEditExpandedChange(true);
    return () => onEditExpandedChange(false);
  }, [media.editExpanded, onEditExpandedChange]);

  const leaveComparison = useCallback(() => setComparingBackup(false), []);
  const nav = useGalleryItemNavigation({
    items,
    index,
    item,
    caption,
    captionLocked: captionEditor.captionLocked,
    resolveIssue: captionEditor.resolveIssue,
    busy,
    childOverlayOpen,
    suspended,
    inline,
    panelRef: dialogRef,
    stageRef,
    editing: media.editing,
    editExpanded: media.editExpanded,
    frameMode: media.frameCapture.frameMode,
    fillActive: media.activeEdit === media.imageEdit && media.imageEdit.fillActive,
    workspaceFocusView,
    showingBackupDiff,
    onLeaveComparison: leaveComparison,
    leave,
    closeDialog,
    onPrevious,
    onNext,
    onGoTo,
    flushPendingSave,
    onFocusCaptionOf: setFocusCaptionOf,
    onDelete: fileActions.openDeleteConfirm,
    selecting,
    onMove: canTransfer ? () => transfer.openTransferPicker("move") : undefined,
    onToggleSelect,
    onApplyEdit: media.editing ? media.applyEditFromKeys : undefined,
    onEdit:
      (media.canEditImageItem || media.canEditAudioItem || media.canEditVideoItem) &&
      !(media.canEditVideoItem && media.playback.problem !== null)
        ? toggleEditMode
        : undefined,
    onRename: onRenamed ? fileActions.openRename : undefined,
    onToggleStar: toggleStar,
    onCaptureFrame:
      media.canCaptureFrame && media.playback.problem === null ? toggleFrameMode : undefined,
    onToggleFocusView:
      onFocusViewChange && !itemIsModel ? () => onFocusViewChange(!focusView) : undefined,
    onExitFrameMode: media.frameCapture.exitFrameMode,
    onExitEditMode: exitEditMode,
    onUndoDraft: () => media.activeEdit.undoDraft(),
    onRedoDraft: () => media.activeEdit.redoDraft(),
    onExitFocusView: onFocusViewChange ? () => onFocusViewChange(false) : undefined,
    onResolveIssue,
    onReviewCandidate,
    onResolveDuplicate,
    onReviewQuality,
    onCopied,
  });

  const videoEditor = useVideoEditorLauncher();
  const canOpenInVideoEditor = Boolean(videoEditor && item && isVideoProjectVideo(item));
  const reviewLeft = useMemo(() => reviewProgressLabel(items), [items]);
  if (!item) return null;

  return (
    <DialogSuspendedContext.Provider value={parentSuspended || leaving}>
      <GalleryItemDialogContent
        item={item}
        items={items}
        index={index}
        dialogRef={dialogRef}
        inspectorWidth={inspector.width}
        separatorProps={inspector.separatorProps}
        workspaceFocusView={workspaceFocusView}
        reviewLeft={reviewLeft}
        inline={inline}
        isFocusView={isFocusView}
        itemIsModel={itemIsModel}
        audioInfo={audioInfo}
        videoDuration={videoDuration}
        onRecordVideoDuration={recordVideoDuration}
        modelArchitecture={modelArchitecture ?? null}
        resolution={getResolution(item)}
        starred={starred}
        toggleStar={toggleStar}
        selected={selected}
        busy={busy}
        otherWorkBusy={otherWorkBusy}
        leaving={leaving}
        childOverlayOpen={childOverlayOpen}
        suspended={suspended}
        canTransfer={canTransfer}
        focusView={focusView}
        searchQuery={searchQuery}
        searchRegex={searchRegex}
        autoFocusCaption={focusCaptionOf === item.file.path}
        backupCaption={backupCaption}
        backupCreatedAt={backupCreatedAt ?? null}
        showingBackupDiff={showingBackupDiff}
        hasComfyWorkflow={hasComfyWorkflow}
        canOpenInVideoEditor={canOpenInVideoEditor}
        stageRef={stageRef}
        captionEditor={captionEditor}
        captionCompletions={captionCompletions}
        saveLeave={saveLeave}
        boxes={boxes}
        media={media}
        nav={nav}
        fileActions={fileActions}
        transfer={transfer}
        onRecordResolution={recordResolution}
        onFocusViewChange={onFocusViewChange}
        onShowInFolder={onShowInFolder}
        onToggleEditMode={toggleEditMode}
        onToggleFrameMode={toggleFrameMode}
        onExitEditMode={exitEditMode}
        onPrevious={onPrevious}
        onNext={onNext}
        onClose={closeDialog}
        leave={leave}
        flushAndLeave={flushAndLeave}
        onRenameClick={onRenamed ? fileActions.openRename : undefined}
        onResolveIssue={onResolveIssue ? nav.handleResolveIssue : undefined}
        onReviewQuality={onReviewQuality ? nav.handleReviewQuality : undefined}
        onResolveDuplicate={Boolean(onResolveDuplicate)}
        onReviewCandidate={Boolean(onReviewCandidate)}
        onToggleComparison={() => setComparingBackup((current) => !current)}
        onLeaveComparison={leaveComparison}
        onAutoCaptionItem={onAutoCaptionItem}
        onNextUncaptioned={onGoTo ? nav.handleNextUncaptioned : undefined}
        onShowcaseModel={onShowcaseModel}
        onOpenInVideoEditor={() => void leave(() => videoEditor?.open(item.file.path))}
        onShowComfyWorkflow={() => setComfyWorkflowOpen(true)}
        onGenerateFromWorkflow={onGenerateFromWorkflow}
        onGoTo={onGoTo}
      />

      <GalleryItemOverlays
        item={item}
        currentFolder={currentFolder}
        discard={discard}
        renameDiscard={renameDiscard}
        fileActions={fileActions}
        onConfirmRename={(name) => void confirmRename(name)}
        revertConfirmOpen={media.revertConfirmOpen}
        editApplying={media.editApplying}
        onConfirmRevert={() => {
          media.setRevertConfirmOpen(false);
          media.activeEdit.revert();
        }}
        onCancelRevert={() => media.setRevertConfirmOpen(false)}
        animationToMp4={media.animationToMp4}
        comfyWorkflowOpen={comfyWorkflowOpen}
        onCloseComfyWorkflow={() => setComfyWorkflowOpen(false)}
        onGenerateFromWorkflow={onGenerateFromWorkflow}
        transfer={transfer}
      />
    </DialogSuspendedContext.Provider>
  );
}
