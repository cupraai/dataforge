import type { CSSProperties, ReactNode, RefObject } from "react";
import { isVideo } from "@/entities/asset/model/itemKind";
import { galleryItemWaveformUrl, mediaCacheKey } from "@/entities/asset/model/thumbnail";
import type { IdeogramBox, IdeogramBoxBounds } from "@/entities/caption/ideogramCaption";
import type { AdjustedPicture } from "@/entities/edit/adjustedPicture";
import { CropOverlay } from "@/entities/edit/ui/CropOverlay";
import { IdeogramBoxOverlay } from "@/features/captions/IdeogramBoxOverlay";
import { AdjustCanvas } from "@/features/editing/AdjustCanvas";
import { AudioEditPanel } from "@/features/editing/audio/AudioEditPanel";
import type { useAudioEdit } from "@/features/editing/audio/useAudioEdit";
import { ImageEditPanel } from "@/features/editing/image/ImageEditPanel";
import { ImageEditStage } from "@/features/editing/image/ImageEditStage";
import type { useImageEdit } from "@/features/editing/image/useImageEdit";
import { MaskOverlay } from "@/features/editing/MaskOverlay";
import { videoOriginalUrl } from "@/features/editing/video/api/videoEdit";
import { VideoEditPanel } from "@/features/editing/video/VideoEditPanel";
import type { useVideoEdit } from "@/features/editing/video/useVideoEdit";
import { evenTrunc } from "@/features/editing/video/videoEdit";
import { applyRememberedSound, rememberSound } from "@/features/editing/video/videoSound";
import { MediaStage, type MediaStageClasses } from "@/features/viewer/MediaStage";
import type { useMediaPlaybackProblem } from "@/shared/hooks/useMediaPlaybackProblem";
import { classNames } from "@/shared/lib/classNames";
import { canTranscodeAway } from "@/shared/lib/mediaProblems";
import type { GalleryItem } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { MediaProblemNotice } from "@/shared/ui/MediaProblemNotice";
import { Tooltip } from "@/shared/ui/Tooltip";

const DIALOG_MEDIA_CLASSES: MediaStageClasses = {
  audioRoot: "gallery-item-dialog__audio",
  waveform: "gallery-item-dialog__waveform",
  audioPlayer: "gallery-item-dialog__audio-player",
  videoRoot: "gallery-item-dialog__video-backdrop",
  video: "gallery-item-dialog__video",
  imageZoom: "gallery-item-dialog__media-wrap",
  image: "gallery-item-dialog__img",
};

interface GalleryItemStageProps {
  stageRef: RefObject<HTMLDivElement | null>;
  item: GalleryItem;
  editing: boolean;
  editMode: boolean;
  isFocusView: boolean;
  busy: boolean;
  leaving: boolean;
  childOverlayOpen: boolean;
  suspended: boolean;
  comparingOriginal: boolean;
  resolution: { width: number; height: number } | undefined;
  videoRef: RefObject<HTMLVideoElement | null>;
  standbyVideoRef: RefObject<HTMLVideoElement | null>;
  videoSrc: string | undefined;
  playback: ReturnType<typeof useMediaPlaybackProblem>;
  canEditVideoItem: boolean;
  canEditImageItem: boolean;
  frameMode: boolean;
  convertingToPlayable: boolean;
  onConvertToPlayable: () => void;
  onRecordResolution: (width: number, height: number, path: string) => void;
  onRecordVideoDuration: (duration: number, path: string) => void;
  onVideoCaptureMetadata: (video: HTMLVideoElement) => void;
  videoEdit: ReturnType<typeof useVideoEdit>;
  videoPicture: AdjustedPicture | null;
  onVideoPictureChange: (picture: AdjustedPicture | null) => void;
  imageEdit: ReturnType<typeof useImageEdit>;
  animationPreviewUrl: string | undefined;
  captionBoxes: readonly IdeogramBox[];
  activeBox: number | null;
  hotBox: number | null;
  onHotBoxChange: (index: number | null) => void;
  onActiveElementChange: (index: number | null) => void;
  captionLocked: boolean;
  onBoxChange: (index: number, bounds: IdeogramBoxBounds) => void;
}

