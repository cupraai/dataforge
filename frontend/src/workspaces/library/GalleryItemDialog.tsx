import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from "react";
import {
  collectAdjacentDialogMediaTargets,
  schedulePrefetchDialogMedia,
} from "@/entities/asset/dialogMediaPrefetch";
import {
  singleFileCopySuccessMessage,
  singleFileEmptyPreviewMessage,
} from "@/entities/asset/mediaActionMessages";
import { isCandidateItem } from "@/entities/asset/model/candidateReview";
import { isDuplicateItem } from "@/entities/asset/model/duplicates";
import { isResolvableIssueItem } from "@/entities/asset/model/issues";
import {
  isEditableAudio,
  isEditableImage,
  isEditableVideo,
  isGif,
  isModel,
  isVideo,
  isVideoProjectVideo,
  isWebp,
} from "@/entities/asset/model/itemKind";
import { isStarred } from "@/entities/asset/model/starPatch";
import { galleryItemMediaUrl, mediaCacheKey } from "@/entities/asset/model/thumbnail";
import { useAnimationFrameCount } from "@/entities/asset/model/useAnimationFrameCount";
import { useModelInfo } from "@/entities/asset/model/useModelInfo";
import {
  isUncaptionedItem,
  nextIndexWhere,
  reviewProgressLabel,
} from "@/entities/asset/reviewJump";
import { buildCaptionVocabulary } from "@/entities/caption/captionVocabulary";
import {
  ideogramBoxes,
  updateIdeogramBox,
  type IdeogramBox,
  type IdeogramBoxBounds,
} from "@/entities/caption/ideogramCaption";
import { isJsonCaption } from "@/entities/caption/jsonCaption";
import { useComfyWorkflowFlag } from "@/entities/comfy/useComfyWorkflowFlag";
import type { AdjustedPicture } from "@/entities/edit/adjustedPicture";
import type { FrameCapture } from "@/entities/asset/frameCapture";
import type { GalleryItemOpenIntent } from "@/entities/navigation/viewerStore";
import type { EmbeddedGenerateWorkflow } from "@/entities/operation/types";
import { useEditorOptions } from "@/entities/preferences/editorPreferences";
import { useVideoEditorLauncher } from "@/entities/project/VideoEditorContext";
import { useCaptionBackup } from "@/features/captions/useCaptionBackup";
import { useGalleryItemCaption } from "@/features/captions/useGalleryItemCaption";
import { useIssueResolve } from "@/features/captions/useIssueResolve";
import { audioOriginalWaveformUrl } from "@/features/editing/audio/api/audioEdit";
import { useAudioEdit } from "@/features/editing/audio/useAudioEdit";
import { imageOriginalUrl } from "@/features/editing/image/api/imageEdit";
import { fillPreviewUrl } from "@/features/editing/image/imageFill";
import { useImageEdit } from "@/features/editing/image/useImageEdit";
import { useSaveBeforeLeave } from "@/features/editing/useSaveBeforeLeave";
import { videoOriginalUrl } from "@/features/editing/video/api/videoEdit";
import { useVideoEdit } from "@/features/editing/video/useVideoEdit";
import { useMediaTransfer } from "@/features/files/useMediaTransfer";
import { useQualityKeep } from "@/features/review/useQualityKeep";
import { InspectorFilmstrip } from "@/features/viewer/InspectorFilmstrip";
import { useAnimationFrameCapture } from "@/features/viewer/useAnimationFrameCapture";
import { useAnimationToMp4 } from "@/features/viewer/useAnimationToMp4";
import { useInspectorWidth } from "@/features/viewer/useInspectorWidth";
import { useMediaResolution } from "@/features/viewer/useMediaResolution";
import { useStagePaging } from "@/features/viewer/useStagePaging";
import { useVideoFrameCapture } from "@/features/viewer/useVideoFrameCapture";
import { useChanged } from "@/shared/hooks/useChanged";
import { useDialogNavigationDraft } from "@/shared/hooks/useDialogNavigationDraft";
import { useDiscardChanges } from "@/shared/hooks/useDiscardChanges";
import { useEscapeKey } from "@/shared/hooks/useEscapeKey";
import { useGlobalShortcut } from "@/shared/hooks/useGlobalShortcut";
import { useMediaPlaybackProblem } from "@/shared/hooks/useMediaPlaybackProblem";
import { useMediaQuery } from "@/shared/hooks/useMediaQuery";
import type { WorkspaceAction, WorkspaceTransition } from "@/shared/hooks/useWorkspaceTransitions";
import { classNames } from "@/shared/lib/classNames";
import { SHORTCUTS } from "@/shared/lib/shortcuts";
import { useNotify } from "@/shared/notifications/notifications";
import type { CaptionSaveResponse, GalleryItem } from "@/shared/types";
import { DialogShell } from "@/shared/ui/DialogShell";
import { DialogSuspendedContext } from "@/shared/ui/dialogSuspendedContext";
import { InspectorPanel } from "@/shared/ui/InspectorPanel";
import {
  GalleryItemFrameBar,
  GalleryItemFrameHeader,
  GalleryItemOverlays,
} from "@/workspaces/library/GalleryItemActions";
import {
  GalleryItemInspectorBody,
  GalleryItemInspectorHeader,
} from "@/workspaces/library/GalleryItemInspector";
import { GalleryItemEditorPanels, GalleryItemStage } from "@/workspaces/library/GalleryItemStage";
import { useGalleryItemFileActions } from "@/workspaces/library/useGalleryItemFileActions";
import { useGalleryItemKeys } from "@/workspaces/library/useGalleryItemKeys";

