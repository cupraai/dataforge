import { useCallback, useRef, useState, type RefObject } from "react";
import type { FrameCapture } from "@/entities/asset/frameCapture";
import { JPEG_QUALITY } from "@/entities/asset/frameCapture";
import { importFrame } from "@/features/viewer/importFrame";
import {
  clampFrameTime,
  FRAME_STEP_SECONDS,
  frameIndexAt,
  hasUsableDuration,
  lastFrameIndex,
  snapFrameTime,
  stepFrameTime,
  videoFrameTargetName,
} from "@/entities/asset/videoFrameCapture";
import { encodeVideoFrame, seekVideoTo } from "@/features/viewer/videoFrameEncode";
import { formatApiError } from "@/shared/api/http";
import { useNotify } from "@/shared/notifications/notifications";
import type { GalleryItem } from "@/shared/types";
import { useLatestRef } from "@/shared/hooks/useLatestRef";
import { useChanged } from "@/shared/hooks/useChanged";
import { useMountedRef } from "@/shared/hooks/useMountedRef";

export interface UseVideoFrameCaptureOptions {
  item: GalleryItem | undefined;
  folderPath: string | undefined;
  onSaved?: () => void | Promise<void>;
  /** Owned by the dialog so mode sticks across next/prev between videos and GIFs. */
  frameMode: boolean;
  setFrameMode: (frameMode: boolean) => void;
}

export interface VideoFrameCapture extends FrameCapture {
  videoRef: RefObject<HTMLVideoElement | null>;
  duration: number;
  /**
   * The slider scrubs whole frame indices: with a fractional step (1/30 s) Chromium's decimal
   * step math rounds some maxima one step down, so the knob never reached the last frame.
   */
  sliderMax: number;
  sliderFrame: number;
  /** Presented frame time where known, otherwise the slider's time. */
  displayTime: number;
  setSliderFrame: (frame: number) => void;
  handleLoadedMetadata: (video: HTMLVideoElement) => void;
}

/** Client-side encode: a server seek to the same timestamp can land on a different frame. */
export function useVideoFrameCapture(options: UseVideoFrameCaptureOptions): VideoFrameCapture {
  const notify = useNotify();
  const { item, frameMode, setFrameMode } = options;

  // Ref so callbacks stay dependency-free; a save outliving a swap keeps its starting values.
  const optionsRef = useLatestRef(options);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const mountedRef = useMountedRef();

  const [duration, setDuration] = useState(Number.NaN);
  const [sliderTime, setSliderTimeState] = useState(0);
  // Decoder landing; kept apart from sliderTime so it never fights the controlled input mid-drag.
  const [presentedTime, setPresentedTime] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);

  const savingRef = useRef(false);
  const durationRef = useLatestRef(duration);
  const sliderTimeRef = useLatestRef(sliderTime);

  const ready = hasUsableDuration(duration);
  const displayTime = presentedTime ?? sliderTime;

  // Scrubber only; a save in flight against the previous item must run its own finally.
  if (useChanged(item?.file.path)) {
    setDuration(Number.NaN);
    setSliderTimeState(0);
    setPresentedTime(null);
  }

  const setSliderTime = useCallback(
    (time: number) => {
      const next = clampFrameTime(time, durationRef.current);
      setSliderTimeState(next);
      setPresentedTime(null);

      const video = videoRef.current;
      if (video) {
        video.currentTime = next;
      }
    },
    [durationRef],
  );

  const setSliderFrame = useCallback(
    (frame: number) => setSliderTime(frame * FRAME_STEP_SECONDS),
    [setSliderTime],
  );

  const stepFrame = useCallback(
    (direction: -1 | 1) => {
      setSliderTime(stepFrameTime(displayTime, direction, durationRef.current));
    },
    [displayTime, durationRef, setSliderTime],
  );

  const seedFromVideo = useCallback((video: HTMLVideoElement) => {
    video.pause();
    const seeded = clampFrameTime(snapFrameTime(video.currentTime), video.duration);
    setSliderTimeState(seeded);
    setPresentedTime(video.currentTime);
  }, []);

  const handleLoadedMetadata = useCallback(
    (video: HTMLVideoElement) => {
      setDuration(video.duration);
      // Sticky capture remounts a new <video autoPlay>; pause and seed so playback stays off.
      if (optionsRef.current.frameMode) {
        seedFromVideo(video);
      }
    },
    [optionsRef, seedFromVideo],
  );

  const enterFrameMode = useCallback(() => {
    const video = videoRef.current;
    if (video) {
      seedFromVideo(video);
    }
    setFrameMode(true);
  }, [seedFromVideo, setFrameMode]);

  const exitFrameMode = useCallback(() => {
    setFrameMode(false);
  }, [setFrameMode]);

  const toggleFrameMode = useCallback(() => {
    if (savingRef.current) return;
    if (frameMode) {
      exitFrameMode();
      return;
    }
    enterFrameMode();
  }, [enterFrameMode, exitFrameMode, frameMode]);

  const saveFrame = useCallback(() => {
    // Ref guard: a double click lands before saving has re-rendered the button disabled.
    if (savingRef.current) return;

    const video = videoRef.current;
    const { item: currentItem, folderPath: destination, onSaved } = optionsRef.current;
    if (!video || !currentItem || !destination) return;

    // Snapshotted so an item swap mid-upload cannot retarget the write.
    const sourcePath = currentItem.file.path;
    const targetTime = clampFrameTime(sliderTimeRef.current, durationRef.current);
    // Named from the requested time so a failure before the seek still has a filename.
    let target = videoFrameTargetName(sourcePath, targetTime);

    savingRef.current = true;
    setSaving(true);

    void (async () => {
      try {
        video.pause();
        const presented = await seekVideoTo(video, targetTime);
        if (mountedRef.current) setPresentedTime(presented);
        target = videoFrameTargetName(sourcePath, presented);

        const blob = await encodeVideoFrame(video, JPEG_QUALITY);
        if (await importFrame(destination, blob, target, notify)) await onSaved?.();
      } catch (error) {
        // Unguarded by mountedRef: the store outlives this dialog, so a finish after close reports.
        notify({
          variant: "danger",
          message: `Could not save ${target}: ${formatApiError(error)}`,
        });
      } finally {
        savingRef.current = false;
        if (mountedRef.current) setSaving(false);
      }
    })();
  }, [durationRef, mountedRef, notify, optionsRef, sliderTimeRef]);

  return {
    videoRef,
    frameMode,
    ready,
    duration,
    sliderMax: lastFrameIndex(duration),
    sliderFrame: frameIndexAt(sliderTime),
    displayTime,
    saving,
    toggleFrameMode,
    exitFrameMode,
    setSliderFrame,
    stepFrame,
    handleLoadedMetadata,
    saveFrame,
  };
}