/** Main stage wrapping `MediaStage` with viewer and editor overlays. */
export function GalleryItemStage({
  stageRef,
  item,
  editing,
  editMode,
  isFocusView,
  busy,
  leaving,
  childOverlayOpen,
  suspended,
  comparingOriginal,
  resolution,
  videoRef,
  standbyVideoRef,
  videoSrc,
  playback,
  canEditVideoItem,
  canEditImageItem,
  frameMode,
  convertingToPlayable,
  onConvertToPlayable,
  onRecordResolution,
  onRecordVideoDuration,
  onVideoCaptureMetadata,
  videoEdit,
  videoPicture,
  onVideoPictureChange,
  imageEdit,
  animationPreviewUrl,
  captionBoxes,
  activeBox,
  hotBox,
  onHotBoxChange,
  onActiveElementChange,
  captionLocked,
  onBoxChange,
}: GalleryItemStageProps) {
  const itemIsVideo = isVideo(item);
  const videoExtras = itemIsVideo ? (
    <>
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
                <Button size="xs" onClick={onConvertToPlayable} disabled={busy}>
                  {convertingToPlayable ? "Converting..." : "Convert to H.264"}
                </Button>
              </Tooltip>
            ) : undefined
          }
        />
      )}
    </>
  ) : undefined;

  return (
    <div
      ref={stageRef}
      className={classNames(
        "gallery-item-dialog__stage",
        editing && "gallery-item-dialog__stage--editing gallery-item-dialog__stage--editor",
        isFocusView && "gallery-item-dialog__stage--focus",
      )}
    >
      {editMode && canEditImageItem ? (
        <ImageEditStage
          edit={imageEdit}
          path={item.file.path}
          alt={item.file.name}
          disabled={busy}
          comparing={comparingOriginal}
        />
      ) : (
        <MediaStage
          item={item}
          imageSrc={animationPreviewUrl}
          imageKey={animationPreviewUrl ? `${item.file.path}#frame` : item.file.path}
          zoomKeys={!childOverlayOpen && !suspended && !busy}
          classes={DIALOG_MEDIA_CLASSES}
          onResolution={onRecordResolution}
          video={{
            key: `${editMode ? `${item.file.path}#original` : item.file.path}#${playback.retryKey}`,
            ref: videoRef,
            src: videoSrc,
            style: {
              opacity: !editMode || videoEdit.activeMediaRef !== standbyVideoRef ? 1 : 0,
            },
            ariaHidden: editMode && videoEdit.activeMediaRef === standbyVideoRef,
            controls: !frameMode && !editMode,
            loop: !editMode && !frameMode,
            mediaProps: playback.mediaProps,
            wrapperStyle: resolution
              ? ({ "--video-aspect": resolution.width / resolution.height } as CSSProperties)
              : undefined,
            onLoadedMetadata: (event) => {
              const video = event.currentTarget;
              playback.noteMetadata(video);
              onRecordVideoDuration(video.duration, item.file.path);
              onVideoCaptureMetadata(video);
              if (!editMode) applyRememberedSound(video);
              if (editMode) videoEdit.handleLoadedMetadata(video);
            },
            onVolumeChange: (event) => {
              if (!editMode) rememberSound(event.currentTarget);
            },
            onDurationChange: (event) => {
              onRecordVideoDuration(event.currentTarget.duration, item.file.path);
              onVideoCaptureMetadata(event.currentTarget);
              if (editMode) videoEdit.handleLoadedMetadata(event.currentTarget);
            },
            extras: videoExtras,
          }}
        >
          {captionBoxes.length > 0 && (
            <IdeogramBoxOverlay
              boxes={captionBoxes}
              activeIndex={activeBox}
              hotIndex={hotBox}
              onHotChange={onHotBoxChange}
              onSelect={onActiveElementChange}
              onBoxChange={!leaving && !busy && !captionLocked ? onBoxChange : undefined}
            />
          )}
        </MediaStage>
      )}
      {itemIsVideo && editMode && canEditVideoItem && (
        <AdjustCanvas
          key={item.file.path}
          mediaRef={videoEdit.activeMediaRef}
          sourceWidth={videoEdit.sourceWidth}
          sourceHeight={videoEdit.sourceHeight}
          crop={videoEdit.draft.crop}
          scale={videoEdit.draft.scale}
          effect={videoEdit.draft.effect}
          controls={videoEdit.adjust}
          onPictureChange={onVideoPictureChange}
        />
      )}
      {itemIsVideo &&
        editMode &&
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
      {itemIsVideo && editMode && !comparingOriginal && videoEdit.cropActive && (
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
    </div>
  );
}

interface GalleryItemEditorPanelsProps {
  item: GalleryItem;
  editing: boolean;
  canEditVideoItem: boolean;
  canEditAudioItem: boolean;
  canEditImageItem: boolean;
  otherWorkBusy: boolean;
  stage: ReactNode;
  videoEdit: ReturnType<typeof useVideoEdit>;
  audioEdit: ReturnType<typeof useAudioEdit>;
  imageEdit: ReturnType<typeof useImageEdit>;
  audioRef: RefObject<HTMLAudioElement | null>;
  audioStageWaveform: string | undefined;
  videoStageWaveform: string | undefined;
  imageSampleSrc: string | undefined;
  comparingOriginal: boolean;
  onCompareChange: (comparing: boolean) => void;
  onClose: () => void;
  onSaveFrame: (() => void) | undefined;
  savingFrame: boolean;
  onRevertRequested: () => void;
}

/** Active video, audio, or image edit workspace panel for `GalleryItemDialog`. */
export function GalleryItemEditorPanels({
  item,
  editing,
  canEditVideoItem,
  canEditAudioItem,
  canEditImageItem,
  otherWorkBusy,
  stage,
  videoEdit,
  audioEdit,
  imageEdit,
  audioRef,
  audioStageWaveform,
  videoStageWaveform,
  imageSampleSrc,
  comparingOriginal,
  onCompareChange,
  onClose,
  onSaveFrame,
  savingFrame,
  onRevertRequested,
}: GalleryItemEditorPanelsProps) {
  if (!editing) return null;

  if (canEditVideoItem) {
    return (
      <VideoEditPanel
        edit={videoEdit}
        busy={otherWorkBusy}
        fileName={item.file.name}
        stage={stage}
        frames={
          videoEdit.sourceWidth > 0 && videoEdit.sourceHeight > 0
            ? {
                path: item.file.path,
                version: mediaCacheKey(item.file.modified_at, item.file.size) ?? "",
                aspect: videoEdit.sourceWidth / videoEdit.sourceHeight,
              }
            : undefined
        }
        waveformUrl={videoStageWaveform}
        comparing={comparingOriginal}
        onCompareChange={onCompareChange}
        onClose={onClose}
        onSaveFrame={onSaveFrame}
        savingFrame={savingFrame}
        onRevertRequested={onRevertRequested}
      />
    );
  }

  if (canEditAudioItem) {
    return (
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
        onClose={onClose}
        onRevertRequested={onRevertRequested}
      />
    );
  }

  if (canEditImageItem) {
    return (
      <ImageEditPanel
        edit={imageEdit}
        busy={otherWorkBusy}
        fileName={item.file.name}
        sampleSrc={imageSampleSrc}
        stage={stage}
        comparing={comparingOriginal}
        onCompareChange={onCompareChange}
        onClose={onClose}
        onRevertRequested={onRevertRequested}
      />
    );
  }

  return null;
}
