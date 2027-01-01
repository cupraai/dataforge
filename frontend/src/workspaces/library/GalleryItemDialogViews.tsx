import type { ComponentProps, RefObject } from "react";
import { isCandidateItem } from "@/entities/asset/model/candidateReview";
import { isDuplicateItem } from "@/entities/asset/model/duplicates";
import type { MediaAudioInfoState } from "@/entities/asset/model/useMediaAudioInfo";
import type { VocabularyEntry } from "@/entities/caption/captionVocabulary";
import type { EmbeddedGenerateWorkflow } from "@/entities/operation/types";
import type { useGalleryItemCaption } from "@/features/captions/useGalleryItemCaption";
import type { useSaveBeforeLeave } from "@/features/editing/useSaveBeforeLeave";
import type { useMediaTransfer } from "@/features/files/useMediaTransfer";
import type { MediaResolution } from "@/features/viewer/useMediaResolution";
import type { WorkspaceAction } from "@/shared/hooks/useWorkspaceTransitions";
import type { GalleryItem } from "@/shared/types";
import { GalleryItemDialogSurface } from "@/workspaces/library/GalleryItemDialogSurface";
import {
  GalleryItemInspectorBody,
  GalleryItemInspectorHeader,
} from "@/workspaces/library/GalleryItemInspector";
import { GalleryItemEditorPanels, GalleryItemStage } from "@/workspaces/library/GalleryItemStage";
import type { useGalleryItemBoxes } from "@/workspaces/library/useGalleryItemBoxes";
import type { useGalleryItemEditing } from "@/workspaces/library/useGalleryItemEditing";
import type { useGalleryItemFileActions } from "@/workspaces/library/useGalleryItemFileActions";
import type { useGalleryItemNavigation } from "@/workspaces/library/useGalleryItemNavigation";

interface GalleryItemDialogContentProps {
  item: GalleryItem;
  items: GalleryItem[];
  index: number;
  dialogRef: RefObject<HTMLDivElement | null>;
  inspectorWidth: number;
  separatorProps: ComponentProps<"div">;
  workspaceFocusView: boolean;
  reviewLeft: string | null;
  inline: boolean;
  isFocusView: boolean;
  itemIsModel: boolean;
  audioInfo: MediaAudioInfoState;
  videoDuration: number | undefined;
  onRecordVideoDuration: (duration: number, path: string) => void;
  modelArchitecture: string | null;
  resolution: MediaResolution | undefined;
  starred: boolean;
  toggleStar: (() => void) | undefined;
  selected: boolean;
  busy: boolean;
  otherWorkBusy: boolean;
  leaving: boolean;
  childOverlayOpen: boolean;
  suspended: boolean;
  canTransfer: boolean;
  focusView: boolean;
  searchQuery: string;
  searchRegex: boolean;
  autoFocusCaption: boolean;
  backupCaption: string | null;
  backupCreatedAt: string | null;
  showingBackupDiff: boolean;
  hasComfyWorkflow: boolean;
  canOpenInVideoEditor: boolean;
  stageRef: RefObject<HTMLDivElement | null>;
  captionEditor: ReturnType<typeof useGalleryItemCaption>;
  captionCompletions: readonly VocabularyEntry[];
  saveLeave: ReturnType<typeof useSaveBeforeLeave>;
  boxes: ReturnType<typeof useGalleryItemBoxes>;
  media: ReturnType<typeof useGalleryItemEditing>;
  nav: ReturnType<typeof useGalleryItemNavigation>;
  fileActions: ReturnType<typeof useGalleryItemFileActions>;
  transfer: ReturnType<typeof useMediaTransfer>;
  onRecordResolution: (width: number, height: number, path: string) => void;
  onFocusViewChange: ((focus: boolean) => void) | undefined;
  onShowInFolder: ((item: GalleryItem) => void) | undefined;
  onToggleEditMode: () => void;
  onToggleFrameMode: () => void;
  onExitEditMode: () => void;
  onPrevious: () => void;
  onNext: () => void;
  onClose: () => void;
  leave: (action: WorkspaceAction) => Promise<void>;
  flushAndLeave: (action: WorkspaceAction) => Promise<void>;
  onRenameClick: (() => void) | undefined;
  onResolveIssue: (() => void) | undefined;
  onReviewQuality: (() => void) | undefined;
  onResolveDuplicate: boolean;
  onReviewCandidate: boolean;
  onToggleComparison: () => void;
  onLeaveComparison: () => void;
  onAutoCaptionItem: ((item: GalleryItem) => void) | undefined;
  onNextUncaptioned: (() => void) | undefined;
  onShowcaseModel: (() => void) | undefined;
  onOpenInVideoEditor: () => void;
  onShowComfyWorkflow: () => void;
  onGenerateFromWorkflow: ((workflow: EmbeddedGenerateWorkflow) => void) | undefined;
  onGoTo: ((index: number) => void) | undefined;
}

