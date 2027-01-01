import { useRef, useState } from "react";
import { mediaWaveformUrl } from "@/entities/asset/api/media";
import type { FrameCapture } from "@/entities/asset/frameCapture";
import {
  isEditableAudio,
  isEditableImage,
  isEditableVideo,
  isGif,
  isVideo,
  isWebp,
} from "@/entities/asset/model/itemKind";
import { galleryItemMediaUrl, mediaCacheKey } from "@/entities/asset/model/thumbnail";
import { useAnimationFrameCount } from "@/entities/asset/model/useAnimationFrameCount";
import type { AdjustedPicture } from "@/entities/edit/adjustedPicture";
import type { GalleryItemOpenIntent } from "@/entities/navigation/viewerStore";
import { audioOriginalWaveformUrl } from "@/features/editing/audio/api/audioEdit";
import { useAudioEdit } from "@/features/editing/audio/useAudioEdit";
import { imageOriginalUrl } from "@/features/editing/image/api/imageEdit";
import { fillPreviewUrl } from "@/features/editing/image/imageFill";
import { useImageEdit } from "@/features/editing/image/useImageEdit";
import { videoOriginalUrl } from "@/features/editing/video/api/videoEdit";
import { useVideoEdit } from "@/features/editing/video/useVideoEdit";
import { useAnimationFrameCapture } from "@/features/viewer/useAnimationFrameCapture";
import { useAnimationToMp4 } from "@/features/viewer/useAnimationToMp4";
import { useVideoFrameCapture } from "@/features/viewer/useVideoFrameCapture";
import { useChanged } from "@/shared/hooks/useChanged";
import { useMediaPlaybackProblem } from "@/shared/hooks/useMediaPlaybackProblem";
import type { GalleryItem } from "@/shared/types";

/** The edited sound's waveform resolution in pixels. */
const AUDIO_STAGE_WAVEFORM_WIDTH = 1200;
const AUDIO_STAGE_WAVEFORM_HEIGHT = 240;
const VIDEO_TIMELINE_WAVEFORM_HEIGHT = 96;

interface UseGalleryItemEditingOptions {
  item: GalleryItem | undefined;
  openIntent: GalleryItemOpenIntent | null;
  currentFolder: string | undefined;
  onCopied: (() => void | Promise<void>) | undefined;
}

