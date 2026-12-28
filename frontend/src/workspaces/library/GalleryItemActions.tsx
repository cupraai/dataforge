import { formatFrameTime } from "@/entities/asset/videoFrameCapture";
import type { EmbeddedGenerateWorkflow } from "@/entities/operation/types";
import { ComfyWorkflowDialog } from "@/features/comfy-workflow/ComfyWorkflowDialog";
import { DeleteFilesDialog } from "@/features/files/DeleteFilesDialog";
import { FileImportOverwriteDialog } from "@/features/files/FileImportOverwriteDialog";
import { FileRenameDialog } from "@/features/files/FileRenameDialog";
import { TransferMediaDialog } from "@/features/files/TransferMediaDialog";
import type { useMediaTransfer } from "@/features/files/useMediaTransfer";
import { formatFrameOrdinal } from "@/features/viewer/animationFrameCapture";
import { FrameCaptureBar } from "@/features/viewer/FrameCaptureBar";
import type { useAnimationFrameCapture } from "@/features/viewer/useAnimationFrameCapture";
import type { useAnimationToMp4 } from "@/features/viewer/useAnimationToMp4";
import type { useVideoFrameCapture } from "@/features/viewer/useVideoFrameCapture";
import { ANIMATION_MP4_FRAME_RATE } from "@/shared/constants";
import type { useDiscardChanges } from "@/shared/hooks/useDiscardChanges";
import type { WorkspaceAction } from "@/shared/hooks/useWorkspaceTransitions";
import {
  iconCamera,
  iconChevronLeft,
  iconChevronRight,
  iconSliders,
  iconTextCursorInput,
  iconTrash2,
  iconVideo,
  iconX,
} from "@/shared/icons";
import { SHORTCUTS } from "@/shared/lib/shortcuts";
import type { GalleryItem } from "@/shared/types";
import { ConfirmDialog } from "@/shared/ui/ConfirmDialog";
import { DiscardChangesDialog } from "@/shared/ui/DiscardChangesDialog";
import { IconButton } from "@/shared/ui/IconButton";
import { Tooltip } from "@/shared/ui/Tooltip";
import type { useGalleryItemFileActions } from "@/workspaces/library/useGalleryItemFileActions";

interface GalleryItemFrameHeaderProps {
  item: GalleryItem;
  index: number;
  itemCount: number;
  busy: boolean;
  onRenameClick: (() => void) | undefined;
  itemIsAnimated: boolean;
  convertingAnimation: boolean;
  onConvertAnimation: () => void;
  editKind: "video" | "audio" | "image" | null;
  onToggleEditMode: () => void;
  canCaptureFrame: boolean;
  frameMode: boolean;
  onToggleFrameMode: () => void;
  onOpenDelete: () => void;
  onPrevious: () => void;
  onNext: () => void;
  onClose: () => void;
  leave: (action: WorkspaceAction) => void | Promise<unknown>;
}

/** Dialog header used in standalone frame-capture mode (when no focus view owns the chrome). */
export function GalleryItemFrameHeader({
  item,
  index,
  itemCount,
  busy,
  onRenameClick,
  itemIsAnimated,
  convertingAnimation,
  onConvertAnimation,
  editKind,
  onToggleEditMode,
  canCaptureFrame,
  frameMode,
  onToggleFrameMode,
  onOpenDelete,
  onPrevious,
  onNext,
  onClose,
  leave,
}: GalleryItemFrameHeaderProps) {
  return (
    <header className="gallery-item-dialog__header">
      <div className="gallery-item-dialog__header-text">
        <Tooltip content={item.file.name} whenTruncated>
          <h2 className="gallery-item-dialog__title">{item.file.name}</h2>
        </Tooltip>
        <span className="gallery-item-dialog__counter">
          {index + 1} / {itemCount}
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
        {onRenameClick && (
          <IconButton
            icon={iconTextCursorInput}
            label={`Rename ${item.file.name}`}
            tooltip="Rename"
            shortcut={SHORTCUTS.renameItem}
            onClick={onRenameClick}
            disabled={busy}
          />
        )}
        {itemIsAnimated && (
          <IconButton
            icon={iconVideo}
            label={`Convert ${item.file.name} to MP4`}
            tooltip={`Convert to MP4 (${ANIMATION_MP4_FRAME_RATE} fps)`}
            busy={convertingAnimation}
            onClick={onConvertAnimation}
            disabled={busy}
          />
        )}
        {editKind && (
          <IconButton
            icon={iconSliders}
            label={`Edit ${item.file.name}`}
            tooltip={`Edit ${editKind}`}
            onClick={onToggleEditMode}
            disabled={busy}
          />
        )}
        {canCaptureFrame && (
          <IconButton
            icon={iconCamera}
            label={
              frameMode
                ? `Exit frame capture for ${item.file.name}`
                : `Save a frame from ${item.file.name}`
            }
            tooltip={frameMode ? "Exit frame capture" : "Save a frame as JPG"}
            pressed={frameMode}
            onClick={onToggleFrameMode}
            disabled={busy}
          />
        )}
        <IconButton
          icon={iconTrash2}
          label={`Delete ${item.file.name}`}
          tooltip="Delete file"
          shortcut={SHORTCUTS.deleteItem}
          tone="danger"
          onClick={onOpenDelete}
          disabled={busy}
        />
        <IconButton
          icon={iconX}
          label="Close"
          variant="ghost"
          tooltip={false}
          onClick={onClose}
          disabled={busy}
        />
      </div>
    </header>
  );
}