/** Renders the header, stage, inspector body, editor panels, and shell for `GalleryItemDialog`. */
export function GalleryItemDialogContent(args: GalleryItemDialogContentProps) {
  const {
    item,
    items,
    index,
    media,
    boxes,
    nav,
    fileActions,
    transfer,
    captionEditor,
    saveLeave,
    busy,
    leaving,
  } = args;
  const itemCount = items.length;

  const inspectorHeader = (
    <GalleryItemInspectorHeader
      item={item}
      index={index}
      itemCount={itemCount}
      reviewLeft={args.reviewLeft}
      busy={busy}
      starred={args.starred}
      toggleStar={args.toggleStar}
      onShowInFolder={args.onShowInFolder}
      editKind={media.editKind}
      editMode={media.editMode}
      playbackProblem={media.playback.problem}
      onToggleEditMode={args.onToggleEditMode}
      canTransfer={args.canTransfer}
      transferring={transfer.transferring}
      onOpenTransfer={transfer.openTransferPicker}
      onOpenDelete={fileActions.openDeleteConfirm}
      itemIsModel={args.itemIsModel}
      focusView={args.focusView}
      onFocusViewChange={args.onFocusViewChange}
      editing={media.editing}
      frameMode={media.frameCapture.frameMode}
      onPrevious={args.onPrevious}
      onNext={args.onNext}
      onClose={args.onClose}
      leave={args.leave}
      flushAndLeave={args.flushAndLeave}
    />
  );

  const mediaStage = (
    <GalleryItemStage
      stageRef={args.stageRef}
      item={item}
      editing={media.editing}
      editMode={media.editMode}
      isFocusView={args.isFocusView}
      busy={busy}
      leaving={leaving}
      childOverlayOpen={args.childOverlayOpen}
      suspended={args.suspended}
      comparingOriginal={media.comparingOriginal}
      resolution={args.resolution}
      videoRef={media.videoRef}
      standbyVideoRef={media.standbyVideoRef}
      videoSrc={media.videoSrc}
      playback={media.playback}
      canEditVideoItem={media.canEditVideoItem}
      canEditImageItem={media.canEditImageItem}
      frameMode={media.frameCapture.frameMode}
      convertingToPlayable={fileActions.converting}
      onConvertToPlayable={() => void fileActions.convertToPlayable()}
      onRecordResolution={args.onRecordResolution}
      onRecordVideoDuration={args.onRecordVideoDuration}
      onVideoCaptureMetadata={media.videoCapture.handleLoadedMetadata}
      videoEdit={media.videoEdit}
      videoPicture={media.videoPicture}
      onVideoPictureChange={media.setVideoPicture}
      imageEdit={media.imageEdit}
      animationPreviewUrl={media.animationCapture.previewUrl}
      captionBoxes={boxes.captionBoxes}
      activeBox={boxes.activeBox}
      hotBox={boxes.hotBox}
      onHotBoxChange={boxes.setHotBox}
      onActiveElementChange={boxes.handleActiveElementChange}
      captionLocked={captionEditor.captionLocked}
      onBoxChange={boxes.handleBoxChange}
    />
  );

  const inspectorBody = (
    <GalleryItemInspectorBody
      item={item}
      itemCount={itemCount}
      inline={args.inline}
      itemIsModel={args.itemIsModel}
      audioInfo={args.audioInfo}
      videoDuration={args.videoDuration}
      itemIsAnimated={media.itemIsAnimated}
      modelArchitecture={args.modelArchitecture}
      resolution={args.resolution}
      selected={args.selected}
      busy={busy}
      leaving={leaving}
      editing={media.editing}
      videoRef={media.videoRef}
      videoSrc={media.videoSrc}
      playback={media.playback}
      canEditVideoItem={media.canEditVideoItem}
      convertingToPlayable={fileActions.converting}
      onConvertToPlayable={() => void fileActions.convertToPlayable()}
      onRecordResolution={args.onRecordResolution}
      onRecordVideoDuration={args.onRecordVideoDuration}
      onFocusViewChange={args.onFocusViewChange}
      captionBoxes={boxes.captionBoxes}
      activeBox={boxes.activeBox}
      hotBox={boxes.hotBox}
      onHotBoxChange={boxes.setHotBox}
      onActiveElementChange={boxes.handleActiveElementChange}
      onRenameClick={args.onRenameClick}
      hasIssue={nav.hasIssue}
      issueResolve={nav.issueResolve}
      onResolveIssue={args.onResolveIssue}
      qualityKeep={nav.qualityKeep}
      onReviewQuality={args.onReviewQuality}
      canResolveDuplicate={isDuplicateItem(item) && args.onResolveDuplicate}
      onResolveDuplicate={nav.handleResolveDuplicate}
      canReviewCandidate={isCandidateItem(item) && args.onReviewCandidate}
      onReviewCandidate={nav.handleReviewCandidate}
      captionEditor={captionEditor}
      captionCompletions={args.captionCompletions}
      searchQuery={args.searchQuery}
      searchRegex={args.searchRegex}
      autoFocusCaption={args.autoFocusCaption}
      backupCaption={args.backupCaption}
      backupCreatedAt={args.backupCreatedAt}
      showingBackupDiff={args.showingBackupDiff}
      onToggleComparison={args.onToggleComparison}
      onLeaveComparison={args.onLeaveComparison}
      onAutoCaptionItem={args.onAutoCaptionItem}
      onSaveAndNext={nav.handleSaveAndNext}
      onNextUncaptioned={args.onNextUncaptioned}
      leaveFailure={
        saveLeave.failed
          ? {
              conflict: captionEditor.conflict,
              leaving,
              saving: captionEditor.saving,
              onRetry: () => void saveLeave.retryAndContinue(args.leave),
              onDiscard: saveLeave.discardAndContinue,
              onKeep: saveLeave.keepEditing,
            }
          : null
      }
      onShowcaseModel={args.onShowcaseModel}
      viewerError={fileActions.viewerError}
      openingInViewer={fileActions.openingInViewer}
      onOpenInViewer={() => void fileActions.openInViewer()}
      canOpenInVideoEditor={args.canOpenInVideoEditor}
      onOpenInVideoEditor={args.onOpenInVideoEditor}
      canCaptureFrame={media.canCaptureFrame}
      frameMode={media.frameCapture.frameMode}
      onToggleFrameMode={args.onToggleFrameMode}
      convertingAnimation={media.animationToMp4.converting}
      onConvertAnimation={media.animationToMp4.convert}
      hasComfyWorkflow={args.hasComfyWorkflow}
      onShowComfyWorkflow={args.onShowComfyWorkflow}
      onGenerateFromWorkflow={args.onGenerateFromWorkflow}
    />
  );

  const editorContent = (
    <GalleryItemEditorPanels
      item={item}
      editing={media.editing}
      canEditVideoItem={media.canEditVideoItem}
      canEditAudioItem={media.canEditAudioItem}
      canEditImageItem={media.canEditImageItem}
      otherWorkBusy={args.otherWorkBusy}
      stage={mediaStage}
      videoEdit={media.videoEdit}
      audioEdit={media.audioEdit}
      imageEdit={media.imageEdit}
      audioRef={media.audioRef}
      audioStageWaveform={media.audioStageWaveform}
      videoStageWaveform={media.videoStageWaveform}
      imageSampleSrc={media.imageSampleSrc}
      comparingOriginal={media.comparingOriginal}
      onCompareChange={media.setComparingOriginal}
      onClose={args.onExitEditMode}
      onSaveFrame={media.canCaptureFrame ? media.videoCapture.saveFrame : undefined}
      savingFrame={media.videoCapture.saving}
      onRevertRequested={() => media.setRevertConfirmOpen(true)}
    />
  );

  return (
    <GalleryItemDialogSurface
      item={item}
      items={items}
      index={index}
      dialogRef={args.dialogRef}
      inspectorWidth={args.inspectorWidth}
      separatorProps={args.separatorProps}
      inline={args.inline}
      isFocusView={args.isFocusView}
      workspaceFocusView={args.workspaceFocusView}
      editing={media.editing}
      editMode={media.editMode}
      frameMode={media.frameCapture.frameMode}
      showingBackupDiff={args.showingBackupDiff}
      busy={busy}
      childOverlayOpen={args.childOverlayOpen}
      inspectorHeader={inspectorHeader}
      mediaStage={mediaStage}
      inspectorBody={inspectorBody}
      editorContent={editorContent}
      audioInfo={args.audioInfo}
      videoRef={media.videoRef}
      videoKey={`${item.file.path}#${media.playback.retryKey}`}
      videoDuration={args.videoDuration}
      frameHeaderProps={{
        onRenameClick: args.onRenameClick,
        itemIsAnimated: media.itemIsAnimated,
        convertingAnimation: media.animationToMp4.converting,
        onConvertAnimation: media.animationToMp4.convert,
        editKind: media.editKind,
        onToggleEditMode: args.onToggleEditMode,
        canCaptureFrame: media.canCaptureFrame,
        frameMode: media.frameCapture.frameMode,
        onToggleFrameMode: args.onToggleFrameMode,
        onOpenDelete: fileActions.openDeleteConfirm,
        onPrevious: args.onPrevious,
        onNext: args.onNext,
        onClose: args.onClose,
        leave: args.leave,
      }}
      frameBarProps={{
        frameMode: media.frameCapture.frameMode,
        itemHasFrames: media.itemHasFrames,
        otherWorkBusy: args.otherWorkBusy,
        animationCapture: media.animationCapture,
        videoCapture: media.videoCapture,
      }}
      onClose={args.onClose}
      onGoTo={args.onGoTo}
      leave={args.leave}
    />
  );
}