/** Coordinates media kind checks, playback, frame capture, and image/video/audio edit sessions. */
export function useGalleryItemEditing({
  item,
  openIntent,
  currentFolder,
  onCopied,
}: UseGalleryItemEditingOptions) {
  const [frameMode, setFrameMode] = useState(openIntent?.mode === "frame");
  const [editMode, setEditMode] = useState(openIntent?.mode === "edit");
  const [comparingOriginal, setComparingOriginal] = useState(false);
  const [revertConfirmOpen, setRevertConfirmOpen] = useState(false);
  const [videoPicture, setVideoPicture] = useState<AdjustedPicture | null>(null);

  const itemIsGif = item ? isGif(item) : false;
  const itemIsWebp = item ? isWebp(item) : false;
  const itemIsVideo = item ? isVideo(item) : false;
  const itemHasFrames = itemIsGif || itemIsWebp;
  const animationFrameCount = useAnimationFrameCount(item?.file, itemHasFrames);
  const webpUncounted = itemIsWebp && animationFrameCount === undefined;
  const itemIsAnimated = itemIsGif || (itemIsWebp && (animationFrameCount ?? 0) > 1);
  const canEditImageItem = item ? isEditableImage(item) && !itemIsAnimated : false;
  const canEditVideoItem = item ? isEditableVideo(item) : false;
  const canEditAudioItem = item ? isEditableAudio(item) : false;
  const canCaptureFrame = (itemIsVideo || itemIsAnimated) && Boolean(currentFolder);

  const videoSrc =
    item && itemIsVideo
      ? editMode
        ? videoOriginalUrl(item.file.path)
        : galleryItemMediaUrl(item.file)
      : undefined;

  const { videoRef, ...videoCapture } = useVideoFrameCapture({
    item,
    folderPath: currentFolder,
    onSaved: onCopied,
    frameMode,
    setFrameMode,
  });
  const playback = useMediaPlaybackProblem(videoSrc, videoRef);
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
  const imageEdit = useImageEdit({ item, onEdited: onCopied, editMode, setEditMode });
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioEdit = useAudioEdit({ item, audioRef, onEdited: onCopied, editMode, setEditMode });
  const animationToMp4 = useAnimationToMp4({ item, onConverted: onCopied });

  const editApplying = videoEdit.applying || imageEdit.applying || audioEdit.applying;
  const activeEdit = canEditVideoItem ? videoEdit : canEditAudioItem ? audioEdit : imageEdit;
  const unsavedEdits = editMode && (activeEdit.dirty || activeEdit.pending);
  const editing = editMode && (canEditVideoItem || canEditImageItem || canEditAudioItem);
  const editExpanded = editing || frameCapture.frameMode;
  const editKind = canEditVideoItem
    ? ("video" as const)
    : canEditAudioItem
      ? ("audio" as const)
      : canEditImageItem
        ? ("image" as const)
        : null;

  const itemPathChanged = useChanged(item?.file.path);
  const editModeChanged = useChanged(editMode);
  if ((itemPathChanged || editModeChanged) && comparingOriginal) setComparingOriginal(false);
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
    (!item || (!canEditVideoItem && !canEditImageItem && !canEditAudioItem))
  ) {
    setEditMode(false);
    setRevertConfirmOpen(false);
  }

  const applyEditFromKeys = () => {
    if (activeEdit.ready && !activeEdit.applying && activeEdit.dirty && !activeEdit.pending) {
      activeEdit.apply();
    }
  };

  const audioStageWaveform =
    item && canEditAudioItem && audioEdit.ready
      ? audioOriginalWaveformUrl(
          item.file.path,
          audioEdit.duration,
          AUDIO_STAGE_WAVEFORM_WIDTH,
          AUDIO_STAGE_WAVEFORM_HEIGHT,
          `${mediaCacheKey(item.file.modified_at, item.file.size) ?? ""}-${audioEdit.hasBackup ? 1 : 0}`,
        )
      : undefined;

  const videoStageWaveform =
    item && canEditVideoItem && videoEdit.ready && videoEdit.hasAudio === true
      ? mediaWaveformUrl(
          item.file.path,
          videoEdit.duration,
          AUDIO_STAGE_WAVEFORM_WIDTH,
          VIDEO_TIMELINE_WAVEFORM_HEIGHT,
          `${mediaCacheKey(item.file.modified_at, item.file.size) ?? ""}-${videoEdit.hasBackup ? 1 : 0}`,
          { original: true, combined: true },
        )
      : undefined;

  const imageSampleSrc =
    item && canEditImageItem && editing
      ? imageEdit.fill.previewIds.length > 0
        ? fillPreviewUrl(item.file.path, imageEdit.fill.previewIds)
        : imageOriginalUrl(item.file.path)
      : undefined;

  return {
    frameMode,
    setFrameMode,
    editMode,
    setEditMode,
    comparingOriginal,
    setComparingOriginal,
    revertConfirmOpen,
    setRevertConfirmOpen,
    videoPicture,
    setVideoPicture,
    itemHasFrames,
    itemIsAnimated,
    canEditImageItem,
    canEditVideoItem,
    canEditAudioItem,
    canCaptureFrame,
    editKind,
    videoSrc,
    playback,
    videoRef,
    standbyVideoRef,
    audioRef,
    videoCapture,
    animationCapture,
    frameCapture,
    videoEdit,
    imageEdit,
    audioEdit,
    animationToMp4,
    activeEdit,
    editApplying,
    editing,
    editExpanded,
    unsavedEdits,
    audioStageWaveform,
    videoStageWaveform,
    imageSampleSrc,
    applyEditFromKeys,
  };
}