const NO_BOXES: readonly IdeogramBox[] = [];
const noop = () => {};
/** The edited sound's waveform resolution in pixels. */
const AUDIO_STAGE_WAVEFORM_WIDTH = 1200;
const AUDIO_STAGE_WAVEFORM_HEIGHT = 240;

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
  const notify = useNotify();
  const item = items[index];
  const itemPath = item?.file.path ?? "";
  const { recordResolution, getResolution } = useMediaResolution();
  const hasComfyWorkflow = useComfyWorkflowFlag(
    item?.file.path,
    item ? mediaCacheKey(item.file.modified_at, item.file.size) : undefined,
  );

  const captionEditor = useGalleryItemCaption({ item, onCaptionSaved });
  const { showIdeogramBoxes } = useEditorOptions();
  const boxesShown =
    Boolean(item) &&
    showIdeogramBoxes &&
    isJsonCaption(captionEditor.caption, item.caption.extension);
  // `null` while the JSON does not parse, as when a key is half typed.
  const parsedBoxes = useMemo(
    () => (boxesShown ? ideogramBoxes(captionEditor.caption) : null),
    [boxesShown, captionEditor.caption],
  );
  // The last boxes that parsed stay up mid-edit instead of blinking out with every keystroke.
  const [heldBoxes, setHeldBoxes] = useState({ path: itemPath, boxes: NO_BOXES });
  if (parsedBoxes !== null && (heldBoxes.path !== itemPath || heldBoxes.boxes !== parsedBoxes)) {
    setHeldBoxes({ path: itemPath, boxes: parsedBoxes });
  }
  const captionBoxes = !boxesShown
    ? NO_BOXES
    : (parsedBoxes ?? (heldBoxes.path === itemPath ? heldBoxes.boxes : NO_BOXES));
  // The element the caption's cursor is in, kept with the file it was reported for.
  const [activeElement, setActiveElement] = useState<{
    path: string;
    index: number | null;
  } | null>(null);
  const activeBox = activeElement?.path === itemPath ? activeElement.index : null;
  const [hotBox, setHotBox] = useState<number | null>(null);
  const handleActiveElementChange = useCallback(
    (nextIndex: number | null) => setActiveElement({ path: itemPath, index: nextIndex }),
    [itemPath],
  );
  const { handleCaptionChange } = captionEditor;
  const handleBoxChange = useCallback(
    (boxIndex: number, nextBounds: IdeogramBoxBounds) => {
      const updated = updateIdeogramBox(captionEditor.caption, boxIndex, nextBounds);
      if (updated !== null) handleCaptionChange(updated);
    },
    [captionEditor.caption, handleCaptionChange],
  );
  const {
    caption,
    flushPendingSave,
    discardCaptionChanges,
    hasUnsavedChanges: captionDirty,
  } = captionEditor;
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
  const modelInfo = useModelInfo(item && itemIsModel ? item.file : null);
  const modelArchitecture = modelInfo.status === "ready" ? modelInfo.info.architecture : null;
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
  const [frameMode, setFrameMode] = useState(openIntent?.mode === "frame");
  const [editMode, setEditMode] = useState(openIntent?.mode === "edit");
  const [comparingOriginal, setComparingOriginal] = useState(false);
  const [revertConfirmOpen, setRevertConfirmOpen] = useState(false);
  const [comfyWorkflowOpen, setComfyWorkflowOpen] = useState(false);

  const narrow = useMediaQuery("(max-width: 979px)");
  const dialogRef = useRef<HTMLDivElement>(null);
  const inspector = useInspectorWidth(dialogRef);

  const transferPaths = useMemo(() => (item ? [item.file.path] : []), [item]);
  const transfer = useMediaTransfer({
    paths: transferPaths,
    onMoved: onMoved ?? noop,
    onCopied: onCopied ?? noop,
    emptyPreviewMessage: singleFileEmptyPreviewMessage,
    copySuccessMessage: singleFileCopySuccessMessage,
  });

  const itemIsGif = item ? isGif(item) : false;
  const itemIsWebp = item ? isWebp(item) : false;
  const itemIsVideo = item ? isVideo(item) : false;
  const itemHasFrames = itemIsGif || itemIsWebp;
  const animationFrameCount = useAnimationFrameCount(item?.file, itemHasFrames);
  const webpUncounted = itemIsWebp && animationFrameCount === undefined;
  const itemIsAnimated = itemIsGif || (itemIsWebp && (animationFrameCount ?? 0) > 1);
  const canEditImageItem = item ? isEditableImage(item) && !itemIsAnimated : false;
  const videoSrc =
    item && itemIsVideo
      ? editMode
        ? videoOriginalUrl(item.file.path)
        : galleryItemMediaUrl(item.file)
      : undefined;
  const playback = useMediaPlaybackProblem(videoSrc);

  const { videoRef, ...videoCapture } = useVideoFrameCapture({
    item,
    folderPath: currentFolder,
    onSaved: onCopied,
    frameMode,
    setFrameMode,
  });
  const animationCapture = useAnimationFrameCapture({
    item,
    frameCount: animationFrameCount,
    folderPath: currentFolder,
    onSaved: onCopied,
    frameMode,
    setFrameMode,
  });
  const frameCapture: FrameCapture = itemHasFrames ? animationCapture : videoCapture;

  const standbyVideoRef = useRef<HTMLVideoElement | null>(null);
  const videoEdit = useVideoEdit({
    item,
    videoRef,
    standbyVideoRef,
    onEdited: onCopied,
    editMode,
    setEditMode,
  });
  const [videoPicture, setVideoPicture] = useState<AdjustedPicture | null>(null);
  const imageEdit = useImageEdit({ item, onEdited: onCopied, editMode, setEditMode });
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioEdit = useAudioEdit({ item, audioRef, onEdited: onCopied, editMode, setEditMode });
  const animationToMp4 = useAnimationToMp4({ item, onConverted: onCopied });

  const { transferring } = transfer;
  const editApplying = videoEdit.applying || imageEdit.applying || audioEdit.applying;
  const fileActions = useGalleryItemFileActions({
    item,
    busyElsewhere:
      leaving ||
      transferring !== null ||
      animationToMp4.converting ||
      frameCapture.saving ||
      editApplying,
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
    animationToMp4.converting;
  const busy = otherWorkBusy || frameCapture.saving || editApplying || fileActions.converting;
  const parentSuspended = useContext(DialogSuspendedContext);
  const otherOverlayOpen =
    parentSuspended ||
    suspended ||
    fileActions.deleteConfirmOpen ||
    fileActions.renameOpen ||
    revertConfirmOpen ||
    comfyWorkflowOpen ||
    transfer.transferDialogOpen ||
    animationToMp4.conflict !== null;
  const activeEdit =
    item && isEditableVideo(item)
      ? videoEdit
      : item && isEditableAudio(item)
        ? audioEdit
        : imageEdit;
  const unsavedEdits = editMode && (activeEdit.dirty || activeEdit.pending);
  const applyEditFromKeys = () => {
    if (activeEdit.ready && !activeEdit.applying && activeEdit.dirty && !activeEdit.pending) {
      activeEdit.apply();
    }
  };

  useDialogNavigationDraft({
    unsavedChanges: captionDirty,
    blocked: busy,
    save: () => flushPendingSave(true),
    onDiscard: discardCaptionChanges,
  });
  const discard = useDiscardChanges({
    unsavedChanges: unsavedEdits,
    busy,
    suspended: otherOverlayOpen,
    onNavigationDiscard: activeEdit.resetDraft,
  });
  const renameDiscard = useDiscardChanges({
    unsavedChanges: unsavedEdits,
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
  const resetEditDraft = activeEdit.resetDraft;
  const leave = useCallback(
    (action: WorkspaceAction) =>
      requestDiscard(async () => {
        if (unsavedEdits) resetEditDraft();
        await flushAndLeave(action);
      }),
    [requestDiscard, flushAndLeave, resetEditDraft, unsavedEdits],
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
  const [focusCaptionOf, setFocusCaptionOf] = useState<string | null>(null);

  if (useChanged(item?.file.path)) {
    if (item?.file.path !== focusCaptionOf) setFocusCaptionOf(null);
    setComfyWorkflowOpen(false);
    setComparingOriginal(false);
  }
  if (useChanged(editMode)) setComparingOriginal(false);
  if (useChanged(openIntent) && openIntent) {
    setFrameMode(openIntent.mode === "frame");
    setEditMode(openIntent.mode === "edit");
  }
  if (
    frameMode &&
    (!item || !currentFolder || (!itemIsVideo && !itemIsAnimated && !webpUncounted))
  ) {
    setFrameMode(false);
  }
  if (
    (editMode || revertConfirmOpen) &&
    (!item || (!isEditableVideo(item) && !canEditImageItem && !isEditableAudio(item)))
  ) {
    setEditMode(false);
    setRevertConfirmOpen(false);
  }

  useEffect(
    () => schedulePrefetchDialogMedia(collectAdjacentDialogMediaTargets(items, index)),
    [index, items],
  );

  const toggleFrameMode = useCallback(() => {
    void requestDiscard(() => {
      setEditMode(false);
      frameCapture.toggleFrameMode();
    });
  }, [requestDiscard, frameCapture]);
  const toggleEditMode = useCallback(() => {
    void requestDiscard(() => {
      setFrameMode(false);
      activeEdit.toggleEditMode();
    });
  }, [requestDiscard, activeEdit]);
  const exitEditMode = useCallback(
    () => void requestDiscard(activeEdit.exitEditMode),
    [activeEdit.exitEditMode, requestDiscard],
  );
  const closeDialog = useCallback(() => {
    if (!busy) void leave(onClose);
  }, [busy, leave, onClose]);
  const { rename } = fileActions;
  const confirmRename = useCallback(
    (name: string) => requestRename(() => rename(name)),
    [rename, requestRename],
  );
  const handleResolveIssue = useCallback(() => {
    if (!item || busy || !onResolveIssue) return;
    void leave(() =>
      onResolveIssue({ ...item, caption: { ...item.caption, description: caption } }),
    );
  }, [busy, caption, leave, item, onResolveIssue]);

  const hasIssue = item ? isResolvableIssueItem(item) : false;
  const issueResolve = useIssueResolve(item, captionEditor.resolveIssue, busy);
  const qualityKeep = useQualityKeep(item, onCopied);
  const handleReviewCandidate = useCallback(() => {
    if (!item || busy || !onReviewCandidate) return;
    void leave(() => onReviewCandidate(item));
  }, [busy, leave, item, onReviewCandidate]);
  const handleResolveDuplicate = useCallback(() => {
    if (!item || busy || !onResolveDuplicate) return;
    void leave(() => onResolveDuplicate(item));
  }, [busy, leave, item, onResolveDuplicate]);
  const handleReviewQuality = useCallback(() => {
    if (!item || busy || !onReviewQuality) return;
    void leave(() => onReviewQuality(item));
  }, [busy, leave, item, onReviewQuality]);
  const handleSaveAndNext = useCallback(() => {
    if (busy) return;
    if (items.length < 2) {
      void flushPendingSave();
      return;
    }
    void leave(onNext);
  }, [busy, flushPendingSave, items.length, leave, onNext]);
  const handleNextUncaptioned = useCallback(() => {
    if (busy) return;
    const target = nextIndexWhere(items, index, isUncaptionedItem, 1);
    if (target < 0 || !onGoTo) {
      notify({ variant: "warning", message: "No other uncaptioned files." });
      return;
    }
    void leave(() => onGoTo(target));
  }, [busy, index, items, leave, notify, onGoTo]);

  const canEditVideoItem = item ? isEditableVideo(item) : false;
  const canEditAudioItem = item ? isEditableAudio(item) : false;
  const videoEditor = useVideoEditorLauncher();
  const canOpenInVideoEditor = Boolean(videoEditor && item && isVideoProjectVideo(item));
  const editing = editMode && (canEditVideoItem || canEditImageItem || canEditAudioItem);
  const draftHistoryKeys = {
    enabled:
      editing &&
      !busy &&
      !childOverlayOpen &&
      !suspended &&
      !(activeEdit === imageEdit && imageEdit.fillActive),
    whenLocked: true,
  };
  useGlobalShortcut(SHORTCUTS.editUndo, () => activeEdit.undoDraft(), draftHistoryKeys);
  useGlobalShortcut(SHORTCUTS.editRedo, () => activeEdit.redoDraft(), draftHistoryKeys);

  const editExpanded = editing || frameCapture.frameMode;
  // A model has no picture to give the whole window to.
  const inline = Boolean(onFocusViewChange) && (!focusView || itemIsModel) && !editExpanded;
  const isFocusView = !inline && !editExpanded;
  const workspaceFocusView = Boolean(onFocusViewChange) && (isFocusView || editing);
  const stageRef = useRef<HTMLDivElement>(null);
  useStagePaging(stageRef, item?.file.path, index, items.length, !editExpanded);

  useEffect(() => {
    if (!editExpanded || !onEditExpandedChange) return;
    onEditExpandedChange(true);
    return () => onEditExpandedChange(false);
  }, [editExpanded, onEditExpandedChange]);

  const { openTransferPicker } = transfer;
  const openMovePicker = useCallback(() => openTransferPicker("move"), [openTransferPicker]);
  const leaveComparison = useCallback(() => setComparingBackup(false), []);
  const canCaptureFrame = (itemIsVideo || itemIsAnimated) && Boolean(currentFolder);

  useGalleryItemKeys({
    items,
    index,
    item,
    blocked: childOverlayOpen || busy,
    inline: inline && !narrow,
    panelRef: dialogRef,
    modeOwnsKeys: editing || frameCapture.frameMode,
    showingBackupDiff,
    onLeaveComparison: leaveComparison,
    leave,
    onClose: closeDialog,
    onPrevious,
    onNext,
    onGoTo,
    flushPendingSave,
    onFocusCaptionOf: setFocusCaptionOf,
    onDelete: fileActions.openDeleteConfirm,
    selecting,
    onMove: canTransfer ? openMovePicker : undefined,
    onToggleSelect,
    onApplyEdit: editing ? applyEditFromKeys : undefined,
    onMarkResolved:
      hasIssue && !captionEditor.captionLocked ? () => void issueResolve.resolve() : undefined,
    onEdit:
      (canEditImageItem || canEditAudioItem || canEditVideoItem) &&
      !(canEditVideoItem && playback.problem !== null)
        ? toggleEditMode
        : undefined,
    onRename: onRenamed ? fileActions.openRename : undefined,
    onToggleStar: toggleStar,
    onCaptureFrame: canCaptureFrame && playback.problem === null ? toggleFrameMode : undefined,
    onToggleFocusView:
      onFocusViewChange && !itemIsModel ? () => onFocusViewChange(!focusView) : undefined,
  });

  const reviewLeft = useMemo(() => reviewProgressLabel(items), [items]);
  useEscapeKey(frameCapture.exitFrameMode, frameCapture.frameMode && !busy && !childOverlayOpen);
  useEscapeKey(exitEditMode, editing && !busy && !childOverlayOpen);
  // One step back at a time: Focus, then the docked inspector, then the gallery alone.
  useEscapeKey(
    () => (onFocusViewChange ? onFocusViewChange(false) : closeDialog()),
    workspaceFocusView && !editing && !busy && !childOverlayOpen && !showingBackupDiff,
  );

  if (!item) return null;

  const audioStageWaveform =
    canEditAudioItem && audioEdit.ready
      ? audioOriginalWaveformUrl(
          item.file.path,
          audioEdit.duration,
          AUDIO_STAGE_WAVEFORM_WIDTH,
          AUDIO_STAGE_WAVEFORM_HEIGHT,
          `${mediaCacheKey(item.file.modified_at, item.file.size) ?? ""}-${audioEdit.hasBackup ? 1 : 0}`,
        )
      : undefined;
  const imageSampleSrc =
    canEditImageItem && editing
      ? imageEdit.fill.previewIds.length > 0
        ? fillPreviewUrl(item.file.path, imageEdit.fill.previewIds)
        : imageOriginalUrl(item.file.path)
      : undefined;
  const resolution = getResolution(item);
  const editKind = canEditVideoItem
    ? "video"
    : canEditAudioItem
      ? "audio"
      : canEditImageItem
        ? "image"
        : null;

  const inspectorHeader = (
    <GalleryItemInspectorHeader
      item={item}
      index={index}
      itemCount={items.length}
      reviewLeft={reviewLeft}
      busy={busy}
      starred={starred}
      toggleStar={toggleStar}
      onShowInFolder={onShowInFolder}
      editKind={editKind}
      editMode={editMode}
      playbackProblem={playback.problem}
      onToggleEditMode={toggleEditMode}
      canTransfer={canTransfer}
      transferring={transferring}
      onOpenTransfer={transfer.openTransferPicker}
      onOpenDelete={fileActions.openDeleteConfirm}
      itemIsModel={itemIsModel}
      focusView={focusView}
      onFocusViewChange={onFocusViewChange}
      editing={editing}
      frameMode={frameCapture.frameMode}
      onPrevious={onPrevious}
      onNext={onNext}
      onClose={closeDialog}
      leave={leave}
      flushAndLeave={flushAndLeave}
    />
  );

  const mediaStage = (
    <GalleryItemStage
      stageRef={stageRef}
      item={item}
      editing={editing}
      editMode={editMode}
      isFocusView={isFocusView}
      busy={busy}
      leaving={leaving}
      childOverlayOpen={childOverlayOpen}
      suspended={suspended}
      comparingOriginal={comparingOriginal}
      resolution={resolution}
      videoRef={videoRef}
      standbyVideoRef={standbyVideoRef}
      videoSrc={videoSrc}
      playback={playback}
      canEditVideoItem={canEditVideoItem}
      canEditImageItem={canEditImageItem}
      frameMode={frameCapture.frameMode}
      convertingToPlayable={fileActions.converting}
      onConvertToPlayable={() => void fileActions.convertToPlayable()}
      onRecordResolution={recordResolution}
      onVideoCaptureMetadata={videoCapture.handleLoadedMetadata}
      videoEdit={videoEdit}
      videoPicture={videoPicture}
      onVideoPictureChange={setVideoPicture}
      imageEdit={imageEdit}
      animationPreviewUrl={animationCapture.previewUrl}
      captionBoxes={captionBoxes}
      activeBox={activeBox}
      hotBox={hotBox}
      onHotBoxChange={setHotBox}
      onActiveElementChange={handleActiveElementChange}
      captionLocked={captionEditor.captionLocked}
      onBoxChange={handleBoxChange}
    />
  );

  const inspectorBody = (
    <GalleryItemInspectorBody
      item={item}
      itemCount={items.length}
      inline={inline}
      itemIsModel={itemIsModel}
      itemIsAnimated={itemIsAnimated}
      modelArchitecture={modelArchitecture ?? null}
      resolution={resolution}
      selected={selected}
      busy={busy}
      leaving={leaving}
      editing={editing}
      videoRef={videoRef}
      videoSrc={videoSrc}
      playback={playback}
      canEditVideoItem={canEditVideoItem}
      convertingToPlayable={fileActions.converting}
      onConvertToPlayable={() => void fileActions.convertToPlayable()}
      onRecordResolution={recordResolution}
      onFocusViewChange={onFocusViewChange}
      captionBoxes={captionBoxes}
      activeBox={activeBox}
      hotBox={hotBox}
      onHotBoxChange={setHotBox}
      onActiveElementChange={handleActiveElementChange}
      onRenameClick={onRenamed ? fileActions.openRename : undefined}
      hasIssue={hasIssue}
      issueResolve={issueResolve}
      onResolveIssue={onResolveIssue ? handleResolveIssue : undefined}
      qualityKeep={qualityKeep}
      onReviewQuality={onReviewQuality ? handleReviewQuality : undefined}
      canResolveDuplicate={isDuplicateItem(item) && Boolean(onResolveDuplicate)}
      onResolveDuplicate={handleResolveDuplicate}
      canReviewCandidate={isCandidateItem(item) && Boolean(onReviewCandidate)}
      onReviewCandidate={handleReviewCandidate}
      captionEditor={captionEditor}
      captionCompletions={captionCompletions}
      searchQuery={searchQuery}
      searchRegex={searchRegex}
      autoFocusCaption={focusCaptionOf === item.file.path}
      backupCaption={backupCaption}
      backupCreatedAt={backupCreatedAt ?? null}
      showingBackupDiff={showingBackupDiff}
      onToggleComparison={() => setComparingBackup((current) => !current)}
      onLeaveComparison={leaveComparison}
      onAutoCaptionItem={onAutoCaptionItem}
      onSaveAndNext={handleSaveAndNext}
      onNextUncaptioned={onGoTo ? handleNextUncaptioned : undefined}
      leaveFailure={
        saveLeave.failed
          ? {
              conflict: captionEditor.conflict,
              leaving,
              saving: captionEditor.saving,
              onRetry: () => void saveLeave.retryAndContinue(leave),
              onDiscard: saveLeave.discardAndContinue,
              onKeep: saveLeave.keepEditing,
            }
          : null
      }
      onShowcaseModel={onShowcaseModel}
      viewerError={fileActions.viewerError}
      openingInViewer={fileActions.openingInViewer}
      onOpenInViewer={() => void fileActions.openInViewer()}
      canOpenInVideoEditor={canOpenInVideoEditor}
      onOpenInVideoEditor={() => void leave(() => videoEditor?.open(item.file.path))}
      canCaptureFrame={canCaptureFrame}
      frameMode={frameCapture.frameMode}
      onToggleFrameMode={toggleFrameMode}
      convertingAnimation={animationToMp4.converting}
      onConvertAnimation={animationToMp4.convert}
      hasComfyWorkflow={hasComfyWorkflow}
      onShowComfyWorkflow={() => setComfyWorkflowOpen(true)}
      onGenerateFromWorkflow={onGenerateFromWorkflow}
    />
  );

  const editorContent = (
    <GalleryItemEditorPanels
      item={item}
      editing={editing}
      canEditVideoItem={canEditVideoItem}
      canEditAudioItem={canEditAudioItem}
      canEditImageItem={canEditImageItem}
      otherWorkBusy={otherWorkBusy}
      stage={mediaStage}
      videoEdit={videoEdit}
      audioEdit={audioEdit}
      imageEdit={imageEdit}
      audioRef={audioRef}
      audioStageWaveform={audioStageWaveform}
      imageSampleSrc={imageSampleSrc}
      comparingOriginal={comparingOriginal}
      onCompareChange={setComparingOriginal}
      onClose={exitEditMode}
      onSaveFrame={canCaptureFrame ? videoCapture.saveFrame : undefined}
      savingFrame={videoCapture.saving}
      onRevertRequested={() => setRevertConfirmOpen(true)}
    />
  );

  const focusContent = (
    <div className="gallery-item-dialog__focus">
      <div className="gallery-item-dialog__focus-main">
        {mediaStage}
        <InspectorFilmstrip
          items={items}
          index={index}
          disabled={busy}
          onSelectIndex={(target) => onGoTo && void leave(() => onGoTo(target))}
        />
      </div>
      <div className="gallery-item-dialog__focus-inspector">
        {inspectorHeader}
        {inspectorBody}
      </div>
    </div>
  );

  const Surface = inline ? InspectorPanel : DialogShell;
  return (
    <DialogSuspendedContext.Provider value={parentSuspended || leaving}>
      {workspaceFocusView ? (
        <div
          ref={dialogRef}
          className={classNames(
            "gallery-item-dialog gallery-item-dialog--focus",
            editing && "gallery-item-dialog--editor",
          )}
          role="dialog"
          aria-label={`Viewing ${item.file.name}`}
          aria-hidden={childOverlayOpen || undefined}
          inert={childOverlayOpen}
          tabIndex={-1}
        >
          {editing ? editorContent : focusContent}
        </div>
      ) : (
        <Surface
          block="gallery-item-dialog"
          panelClassName={
            editing
              ? "gallery-item-dialog__panel--editor"
              : isFocusView
                ? "gallery-item-dialog__panel--focus"
                : undefined
          }
          label={`Viewing ${item.file.name}`}
          onClose={closeDialog}
          busy={busy}
          suspended={childOverlayOpen}
          escape={frameCapture.frameMode || editMode || showingBackupDiff ? "none" : "close"}
          panelRef={dialogRef}
          scrollLock="gallery-item-dialog-open"
          style={{ "--inspector-width": `${inspector.width}px` } as CSSProperties}
        >
          {inline && <div className="workspace-inspector-resize" {...inspector.separatorProps} />}

          {inline ? (
            <>
              {inspectorHeader}
              {inspectorBody}
            </>
          ) : editing ? (
            editorContent
          ) : isFocusView ? (
            focusContent
          ) : (
            <>
              <GalleryItemFrameHeader
                item={item}
                index={index}
                itemCount={items.length}
                busy={busy}
                onRenameClick={onRenamed ? fileActions.openRename : undefined}
                itemIsAnimated={itemIsAnimated}
                convertingAnimation={animationToMp4.converting}
                onConvertAnimation={animationToMp4.convert}
                editKind={editKind}
                onToggleEditMode={toggleEditMode}
                canCaptureFrame={canCaptureFrame}
                frameMode={frameCapture.frameMode}
                onToggleFrameMode={toggleFrameMode}
                onOpenDelete={fileActions.openDeleteConfirm}
                onPrevious={onPrevious}
                onNext={onNext}
                onClose={closeDialog}
                leave={leave}
              />
              {mediaStage}
              <GalleryItemFrameBar
                frameMode={frameCapture.frameMode}
                itemHasFrames={itemHasFrames}
                otherWorkBusy={otherWorkBusy}
                animationCapture={animationCapture}
                videoCapture={videoCapture}
              />
            </>
          )}
        </Surface>
      )}

      <GalleryItemOverlays
        item={item}
        currentFolder={currentFolder}
        discard={discard}
        renameDiscard={renameDiscard}
        fileActions={fileActions}
        onConfirmRename={(name) => void confirmRename(name)}
        revertConfirmOpen={revertConfirmOpen}
        editApplying={editApplying}
        onConfirmRevert={() => {
          setRevertConfirmOpen(false);
          activeEdit.revert();
        }}
        onCancelRevert={() => setRevertConfirmOpen(false)}
        animationToMp4={animationToMp4}
        comfyWorkflowOpen={comfyWorkflowOpen}
        onCloseComfyWorkflow={() => setComfyWorkflowOpen(false)}
        onGenerateFromWorkflow={onGenerateFromWorkflow}
        transfer={transfer}
      />
    </DialogSuspendedContext.Provider>
  );
}