interface GalleryItemFrameBarProps {
  frameMode: boolean;
  itemHasFrames: boolean;
  otherWorkBusy: boolean;
  animationCapture: ReturnType<typeof useAnimationFrameCapture>;
  videoCapture: Omit<ReturnType<typeof useVideoFrameCapture>, "videoRef">;
}

/** Frame scrubber bar rendered below the stage during frame capture. */
export function GalleryItemFrameBar({
  frameMode,
  itemHasFrames,
  otherWorkBusy,
  animationCapture,
  videoCapture,
}: GalleryItemFrameBarProps) {
  if (!frameMode) return null;

  if (itemHasFrames) {
    return (
      <FrameCaptureBar
        min={0}
        max={Math.max(0, animationCapture.frameCount - 1)}
        step={1}
        value={animationCapture.frameIndex}
        ready={animationCapture.ready}
        saving={animationCapture.saving}
        busy={otherWorkBusy}
        currentLabel={formatFrameOrdinal(animationCapture.frameIndex, animationCapture.frameCount)}
        totalLabel={String(animationCapture.frameCount)}
        hint="Frame count loads with the animation."
        onValueChange={animationCapture.setFrameIndex}
        onStepFrame={animationCapture.stepFrame}
        onSave={animationCapture.saveFrame}
      />
    );
  }

  return (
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
  );
}

interface GalleryItemOverlaysProps {
  item: GalleryItem;
  currentFolder: string | undefined;
  discard: ReturnType<typeof useDiscardChanges>;
  renameDiscard: ReturnType<typeof useDiscardChanges>;
  fileActions: ReturnType<typeof useGalleryItemFileActions>;
  onConfirmRename: (name: string) => void;
  revertConfirmOpen: boolean;
  editApplying: boolean;
  onConfirmRevert: () => void;
  onCancelRevert: () => void;
  animationToMp4: ReturnType<typeof useAnimationToMp4>;
  comfyWorkflowOpen: boolean;
  onCloseComfyWorkflow: () => void;
  onGenerateFromWorkflow: ((workflow: EmbeddedGenerateWorkflow) => void) | undefined;
  transfer: ReturnType<typeof useMediaTransfer>;
}

/** Confirmation, rename, delete, transfer, and workflow dialogs owned by `GalleryItemDialog`. */
export function GalleryItemOverlays({
  item,
  currentFolder,
  discard,
  renameDiscard,
  fileActions,
  onConfirmRename,
  revertConfirmOpen,
  editApplying,
  onConfirmRevert,
  onCancelRevert,
  animationToMp4,
  comfyWorkflowOpen,
  onCloseComfyWorkflow,
  onGenerateFromWorkflow,
  transfer,
}: GalleryItemOverlaysProps) {
  const { transferPicker, overwritePrompt, transferring } = transfer;

  return (
    <>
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
          onConfirm={onConfirmRename}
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
          onConfirm={onConfirmRevert}
          onCancel={onCancelRevert}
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
          onClose={onCloseComfyWorkflow}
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
    </>
  );
}
