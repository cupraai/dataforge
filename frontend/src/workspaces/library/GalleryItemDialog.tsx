import { SHORTCUTS } from "@/shared/lib/shortcuts";
import { useGlobalShortcut } from "@/shared/hooks/useGlobalShortcut";
import { Button } from "@/shared/ui/Button";
import { DisclosureButton } from "@/shared/ui/Disclosure";
import { Icon } from "@/shared/ui/Icon";
import { IconButton } from "@/shared/ui/IconButton";
import { DiscardChangesDialog } from "@/shared/ui/DiscardChangesDialog";
import {
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from "react";
import type { WorkspaceAction, WorkspaceTransition } from "@/shared/hooks/useWorkspaceTransitions";
import type { EmbeddedGenerateWorkflow } from "@/entities/operation/types";
import { useMediaQuery } from "@/shared/hooks/useMediaQuery";
import { InspectorPanel } from "@/shared/ui/InspectorPanel";
import { DialogShell } from "@/shared/ui/DialogShell";
import { useDiscardChanges } from "@/shared/hooks/useDiscardChanges";
import { useDialogNavigationDraft } from "@/shared/hooks/useDialogNavigationDraft";
import { DialogSuspendedContext } from "@/shared/ui/dialogSuspendedContext";
import {
  galleryItemMediaUrl,
  galleryItemWaveformUrl,
  mediaCacheKey,
} from "@/entities/asset/model/thumbnail";
import { useComfyWorkflowFlag } from "@/entities/comfy/useComfyWorkflowFlag";
import { useCaptionBackup } from "@/features/captions/useCaptionBackup";
import { useGalleryItemCaption } from "@/features/captions/useGalleryItemCaption";
import { useGalleryItemFileActions } from "@/workspaces/library/useGalleryItemFileActions";
import { useGalleryItemKeys } from "@/workspaces/library/useGalleryItemKeys";
import { useInspectorWidth } from "@/features/viewer/useInspectorWidth";
import { useSaveBeforeLeave } from "@/features/editing/useSaveBeforeLeave";
import { useAnimationFrameCapture } from "@/features/viewer/useAnimationFrameCapture";
import { useAnimationFrameCount } from "@/entities/asset/model/useAnimationFrameCount";
import { useAnimationToMp4 } from "@/features/viewer/useAnimationToMp4";
import { useMediaResolution } from "@/features/viewer/useMediaResolution";
import { useMediaTransfer } from "@/features/files/useMediaTransfer";
import { useImageEdit } from "@/features/editing/image/useImageEdit";
import { useVideoEdit } from "@/features/editing/video/useVideoEdit";
import { useAudioEdit } from "@/features/editing/audio/useAudioEdit";
import { audioOriginalWaveformUrl } from "@/features/editing/audio/api/audioEdit";
import { useVideoFrameCapture } from "@/features/viewer/useVideoFrameCapture";
import { useEscapeKey } from "@/shared/hooks/useEscapeKey";
import {
  iconArrowUpRight,
  iconCamera,
  iconChevronLeft,
  iconChevronRight,
  iconClapperboard,
  iconFiles,
  iconMaximize2,
  iconFolderInput,
  iconFolderOpen,
  iconMinimize2,
  iconModel,
  iconTextCursorInput,
  iconSliders,
  iconStar,
  iconTrash2,
  iconVideo,
  iconX,
} from "@/shared/icons";
import { folderLeafName, parentFolderPath } from "@/shared/lib/folderPath";
import { formatAspectRatio } from "@/entities/asset/model/aspectRatio";
import { isResolvableIssueItem } from "@/entities/asset/model/issues";
import { isStarred } from "@/entities/asset/model/starPatch";
import {
  isUncaptionedItem,
  nextIndexWhere,
  reviewProgressLabel,
} from "@/entities/asset/reviewJump";
import { isCandidateItem } from "@/entities/asset/model/candidateReview";
import { isDuplicateItem } from "@/entities/asset/model/duplicates";
import {
  isAudio,
  isEditableAudio,
  isEditableImage,
  isEditableVideo,
  isGif,
  isModel,
  isMotion,
  isVideo,
  isVideoProjectVideo,
  isWebp,
} from "@/entities/asset/model/itemKind";
import type { AdjustedPicture } from "@/entities/edit/adjustedPicture";
import type { FrameCapture } from "@/entities/asset/frameCapture";
import { formatFrameOrdinal } from "@/features/viewer/animationFrameCapture";
import { formatFrameTime } from "@/entities/asset/videoFrameCapture";
import {
  singleFileCopySuccessMessage,
  singleFileEmptyPreviewMessage,
} from "@/entities/asset/mediaActionMessages";
import type { GalleryItemOpenIntent } from "@/entities/navigation/viewerStore";
import {
  collectAdjacentDialogMediaTargets,
  schedulePrefetchDialogMedia,
} from "@/entities/asset/dialogMediaPrefetch";
import type { CaptionSaveResponse, GalleryItem } from "@/shared/types";
import { ANIMATION_MP4_FRAME_RATE } from "@/shared/constants";
import { classNames } from "@/shared/lib/classNames";
import {
  formatCount,
  formatDimensions,
  formatDurationPrecise,
  formatFileSize,
  formatMegapixelsPrecise,
  formatModifiedAt,
} from "@/shared/lib/format";
import { buildCaptionVocabulary } from "@/entities/caption/captionVocabulary";
import { ConfirmDialog } from "@/shared/ui/ConfirmDialog";
import { FileImportOverwriteDialog } from "@/features/files/FileImportOverwriteDialog";
import { useIssueResolve } from "@/features/captions/useIssueResolve";
import { useQualityKeep } from "@/features/review/useQualityKeep";
import { CaptionFindings } from "@/features/captions/CaptionFindings";
import { FindingsCard } from "@/shared/ui/FindingsCard";
import { GalleryItemCaption } from "@/features/captions/GalleryItemCaption";
import { FileRenameDialog } from "@/features/files/FileRenameDialog";
import { InspectorComfySummary } from "@/features/viewer/InspectorComfySummary";
import { InspectorFilmstrip } from "@/features/viewer/InspectorFilmstrip";
import { useModelInfo } from "@/entities/asset/model/useModelInfo";
import { modelKindLabel } from "@/entities/asset/model/modelKind";
import { ModelFactRows, ModelMetadata, ModelSummary } from "@/features/viewer/ModelInfoPanel";
import { QualityFindings } from "@/features/viewer/QualityFindings";
import { Tooltip } from "@/shared/ui/Tooltip";
import { ComfyWorkflowDialog } from "@/features/comfy-workflow/ComfyWorkflowDialog";
import { DeleteFilesDialog } from "@/features/files/DeleteFilesDialog";
import { TransferMediaDialog } from "@/features/files/TransferMediaDialog";
import { FrameCaptureBar } from "@/features/viewer/FrameCaptureBar";
import { CropOverlay } from "@/entities/edit/ui/CropOverlay";
import { AdjustCanvas } from "@/features/editing/AdjustCanvas";
import { MaskOverlay } from "@/features/editing/MaskOverlay";
import { ImageEditPanel } from "@/features/editing/image/ImageEditPanel";
import { ImageEditStage } from "@/features/editing/image/ImageEditStage";
import { VideoEditPanel } from "@/features/editing/video/VideoEditPanel";
import { AudioEditPanel } from "@/features/editing/audio/AudioEditPanel";
import { ZoomableImage } from "@/shared/zoom/ZoomableImage";
import { IdeogramBoxOverlay } from "@/features/captions/IdeogramBoxOverlay";
import { useEditorOptions } from "@/entities/preferences/editorPreferences";
import {
  ideogramBoxes,
  updateIdeogramBox,
  type IdeogramBox,
  type IdeogramBoxBounds,
} from "@/entities/caption/ideogramCaption";
import { isJsonCaption } from "@/entities/caption/jsonCaption";
import { useStagePaging } from "@/features/viewer/useStagePaging";
import { AudioWaveform } from "@/entities/asset/ui/AudioWaveform";
import { imageOriginalUrl } from "@/features/editing/image/api/imageEdit";
import { fillPreviewUrl } from "@/features/editing/image/imageFill";
import { videoOriginalUrl } from "@/features/editing/video/api/videoEdit";
import { useMediaPlaybackProblem } from "@/shared/hooks/useMediaPlaybackProblem";
import { canTranscodeAway } from "@/shared/lib/mediaProblems";
import { MediaProblemNotice } from "@/shared/ui/MediaProblemNotice";
import { evenTrunc } from "@/features/editing/video/videoEdit";
import { applyRememberedSound, rememberSound } from "@/features/editing/video/videoSound";
import { useVideoEditorLauncher } from "@/entities/project/VideoEditorContext";
import { useChanged } from "@/shared/hooks/useChanged";
import { useNotify } from "@/shared/notifications/notifications";

const NO_BOXES: readonly IdeogramBox[] = [];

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

/** The edited sound's waveform resolution in pixels. */
const AUDIO_STAGE_WAVEFORM_WIDTH = 1200;
const AUDIO_STAGE_WAVEFORM_HEIGHT = 240;

function relatedFilesFor(item: GalleryItem, hasBackupCaption: boolean): Array<[string, string]> {
  const dot = item.file.name.lastIndexOf(".");
  const stem = dot > 0 ? item.file.name.slice(0, dot) : item.file.name;
  const ext = item.caption.extension || ".txt";
  const rows: Array<[string, string]> = [];
  if (item.caption.has_caption_file) rows.push([`${stem}${ext}`, "Caption"]);
  if (hasBackupCaption) rows.push([`.backup/${stem}${ext}`, "Caption backup"]);
  if (item.review.has_issue_file) rows.push([`${item.file.name}.issue.json`, "Caption findings"]);
  if (item.review.quality_findings.length > 0)
    rows.push([`${item.file.name}.quality.json`, "Quality findings"]);
  if (item.review.has_duplicate_file)
    rows.push([`${item.file.name}.duplicate.json`, "Duplicate group"]);
  if (item.edit.has_backup) {
    rows.push([`${item.file.name}.bak`, "Kept original"]);
    rows.push([`${item.file.name}.edit.json`, "Edit settings"]);
  }
  return rows;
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
  const [detailsOpen, setDetailsOpen] = useState(true);
  const [relatedOpen, setRelatedOpen] = useState(false);
  const detailsBodyId = useId();
  const relatedBodyId = useId();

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
  const itemIsAudio = item ? isAudio(item) : false;
  const itemHasFrames = itemIsGif || itemIsWebp;
  const animationFrameCount = useAnimationFrameCount(item.file, itemHasFrames);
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

  const imageEdit = useImageEdit({
    item,
    onEdited: onCopied,
    editMode,
    setEditMode,
  });

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioEdit = useAudioEdit({
    item,
    audioRef,
    onEdited: onCopied,
    editMode,
    setEditMode,
  });

  const animationToMp4 = useAnimationToMp4({ item, onConverted: onCopied });

  const { transferPicker, overwritePrompt, transferring } = transfer;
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
  const { request: requestDiscard } = discard;
  const renameDiscard = useDiscardChanges({
    unsavedChanges: unsavedEdits,
    busy,
    suspended: otherOverlayOpen && !fileActions.renameOpen,
    description: "Your unapplied media edits will be lost when this file is renamed.",
  });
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

  if (useChanged(editMode)) {
    setComparingOriginal(false);
  }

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

  useEffect(() => {
    return schedulePrefetchDialogMedia(collectAdjacentDialogMediaTargets(items, index));
  }, [index, items]);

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

  const exitEditMode = useCallback(() => {
    void requestDiscard(activeEdit.exitEditMode);
  }, [activeEdit.exitEditMode, requestDiscard]);

  const closeDialog = useCallback(() => {
    if (busy) return;
    void leave(onClose);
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

  const handleReviewCandidate = useCallback(() => {
    if (!item || busy || !onReviewCandidate) return;
    void leave(() => onReviewCandidate(item));
  }, [busy, leave, item, onReviewCandidate]);

  const handleResolveDuplicate = useCallback(() => {
    if (!item || busy || !onResolveDuplicate) return;
    void leave(() => onResolveDuplicate(item));
  }, [busy, leave, item, onResolveDuplicate]);

  const qualityKeep = useQualityKeep(item, onCopied);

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
  const videoEditor = useVideoEditorLauncher();
  const canOpenInVideoEditor = Boolean(videoEditor && item && isVideoProjectVideo(item));
  const canEditAudioItem = item ? isEditableAudio(item) : false;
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

  const originalWaveform = (width: number, height: number) =>
    canEditAudioItem && audioEdit.ready
      ? audioOriginalWaveformUrl(
          item.file.path,
          audioEdit.duration,
          width,
          height,
          `${mediaCacheKey(item.file.modified_at, item.file.size) ?? ""}-${audioEdit.hasBackup ? 1 : 0}`,
        )
      : undefined;
  const audioStageWaveform = originalWaveform(
    AUDIO_STAGE_WAVEFORM_WIDTH,
    AUDIO_STAGE_WAVEFORM_HEIGHT,
  );
  const imageSampleSrc =
    item && canEditImageItem && editing
      ? imageEdit.fill.previewIds.length > 0
        ? fillPreviewUrl(item.file.path, imageEdit.fill.previewIds)
        : imageOriginalUrl(item.file.path)
      : undefined;

  const resolution = getResolution(item);
  const canReviewCandidate = isCandidateItem(item) && Boolean(onReviewCandidate);
  const canResolveDuplicate = isDuplicateItem(item) && Boolean(onResolveDuplicate);
  const editKind = canEditVideoItem
    ? "video"
    : canEditAudioItem
      ? "audio"
      : canEditImageItem
        ? "image"
        : null;

  const durationText = formatDurationPrecise(item.file.duration);
  const sizeText = item.file.size ? formatFileSize(item.file.size) : null;
  const modifiedText = item.file.modified_at ? formatModifiedAt(item.file.modified_at) : null;
  const subtitleParts = [
    itemIsModel ? modelKindLabel(item.model.kind) : null,
    modelArchitecture,
    resolution ? formatDimensions(resolution.width, resolution.height) : null,
    durationText || null,
    sizeText,
  ].filter(Boolean);

  const relatedFiles = relatedFilesFor(item, backupCaption !== null);
  const showImagePreviewAction = !isMotion(item) && !itemIsAudio && !itemIsModel;
  const hasSecondaryActions =
    showImagePreviewAction || itemIsAnimated || canCaptureFrame || canOpenInVideoEditor;

  const inspectorHeader = (
    <header className="inspector__head">
      <IconButton
        icon={iconChevronLeft}
        label="Previous item"
        tooltip="Previous file"
        shortcut={SHORTCUTS.previousItem}
        variant="ghost"
        onClick={() => void leave(onPrevious)}
        disabled={busy || items.length < 2}
      />
      <IconButton
        icon={iconChevronRight}
        label="Next item"
        tooltip="Next file"
        shortcut={SHORTCUTS.nextItem}
        variant="ghost"
        onClick={() => void leave(onNext)}
        disabled={busy || items.length < 2}
      />
      <Tooltip content={reviewLeft ? `Left in view: ${reviewLeft}` : ""} disabled={!reviewLeft}>
        <span className="inspector__counter gallery-item-dialog__counter">
          {index + 1} / {formatCount(items.length)}
        </span>
      </Tooltip>
      <span className="inspector__grow" aria-hidden="true" />
      {toggleStar && (
        <IconButton
          icon={iconStar}
          label={`${starred ? "Unstar" : "Star"} ${item.file.name}`}
          tooltip={starred ? "Unstar" : "Star"}
          shortcut={SHORTCUTS.starItem}
          variant="ghost"
          className="gallery-item-dialog__star"
          pressed={starred}
          onClick={toggleStar}
        />
      )}
      {onShowInFolder && (
        <IconButton
          icon={iconFolderOpen}
          label={`Show ${item.file.name} in its folder`}
          tooltip={`Show in ${folderLeafName(parentFolderPath(item.file.path))}`}
          variant="ghost"
          onClick={() => void leave(() => onShowInFolder(item))}
          disabled={busy}
        />
      )}
      {editKind && (
        <IconButton
          icon={iconSliders}
          label={
            editMode ? `Exit ${editKind} editing for ${item.file.name}` : `Edit ${item.file.name}`
          }
          tooltip={editMode ? `Exit ${editKind} editing` : `Edit ${editKind}`}
          variant="ghost"
          pressed={editMode}
          shortcut={editMode ? undefined : SHORTCUTS.editItem}
          onClick={toggleEditMode}
          disabled={busy || (editKind === "video" && playback.problem !== null && !editMode)}
        />
      )}
      {canTransfer && (
        <>
          <IconButton
            icon={iconFolderInput}
            label={`Move ${item.file.name} to another folder`}
            tooltip="Move file"
            shortcut={SHORTCUTS.moveItem}
            variant="ghost"
            busy={transferring === "move"}
            onClick={() => void leave(() => transfer.openTransferPicker("move"))}
            disabled={busy}
          />
          <IconButton
            icon={iconFiles}
            label={`Copy ${item.file.name} to another folder`}
            tooltip="Copy file"
            variant="ghost"
            busy={transferring === "copy"}
            onClick={() => void flushAndLeave(() => transfer.openTransferPicker("copy"))}
            disabled={busy}
          />
        </>
      )}
      <IconButton
        icon={iconTrash2}
        label={`Delete ${item.file.name}`}
        tooltip="Delete file"
        shortcut={SHORTCUTS.deleteItem}
        variant="ghost"
        tone="danger"
        onClick={fileActions.openDeleteConfirm}
        disabled={busy}
      />
      <span className="inspector__vr" aria-hidden="true" />
      {onFocusViewChange && !itemIsModel && (
        <IconButton
          icon={focusView ? iconMinimize2 : iconMaximize2}
          label={focusView ? "Minimize to caption inspector" : "Expand media view"}
          tooltip={focusView ? "Back to the gallery" : "Expand"}
          shortcut={SHORTCUTS.toggleFocusView}
          variant="ghost"
          disabled={busy || editing || frameCapture.frameMode}
          onClick={() => onFocusViewChange(!focusView)}
        />
      )}
      <IconButton
        icon={iconX}
        label="Close"
        tooltip="Close"
        shortcut={SHORTCUTS.close}
        variant="ghost"
        onClick={closeDialog}
        disabled={busy}
      />
    </header>
  );

  const mediaStage = (
    <div
      ref={stageRef}
      className={classNames(
        "gallery-item-dialog__stage",
        editing && "gallery-item-dialog__stage--editing gallery-item-dialog__stage--editor",
        isFocusView && "gallery-item-dialog__stage--focus",
      )}
    >
      {itemIsVideo ? (
        <>
          <div
            className="gallery-item-dialog__video-backdrop"
            style={
              resolution
                ? ({ "--video-aspect": resolution.width / resolution.height } as CSSProperties)
                : undefined
            }
          >
            <video
              key={`${editMode ? `${item.file.path}#original` : item.file.path}#${playback.retryKey}`}
              ref={videoRef}
              className="gallery-item-dialog__video"
              style={{
                opacity: !editMode || videoEdit.activeMediaRef !== standbyVideoRef ? 1 : 0,
              }}
              aria-hidden={editMode && videoEdit.activeMediaRef === standbyVideoRef}
              src={videoSrc}
              {...playback.mediaProps}
              controls={!frameCapture.frameMode && !editMode}
              autoPlay
              loop={!editMode && !frameCapture.frameMode}
              muted
              playsInline
              onLoadedMetadata={(event) => {
                const video = event.currentTarget;
                playback.noteMetadata(video);
                recordResolution(video.videoWidth, video.videoHeight, item.file.path);
                videoCapture.handleLoadedMetadata(video);
                if (!editMode) applyRememberedSound(video);
                videoEdit.handleLoadedMetadata(video);
              }}
              onVolumeChange={(event) => {
                if (!editMode) rememberSound(event.currentTarget);
              }}
              onDurationChange={(event) => {
                videoCapture.handleLoadedMetadata(event.currentTarget);
                videoEdit.handleLoadedMetadata(event.currentTarget);
              }}
            />
            {editMode && canEditVideoItem && (
              <video
                key={`${item.file.path}#standby`}
                ref={standbyVideoRef}
                className="gallery-item-dialog__video gallery-item-dialog__video--standby"
                style={{ opacity: videoEdit.activeMediaRef === standbyVideoRef ? 1 : 0 }}
                aria-hidden={videoEdit.activeMediaRef !== standbyVideoRef}
                src={videoOriginalUrl(item.file.path)}
                preload="auto"
                muted
                playsInline
              />
            )}
            {playback.problem && (
              <MediaProblemNotice
                problem={playback.problem}
                onRetry={playback.retry}
                action={
                  canEditVideoItem && !editMode && canTranscodeAway(playback.problem) ? (
                    <Tooltip content="Re-encodes it in place; Revert original brings it back">
                      <Button
                        size="xs"
                        onClick={() => void fileActions.convertToPlayable()}
                        disabled={busy}
                      >
                        {fileActions.converting ? "Converting..." : "Convert to H.264"}
                      </Button>
                    </Tooltip>
                  ) : undefined
                }
              />
            )}
          </div>
          {editMode && canEditVideoItem && (
            <AdjustCanvas
              key={item.file.path}
              mediaRef={videoEdit.activeMediaRef}
              sourceWidth={videoEdit.sourceWidth}
              sourceHeight={videoEdit.sourceHeight}
              crop={videoEdit.draft.crop}
              scale={videoEdit.draft.scale}
              effect={videoEdit.draft.effect}
              controls={videoEdit.adjust}
              onPictureChange={setVideoPicture}
            />
          )}
          {editMode &&
            !comparingOriginal &&
            (videoEdit.draft.masks.length > 0 || videoEdit.maskActive) &&
            !videoEdit.adjust.zoomed && (
              <MaskOverlay
                mediaRef={videoEdit.activeMediaRef}
                src={videoOriginalUrl(item.file.path)}
                masks={videoEdit.draft.masks}
                selectedId={videoEdit.selectedMaskId}
                sourceWidth={videoEdit.sourceWidth}
                sourceHeight={videoEdit.sourceHeight}
                disabled={busy}
                interactive={videoEdit.maskActive}
                picture={videoPicture}
                onSelect={videoEdit.selectMask}
                onChange={videoEdit.setMaskRect}
                onAdd={!videoEdit.maskLimitReached ? videoEdit.addMask : undefined}
                onRemove={videoEdit.removeMask}
              />
            )}
          {editMode && !comparingOriginal && videoEdit.cropActive && (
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
      ) : itemIsAudio && editMode && canEditAudioItem ? (
        <audio
          key={`${item.file.path}#edit`}
          ref={audioRef}
          preload="auto"
          onLoadedMetadata={(event) => audioEdit.handleLoadedMetadata(event.currentTarget)}
        />
      ) : itemIsAudio ? (
        <div className="gallery-item-dialog__audio">
          <AudioWaveform
            src={galleryItemWaveformUrl(item.file)}
            className="gallery-item-dialog__waveform"
          />
          <audio
            key={item.file.path}
            className="gallery-item-dialog__audio-player"
            src={galleryItemMediaUrl(item.file)}
            controls
            preload="metadata"
          />
        </div>
      ) : editMode && canEditImageItem ? (
        <ImageEditStage
          edit={imageEdit}
          path={item.file.path}
          alt={item.file.name}
          disabled={busy}
          comparing={comparingOriginal}
        />
      ) : (
        <ZoomableImage
          key={animationCapture.previewUrl ? `${item.file.path}#frame` : item.file.path}
          className="gallery-item-dialog__media-wrap"
          imgClassName="gallery-item-dialog__img"
          zoomKeys={!childOverlayOpen && !suspended && !busy}
          src={animationCapture.previewUrl ?? galleryItemMediaUrl(item.file)}
          alt={item.file.name}
          onLoad={(event) => {
            const img = event.currentTarget;
            recordResolution(img.naturalWidth, img.naturalHeight, item.file.path);
          }}
        >
          {captionBoxes.length > 0 && (
            <IdeogramBoxOverlay
              boxes={captionBoxes}
              activeIndex={activeBox}
              hotIndex={hotBox}
              onHotChange={setHotBox}
              onSelect={handleActiveElementChange}
              onBoxChange={
                !leaving && !busy && !captionEditor.captionLocked ? handleBoxChange : undefined
              }
            />
          )}
        </ZoomableImage>
      )}
    </div>
  );

  const dockedPreview = (
    <div className="inspector__preview-wrap">
      {itemIsAudio ? (
        <div className="inspector__audio">
          <AudioWaveform src={galleryItemWaveformUrl(item.file)} className="inspector__waveform" />
          <audio
            key={item.file.path}
            className="inspector__audio-player"
            src={galleryItemMediaUrl(item.file)}
            controls
            preload="metadata"
          />
        </div>
      ) : itemIsVideo ? (
        <div className="inspector__preview inspector__preview--video">
          <video
            key={`${item.file.path}#${playback.retryKey}`}
            ref={videoRef}
            className="inspector__video"
            src={videoSrc}
            {...playback.mediaProps}
            controls
            autoPlay
            loop
            muted
            playsInline
            onLoadedMetadata={(event) => {
              const video = event.currentTarget;
              playback.noteMetadata(video);
              recordResolution(video.videoWidth, video.videoHeight, item.file.path);
              applyRememberedSound(video);
            }}
            onVolumeChange={(event) => rememberSound(event.currentTarget)}
          />
          {playback.problem && (
            <MediaProblemNotice
              problem={playback.problem}
              onRetry={playback.retry}
              action={
                canEditVideoItem && canTranscodeAway(playback.problem) ? (
                  <Tooltip content="Re-encodes it in place; Revert original brings it back">
                    <Button
                      size="xs"
                      onClick={() => void fileActions.convertToPlayable()}
                      disabled={busy}
                    >
                      {fileActions.converting ? "Converting..." : "Convert to H.264"}
                    </Button>
                  </Tooltip>
                ) : undefined
              }
            />
          )}
        </div>
      ) : (
        <button
          type="button"
          className="inspector__preview"
          aria-label={`Expand ${item.file.name}`}
          onClick={() => onFocusViewChange?.(true)}
        >
          <span className="inspector__pic">
            <img
              className="inspector__img"
              src={galleryItemMediaUrl(item.file)}
              alt={item.file.name}
              draggable={false}
              onLoad={(event) => {
                const img = event.currentTarget;
                recordResolution(img.naturalWidth, img.naturalHeight, item.file.path);
              }}
            />
            {captionBoxes.length > 0 && (
              <IdeogramBoxOverlay boxes={captionBoxes} activeIndex={activeBox} hotIndex={hotBox} />
            )}
          </span>
        </button>
      )}
    </div>
  );

  const inspectorBody = (
    <div className="inspector__scroll">
      {inline && !itemIsModel && dockedPreview}

      <div className={classNames("inspector__title", itemIsModel && "inspector__title--model")}>
        {itemIsModel && (
          <span className="inspector__model-tile" aria-hidden="true">
            <Icon icon={iconModel} />
          </span>
        )}
        <h2 className="inspector__heading" aria-label={item.file.name}>
          {onRenamed ? (
            <Tooltip content="Rename" shortcut={SHORTCUTS.renameItem}>
              <button
                type="button"
                className="inspector__name"
                aria-label={`Rename ${item.file.name}`}
                disabled={busy}
                onClick={fileActions.openRename}
              >
                {item.file.name}
              </button>
            </Tooltip>
          ) : (
            <span className="inspector__name inspector__name--static">{item.file.name}</span>
          )}
        </h2>
        {(subtitleParts.length > 0 || selected) && (
          <div className="inspector__subtitle">
            {subtitleParts.length > 0 && <span>{subtitleParts.join(" · ")}</span>}
            {selected && <span className="gallery-item-dialog__selected">Selected</span>}
          </div>
        )}
      </div>

      <div className="inspector__body">
        {!itemIsModel && (
          <>
            {(hasIssue || qualityKeep.shown || canResolveDuplicate || canReviewCandidate) && (
              <div className="inspector__findings">
                {hasIssue && (
                  <CaptionFindings
                    item={item}
                    resolving={issueResolve.resolving}
                    disabled={busy || leaving || captionEditor.captionLocked}
                    error={issueResolve.error}
                    onMarkResolved={() => void issueResolve.resolve()}
                    onReview={onResolveIssue ? handleResolveIssue : undefined}
                  />
                )}
                {qualityKeep.shown && (
                  <QualityFindings
                    item={item}
                    keeping={qualityKeep.keeping}
                    disabled={busy || leaving}
                    error={qualityKeep.error}
                    onKeep={() => void qualityKeep.keep()}
                    onReview={onReviewQuality ? handleReviewQuality : undefined}
                  />
                )}
                {canResolveDuplicate && (
                  <FindingsCard
                    label={`Duplicate finding for ${item.file.name}`}
                    summary="Looks like another file"
                    actions={
                      <Button
                        size="xs"
                        disabled={busy}
                        aria-label={`Resolve duplicate for ${item.file.name}`}
                        onClick={handleResolveDuplicate}
                      >
                        Compare
                      </Button>
                    }
                  />
                )}
                {canReviewCandidate && (
                  <FindingsCard
                    label={`Candidate for ${item.file.name}`}
                    tone="accent"
                    summary="Candidate waiting"
                    aside={
                      item.candidate.preset && (
                        <Tooltip content={item.candidate.preset} whenTruncated>
                          <span className="findings-card__aside">{item.candidate.preset}</span>
                        </Tooltip>
                      )
                    }
                    actions={
                      <Button
                        size="xs"
                        disabled={busy}
                        aria-label={`Review candidate for ${item.file.name}`}
                        onClick={handleReviewCandidate}
                      >
                        Compare
                      </Button>
                    }
                  />
                )}
              </div>
            )}

            <GalleryItemCaption
              item={item}
              editor={captionEditor}
              completions={captionCompletions}
              searchQuery={searchQuery}
              searchRegex={searchRegex}
              busy={busy}
              leaving={leaving}
              autoFocus={focusCaptionOf === item.file.path}
              backupCaption={backupCaption}
              backupCreatedAt={backupCreatedAt}
              showingBackupDiff={showingBackupDiff}
              onToggleComparison={() => setComparingBackup((current) => !current)}
              onLeaveComparison={leaveComparison}
              hasFindings={hasIssue}
              onAutoCaption={onAutoCaptionItem ? () => onAutoCaptionItem(item) : undefined}
              onSaveAndNext={handleSaveAndNext}
              onNextUncaptioned={onGoTo ? handleNextUncaptioned : undefined}
              canPage={items.length > 0}
              activeElement={activeBox}
              hotElement={hotBox}
              onActiveElementChange={handleActiveElementChange}
              onHotElementChange={setHotBox}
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
            />
          </>
        )}

        {itemIsModel && <ModelSummary item={item} onShowcase={onShowcaseModel} />}

        <div className="inspector__disclosures">
          <section className="inspector__disc" aria-label="Details">
            <DisclosureButton
              className="inspector__disc-head"
              open={detailsOpen}
              controls={detailsBodyId}
              label="Details"
              onClick={() => setDetailsOpen((current) => !current)}
            />
            {detailsOpen && (
              <div id={detailsBodyId} className="inspector__disc-body">
                <dl
                  className="inspector__facts"
                  aria-label={itemIsModel ? "Model details" : "Media details"}
                >
                  {itemIsModel && <ModelFactRows item={item} />}
                  {resolution && (
                    <>
                      <div className="inspector__fact">
                        <dt>Dimensions</dt>
                        <dd>{formatDimensions(resolution.width, resolution.height)}</dd>
                      </div>
                      <div className="inspector__fact">
                        <dt>Aspect ratio</dt>
                        <dd>{formatAspectRatio(resolution.width, resolution.height)}</dd>
                      </div>
                      <div className="inspector__fact">
                        <dt>Megapixels</dt>
                        <dd>{formatMegapixelsPrecise(resolution.width, resolution.height)}</dd>
                      </div>
                    </>
                  )}
                  {durationText && (
                    <div className="inspector__fact">
                      <dt>Duration</dt>
                      <dd>{durationText}</dd>
                    </div>
                  )}
                  {sizeText && (
                    <div className="inspector__fact">
                      <dt>File size</dt>
                      <dd>{sizeText}</dd>
                    </div>
                  )}
                  {modifiedText && (
                    <div className="inspector__fact">
                      <dt>Modified</dt>
                      <dd>{modifiedText}</dd>
                    </div>
                  )}
                </dl>

                {hasSecondaryActions && (
                  <div className="inspector__disc-actions">
                    {showImagePreviewAction && (
                      <Tooltip content={fileActions.viewerError ?? "Open in image preview"}>
                        <Button
                          size="xs"
                          variant="text"
                          icon={iconArrowUpRight}
                          busy={fileActions.openingInViewer}
                          disabled={busy}
                          onClick={() => void fileActions.openInViewer()}
                        >
                          Open in image preview
                        </Button>
                      </Tooltip>
                    )}
                    {canOpenInVideoEditor && (
                      <Button
                        size="xs"
                        variant="text"
                        icon={iconClapperboard}
                        aria-label={`Open ${item.file.name} in the video editor`}
                        disabled={busy || editing}
                        onClick={() => void leave(() => videoEditor?.open(item.file.path))}
                      >
                        Open in video editor
                      </Button>
                    )}
                    {canCaptureFrame && (
                      <Tooltip content="Save a frame as JPG" shortcut={SHORTCUTS.captureFrame}>
                        <Button
                          size="xs"
                          variant="text"
                          icon={iconCamera}
                          aria-label={
                            frameCapture.frameMode
                              ? `Exit frame capture for ${item.file.name}`
                              : `Save a frame from ${item.file.name}`
                          }
                          disabled={busy || (playback.problem !== null && !frameCapture.frameMode)}
                          onClick={toggleFrameMode}
                        >
                          Save frame
                        </Button>
                      </Tooltip>
                    )}
                    {itemIsAnimated && (
                      <Tooltip content={`Convert to MP4 (${ANIMATION_MP4_FRAME_RATE} fps)`}>
                        <Button
                          size="xs"
                          variant="text"
                          icon={iconVideo}
                          aria-label={`Convert ${item.file.name} to MP4`}
                          busy={animationToMp4.converting}
                          disabled={busy}
                          onClick={animationToMp4.convert}
                        >
                          Convert to MP4
                        </Button>
                      </Tooltip>
                    )}
                  </div>
                )}
              </div>
            )}
          </section>

          {itemIsModel && <ModelMetadata item={item} />}

          {hasComfyWorkflow && (
            <InspectorComfySummary
              mediaPath={item.file.path}
              mediaName={item.file.name}
              busy={busy}
              onShowWorkflow={() => setComfyWorkflowOpen(true)}
              onGenerate={onGenerateFromWorkflow}
            />
          )}

          {relatedFiles.length > 0 && (
            <section className="inspector__disc" aria-label="Related files">
              <DisclosureButton
                className="inspector__disc-head"
                open={relatedOpen}
                controls={relatedBodyId}
                label="Related files"
                onClick={() => setRelatedOpen((current) => !current)}
              >
                <span className="inspector__disc-count">{relatedFiles.length}</span>
              </DisclosureButton>
              {relatedOpen && (
                <div id={relatedBodyId} className="inspector__disc-body">
                  <ul className="inspector__related">
                    {relatedFiles.map(([fileName, role]) => (
                      <li key={fileName}>
                        <code>{fileName}</code>
                        <span>{role}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  );

  const editorContent = (
    <>
      {editing && canEditVideoItem && (
        <VideoEditPanel
          edit={videoEdit}
          busy={otherWorkBusy}
          fileName={item.file.name}
          stage={mediaStage}
          frames={
            videoEdit.sourceWidth > 0 && videoEdit.sourceHeight > 0
              ? {
                  path: item.file.path,
                  version: mediaCacheKey(item.file.modified_at, item.file.size) ?? "",
                  aspect: videoEdit.sourceWidth / videoEdit.sourceHeight,
                }
              : undefined
          }
          comparing={comparingOriginal}
          onCompareChange={setComparingOriginal}
          onClose={exitEditMode}
          onSaveFrame={canCaptureFrame ? videoCapture.saveFrame : undefined}
          savingFrame={videoCapture.saving}
          onRevertRequested={() => setRevertConfirmOpen(true)}
        />
      )}

      {editing && canEditAudioItem && (
        <AudioEditPanel
          edit={audioEdit}
          waveformUrl={audioStageWaveform ?? galleryItemWaveformUrl(item.file)}
          busy={otherWorkBusy}
          fileName={item.file.name}
          audioNode={
            <audio
              key={`${item.file.path}#edit`}
              ref={audioRef}
              preload="auto"
              onLoadedMetadata={(event) => audioEdit.handleLoadedMetadata(event.currentTarget)}
            />
          }
          onClose={exitEditMode}
          onRevertRequested={() => setRevertConfirmOpen(true)}
        />
      )}

      {editing && canEditImageItem && (
        <ImageEditPanel
          edit={imageEdit}
          busy={otherWorkBusy}
          fileName={item.file.name}
          sampleSrc={imageSampleSrc}
          stage={mediaStage}
          comparing={comparingOriginal}
          onCompareChange={setComparingOriginal}
          onClose={exitEditMode}
          onRevertRequested={() => setRevertConfirmOpen(true)}
        />
      )}
    </>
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
              <header className="gallery-item-dialog__header">
                <div className="gallery-item-dialog__header-text">
                  <Tooltip content={item.file.name} whenTruncated>
                    <h2 className="gallery-item-dialog__title">{item.file.name}</h2>
                  </Tooltip>
                  <span className="gallery-item-dialog__counter">
                    {index + 1} / {items.length}
                  </span>
                </div>
                <div className="gallery-item-dialog__header-actions">
                  <IconButton
                    icon={iconChevronLeft}
                    label="Previous item"
                    tooltip="Previous file"
                    shortcut={SHORTCUTS.previousItem}
                    onClick={() => void leave(onPrevious)}
                    disabled={busy}
                  />
                  <IconButton
                    icon={iconChevronRight}
                    label="Next item"
                    tooltip="Next file"
                    shortcut={SHORTCUTS.nextItem}
                    onClick={() => void leave(onNext)}
                    disabled={busy}
                  />
                  {onRenamed && (
                    <IconButton
                      icon={iconTextCursorInput}
                      label={`Rename ${item.file.name}`}
                      tooltip="Rename"
                      shortcut={SHORTCUTS.renameItem}
                      onClick={fileActions.openRename}
                      disabled={busy}
                    />
                  )}
                  {itemIsAnimated && (
                    <IconButton
                      icon={iconVideo}
                      label={`Convert ${item.file.name} to MP4`}
                      tooltip={`Convert to MP4 (${ANIMATION_MP4_FRAME_RATE} fps)`}
                      busy={animationToMp4.converting}
                      onClick={animationToMp4.convert}
                      disabled={busy}
                    />
                  )}
                  {editKind && (
                    <IconButton
                      icon={iconSliders}
                      label={`Edit ${item.file.name}`}
                      tooltip={`Edit ${editKind}`}
                      onClick={toggleEditMode}
                      disabled={busy}
                    />
                  )}
                  {canCaptureFrame && (
                    <IconButton
                      icon={iconCamera}
                      label={
                        frameCapture.frameMode
                          ? `Exit frame capture for ${item.file.name}`
                          : `Save a frame from ${item.file.name}`
                      }
                      tooltip={
                        frameCapture.frameMode ? "Exit frame capture" : "Save a frame as JPG"
                      }
                      pressed={frameCapture.frameMode}
                      onClick={toggleFrameMode}
                      disabled={busy}
                    />
                  )}
                  <IconButton
                    icon={iconTrash2}
                    label={`Delete ${item.file.name}`}
                    tooltip="Delete file"
                    shortcut={SHORTCUTS.deleteItem}
                    tone="danger"
                    onClick={fileActions.openDeleteConfirm}
                    disabled={busy}
                  />
                  <IconButton
                    icon={iconX}
                    label="Close"
                    variant="ghost"
                    tooltip={false}
                    onClick={closeDialog}
                    disabled={busy}
                  />
                </div>
              </header>

              {mediaStage}

              {frameCapture.frameMode &&
                (itemHasFrames ? (
                  <FrameCaptureBar
                    min={0}
                    max={Math.max(0, animationCapture.frameCount - 1)}
                    step={1}
                    value={animationCapture.frameIndex}
                    ready={animationCapture.ready}
                    saving={animationCapture.saving}
                    busy={otherWorkBusy}
                    currentLabel={formatFrameOrdinal(
                      animationCapture.frameIndex,
                      animationCapture.frameCount,
                    )}
                    totalLabel={String(animationCapture.frameCount)}
                    hint="Frame count loads with the animation."
                    onValueChange={animationCapture.setFrameIndex}
                    onStepFrame={animationCapture.stepFrame}
                    onSave={animationCapture.saveFrame}
                  />
                ) : (
                  <FrameCaptureBar
                    min={0}
                    max={videoCapture.sliderMax}
                    step={1}
                    value={videoCapture.sliderFrame}
                    ready={videoCapture.ready}
                    saving={videoCapture.saving}
                    busy={otherWorkBusy}
                    currentLabel={formatFrameTime(videoCapture.displayTime)}
                    totalLabel={formatFrameTime(videoCapture.duration)}
                    hint="Frame times load with the video."
                    onValueChange={videoCapture.setSliderFrame}
                    onStepFrame={videoCapture.stepFrame}
                    onSave={videoCapture.saveFrame}
                  />
                ))}
            </>
          )}
        </Surface>
      )}

      {discard.promptProps && <DiscardChangesDialog {...discard.promptProps} />}
      {renameDiscard.promptProps && <DiscardChangesDialog {...renameDiscard.promptProps} />}

      {fileActions.deleteConfirmOpen && (
        <DeleteFilesDialog
          paths={[item.file.path]}
          fileName={item.file.name}
          busy={fileActions.deleting}
          onConfirm={() => void fileActions.confirmDelete()}
          onCancel={fileActions.cancelDeleteConfirm}
        />
      )}

      {fileActions.renameOpen && (
        <FileRenameDialog
          fileName={item.file.name}
          busy={fileActions.renaming}
          suspended={renameDiscard.confirming}
          error={fileActions.renameError}
          onConfirm={(name) => {
            void confirmRename(name);
          }}
          onCancel={fileActions.cancelRename}
        />
      )}

      {revertConfirmOpen && (
        <ConfirmDialog
          title="Restore the original?"
          description={
            <span>
              This replaces <strong>{item.file.name}</strong> with the untouched original stored
              beside it, and discards every edit applied so far.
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

      {animationToMp4.conflict && (
        <ConfirmDialog
          title="Replace the existing MP4?"
          description={
            <span>
              <strong>{animationToMp4.conflict}</strong> already sits beside this file. Converting
              replaces it with a fresh encode of the animation.
            </span>
          }
          confirmLabel="Replace"
          confirmVariant="danger"
          onConfirm={animationToMp4.confirmOverwrite}
          onCancel={animationToMp4.cancelOverwrite}
        />
      )}

      {comfyWorkflowOpen && (
        <ComfyWorkflowDialog
          mediaPath={item.file.path}
          mediaName={item.file.name}
          onClose={() => setComfyWorkflowOpen(false)}
          onGenerate={onGenerateFromWorkflow}
        />
      )}

      {transferPicker && currentFolder && (
        <TransferMediaDialog
          mode={transferPicker}
          currentFolder={currentFolder}
          count={1}
          fileName={item.file.name}
          busy={transferring !== null}
          onClose={transfer.closeTransferPicker}
          onSelectDestination={transfer.selectDestination}
        />
      )}

      {overwritePrompt && (
        <FileImportOverwriteDialog
          conflicts={overwritePrompt.conflicts}
          busy={transferring !== null}
          descriptionSuffix={
            overwritePrompt.mode === "move"
              ? "Choose whether to replace them or move only new files."
              : "Choose whether to replace them or copy only new files."
          }
          onReplaceExisting={() => transfer.confirmOverwrite(true)}
          onCopyNewOnly={() => transfer.confirmOverwrite(false)}
          onCancel={transfer.closeOverwritePrompt}
        />
      )}
    </DialogSuspendedContext.Provider>
  );
}
