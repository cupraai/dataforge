import {
  useCallback,
  useEffect,
  useInsertionEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { AUDIO_PITCH_MAX_SEMITONES } from "@/shared/constants";
import { RESTING_EFFECTS, fittedFades } from "@/entities/edit/audioEffects";
import {
  applyVideoEdit,
  cancelVideoEdit,
  fetchVideoAutoAdjust,
  fetchVideoEditState,
  revertVideoEdit,
} from "@/features/editing/video/api/videoEdit";
import {
  ORIGINAL_ASPECT_ID,
  aspectIdForCrop,
  cropAspectRatio,
  type CropRect,
} from "@/shared/geometry/crop";
import { MIN_SCALE, initialSizeIntent, type SizeIntent } from "@/shared/geometry/editSpec";
import {
  draftForDuration,
  draftFromSpec,
  emptyDraft,
  evenTrunc,
  isIdentityEdit,
  outputDimensions,
  outputDuration,
  scaleForLongSide,
  snapTrimEnd,
  snapTrimStart,
  specsEqual,
  toVideoEditSpec,
  trimForLength,
  type VideoEditDraft,
} from "@/features/editing/video/videoEdit";
import { frameDurationFor, frameIndexAt } from "@/shared/geometry/frameGrid";
import { useVideoAudioPreview } from "@/features/editing/video/useVideoAudioPreview";
import { useVideoPreviewPlayback } from "@/features/editing/video/useVideoPreviewPlayback";
import { useColorAdjust, type ColorAdjustControls } from "@/entities/edit/useColorAdjust";
import { useMaskRegions, type MaskRegionControls } from "@/entities/edit/useMaskRegions";
import { hasUsableDuration } from "@/entities/asset/videoFrameCapture";
import { useEditDraftSetters } from "@/features/editing/useEditDraftSetters";
import { useEditSession } from "@/features/editing/useEditSession";
import type {
  AudioEffects,
  AudioLevel,
  GalleryItem,
  SizeFit,
  StyleEffect,
  VideoEditSpec,
  VideoFrameRate,
  VideoProjectFadeCurve,
} from "@/shared/types";
import { formatDurationPrecise } from "@/shared/lib/format";
import { useLatestRef } from "@/shared/hooks/useLatestRef";
import { useChanged } from "@/shared/hooks/useChanged";
import { useStoredStore } from "@/shared/lib/storedStore";
import { previewMuted } from "@/features/editing/video/videoSound";

export interface UseVideoEditOptions {
  item: GalleryItem | undefined;
  /** The primary player is shared with frame capture outside editing. */
  videoRef: RefObject<HTMLVideoElement | null>;
  standbyVideoRef?: RefObject<HTMLVideoElement | null>;
  onEdited?: () => void | Promise<void>;
  /** Owned by the dialog so the mode sticks across next/prev. */
  editMode: boolean;
  setEditMode: (editMode: boolean) => void;
}

export interface VideoEdit extends MaskRegionControls {
  activeMediaRef: RefObject<HTMLVideoElement | null>;
  /** Unsaved work Apply would not take: an Auto measurement. */
  pending: boolean;
  editMode: boolean;
  ready: boolean;
  applying: boolean;
  /** Null when the output length could not be predicted. */
  progress: number | null;
  draft: VideoEditDraft;
  duration: number;
  /** Seconds a source frame occupies; an assumed rate when the probe reported none. */
  frameDuration: number;
  sourceWidth: number;
  sourceHeight: number;
  /** Whether the untouched original has an audio stream; null while unknown. */
  hasAudio: boolean | null;
  hasBackup: boolean;
  dirty: boolean;
  cropActive: boolean;
  aspectId: string;
  aspectRatio: number | null;
  muted: boolean;
  playing: boolean;
  playheadTime: number;
  /** The timeline marker, which playback moves itself rather than through a render. */
  playheadRef: RefObject<HTMLDivElement | null>;
  outputWidth: number;
  outputHeight: number;
  outputSeconds: number;
  preparingPreview: boolean;
  previewError: string | null;
  measuring: boolean;
  previewLimited: boolean;
  setComparing: (comparing: boolean) => void;
  toggleEditMode: () => void;
  exitEditMode: () => void;
  setTrimStart: (seconds: number) => void;
  setTrimEnd: (seconds: number) => void;
  setTrimStartAtPlayhead: () => void;
  setTrimEndAtPlayhead: () => void;
  setTrimLength: (seconds: number) => void;
  resetTrim?: () => void;
  setCrop: (crop: CropRect) => void;
  resetCrop?: () => void;
  setCropActive: (active: boolean) => void;
  selectAspect: (aspectId: string) => void;
  toggleMuted: () => void;
  setSpeed: (speed: number) => void;
  /** null keeps the source's rate. */
  setFrameRate: (frameRate: VideoFrameRate | null) => void;
  setEffect: (effect: StyleEffect | null) => void;
  setScale: (scale: number) => void;
  setLongSide?: (pixels: number) => void;
  setFit?: (fit: SizeFit | null) => void;
  sizeIntent?: SizeIntent | null;
  setVolume: (volume: number) => void;
  setFadeIn: (seconds: number) => void;
  setFadeOut: (seconds: number) => void;
  resetFades: () => void;
  setFadeCurve: (curve: VideoProjectFadeCurve) => void;
  setLevel: (level: AudioLevel) => void;
  setPitch: (semitones: number) => void;
  setAudioEffects: (change: Partial<AudioEffects>) => void;
  resetEq: () => void;
  adjust: ColorAdjustControls;
  seekTo: (seconds: number) => void;
  togglePlay: () => void;
  resetDraft: () => void;
  /** Steps back through the draft's changes since it was loaded or last applied. */
  undoDraft: () => boolean;
  redoDraft: () => boolean;
  canUndo?: boolean;
  canRedo?: boolean;
  apply: () => void;
  cancel: () => void;
  revert: () => void;
  handleLoadedMetadata: (video: HTMLVideoElement) => void;
}

export function useVideoEdit(options: UseVideoEditOptions): VideoEdit {
  const { item, videoRef, standbyVideoRef, editMode, setEditMode } = options;

  const optionsRef = useLatestRef(options);

  const [duration, setDuration] = useState(Number.NaN);
  // Probed server-side: no browser API reports it, and the trim grid is built on it.
  const [sourceFrameRate, setSourceFrameRate] = useState<number | null>(null);
  const [sourceWidth, setSourceWidth] = useState(0);
  const [sourceHeight, setSourceHeight] = useState(0);
  const [hasAudio, setHasAudio] = useState<boolean | null>(null);
  const [comparing, setComparingState] = useState(false);
  const [aspectId, setAspectId] = useState(ORIGINAL_ASPECT_ID);
  const [cropActive, setCropActive] = useState(false);
  // Shared with the viewer's controls; remounts pick it up from the muted effect and
  // handleLoadedMetadata.
  const muted = useStoredStore(previewMuted);

  const durationRef = useLatestRef(duration);
  const frameSeconds = frameDurationFor(sourceFrameRate);
  const frameSecondsRef = useLatestRef(frameSeconds);
  const seededPathRef = useRef<string | null>(null);
  const mutedRef = useLatestRef(muted);
  const sourceRef = useLatestRef({ width: sourceWidth, height: sourceHeight });
  const beforeActionRef = useRef<() => void>(() => {});
  const seedDraftRef = useRef<(spec: VideoEditSpec | null) => void>(() => {});

  const path = item?.file.path;
  // The saved spec has been read for this path; editing before then would apply a draft missing it.
  const [loadedPath, setLoadedPath] = useState<string | null>(null);
  const ready =
    hasUsableDuration(duration) && sourceWidth > 0 && sourceHeight > 0 && loadedPath === path;

  const session = useEditSession<VideoEditDraft, VideoEditSpec>({
    item,
    onEdited: options.onEdited,
    initialDraft: () => emptyDraft(Number.NaN),
    ready,
    progressEvent: "video_edit",
    beforeAction: () => beforeActionRef.current(),
    isIdentity: (currentDraft) => isIdentityEdit(currentDraft, durationRef.current),
    toSpec: (currentDraft) => toVideoEditSpec(currentDraft, durationRef.current),
    specsEqual,
    applyRequest: applyVideoEdit,
    describeApply: (name, currentDraft) =>
      `Edited ${name} - ${formatDurationPrecise(outputDuration(currentDraft))} long.`,
    revertRequest: revertVideoEdit,
    cancelRequest: cancelVideoEdit,
    onSeed: (spec) => seedDraftRef.current(spec),
  });

  const {
    draft,
    setDraft,
    draftRef,
    setSavedSpec,
    applying,
    progress,
    hasBackup,
    setHasBackup,
    applyingRef,
    mountedRef,
  } = session;

  const {
    sizeIntent,
    setSizeIntent,
    resetSizeIntent,
    setMasks,
    setCrop,
    resetCrop,
    selectAspect,
    setEffect,
    setScale,
    setLongSide,
    setFit,
    updateAdjust,
  } = useEditDraftSetters({
    setDraft,
    sourceRef,
    setAspectId,
    setCropActive,
    scaleForLongSide,
  });

  const {
    clearSelection: clearMaskSelection,
    deactivate: deactivateMasks,
    ...maskControls
  } = useMaskRegions(draft.masks, setMasks);

  // Read per frame rather than captured, so a handle dragged mid-playback lands on the next lap.
  const getRange = useCallback(
    () => ({ start: draftRef.current.trimStart, end: draftRef.current.trimEnd }),
    [draftRef],
  );

  const {
    activeMediaRef,
    playing,
    playheadTime,
    playheadRef,
    seekTo,
    togglePlay: playbackTogglePlay,
    syncFrom,
  } = useVideoPreviewPlayback({
    videoRef,
    standbyVideoRef,
    active: editMode,
    itemPath: path,
    duration,
    frameDuration: frameSeconds,
    getRange,
  });

  // Keyed to the video remount; has_backup, applying and cropActive would race.
  const editModeChanged = useChanged(editMode);
  const pathChanged = useChanged(path);
  if (editModeChanged || (pathChanged && editMode)) {
    setDuration(Number.NaN);
    setSourceWidth(0);
    setSourceHeight(0);
    setHasAudio(item?.file.has_audio ?? null);
    setComparingState(false);
    setDraft(emptyDraft(Number.NaN));
    setSourceFrameRate(null);
    setSavedSpec(null);
    setAspectId(ORIGINAL_ASPECT_ID);
    resetSizeIntent();
    clearMaskSelection();
  }
  // Before the seeding effect below, which runs in the same commit.
  useEffect(() => {
    seededPathRef.current = null;
  }, [editMode, path]);

  // Metadata only; the fetch below seeds the draft once this has a duration.
  const handleLoadedMetadata = useCallback(
    (video: HTMLVideoElement) => {
      const previousDuration = durationRef.current;
      setDuration(video.duration);
      setSourceWidth(video.videoWidth);
      setSourceHeight(video.videoHeight);

      if (!hasUsableDuration(video.duration)) return;
      // A later durationchange is still this source. Wiping here throws away trim/crop/speed.
      if (hasUsableDuration(previousDuration)) {
        const nextDuration = video.duration;
        setDraft((current) => draftForDuration(current, previousDuration, nextDuration));
        return;
      }

      setDraft(emptyDraft(video.duration));

      // Sticky mode remounts a fresh `<video autoPlay>` that would start with the muted attribute.
      if (optionsRef.current.editMode) {
        video.muted = mutedRef.current;
        syncFrom(video);
      }
    },
    [durationRef, mutedRef, optionsRef, setDraft, syncFrom],
  );

  const seedDraft = useCallback(
    (spec: VideoEditSpec | null, forDuration: number) => {
      const seeded = draftFromSpec(spec, forDuration);
      setDraft(seeded);
      const src = sourceRef.current;
      setAspectId(aspectIdForCrop(seeded.crop, src));
      const cropped = outputDimensions(src, seeded.crop, 1);
      const output = outputDimensions(src, seeded.crop, seeded.scale, seeded.fit);
      const croppedLong = Math.max(cropped.width, cropped.height);
      const outputLong = Math.max(output.width, output.height);
      const minLong = Math.max(2, evenTrunc(croppedLong * MIN_SCALE));
      setSizeIntent(initialSizeIntent(seeded.scale, seeded.fit, croppedLong, outputLong, minLong));
      clearMaskSelection();
      // Half a frame in: a seek to a boundary can land on either of the frames it divides.
      seekTo(seeded.trimStart + frameSecondsRef.current / 2);
    },
    [clearMaskSelection, frameSecondsRef, seekTo, setDraft, setSizeIntent, sourceRef],
  );

  // Wait for a real duration; keyed on path so a refresh keeps the draft.
  if (!editMode && loadedPath !== null) setLoadedPath(null);
  useEffect(() => {
    if (!editMode) {
      seededPathRef.current = null;
      return;
    }
    // Re-runs once the real duration lands; a source swap resets it to NaN in the same render.
    if (!path || !hasUsableDuration(duration) || seededPathRef.current === path) return;

    seededPathRef.current = path;
    const forPath = path;
    void (async () => {
      try {
        const state = await fetchVideoEditState(forPath);
        if (!mountedRef.current) return;
        if (optionsRef.current.item?.file.path !== forPath) return;
        setHasBackup(state.has_backup);
        setHasAudio(state.has_audio ?? optionsRef.current.item?.file.has_audio ?? null);
        // Through the ref too: seedDraft runs before this state update is visible.
        frameSecondsRef.current = frameDurationFor(state.frame_rate);
        setSourceFrameRate(state.frame_rate ?? null);
        setSavedSpec(state.spec ?? null);
        seedDraft(state.spec ?? null, durationRef.current);
      } catch {
        // Missing spec: open on an empty draft like an unedited file.
      }
      if (mountedRef.current && optionsRef.current.item?.file.path === forPath)
        setLoadedPath(forPath);
    })();
  }, [
    duration,
    durationRef,
    editMode,
    frameSecondsRef,
    mountedRef,
    optionsRef,
    path,
    seedDraft,
    setHasBackup,
    setSavedSpec,
  ]);

  const audioPreview = useVideoAudioPreview({
    editMode,
    path,
    hasAudio,
    ready,
    playing,
    playheadTime,
    muted,
    comparing,
    draft,
    duration,
    activeMediaRef,
    videoRef,
    standbyVideoRef,
    mountedRef,
  });
  const { activateAudio } = audioPreview;

  const togglePlay = useCallback(() => {
    activateAudio();
    playbackTogglePlay();
  }, [activateAudio, playbackTogglePlay]);

  const toggleMuted = useCallback(() => {
    previewMuted.set(!previewMuted.get());
    activateAudio();
  }, [activateAudio]);

  const updateWithFades = useCallback(
    (change: (current: VideoEditDraft) => VideoEditDraft) => {
      setDraft((current) => fittedFades(change(current)));
    },
    [setDraft],
  );

  // Park the playhead inside the kept frame, as the render does.
  const setTrimStart = useCallback(
    (seconds: number) => {
      const frame = frameSecondsRef.current;
      const next = snapTrimStart(seconds, draftRef.current, durationRef.current, frame);
      updateWithFades((current) => ({ ...current, trimStart: next }));
      seekTo(next + frame / 2);
    },
    [draftRef, durationRef, frameSecondsRef, seekTo, updateWithFades],
  );

  const setTrimEnd = useCallback(
    (seconds: number) => {
      const frame = frameSecondsRef.current;
      const next = snapTrimEnd(seconds, draftRef.current, durationRef.current, frame);
      updateWithFades((current) => ({ ...current, trimEnd: next }));
      seekTo(Math.max(draftRef.current.trimStart + frame / 2, next - frame / 2));
    },
    [draftRef, durationRef, frameSecondsRef, seekTo, updateWithFades],
  );

  // The frame on screen becomes the first kept one, or the last: a boundary either side of it.
  const setTrimStartAtPlayhead = useCallback(() => {
    const video = activeMediaRef.current;
    if (!video) return;
    const frame = frameSecondsRef.current;
    setTrimStart(frameIndexAt(video.currentTime, frame) * frame);
  }, [activeMediaRef, frameSecondsRef, setTrimStart]);

  const setTrimEndAtPlayhead = useCallback(() => {
    const video = activeMediaRef.current;
    if (!video) return;
    const frame = frameSecondsRef.current;
    setTrimEnd((frameIndexAt(video.currentTime, frame) + 1) * frame);
  }, [activeMediaRef, frameSecondsRef, setTrimEnd]);

  const setTrimLength = useCallback(
    (seconds: number) => {
      const frame = frameSecondsRef.current;
      const range = trimForLength(seconds, draftRef.current, durationRef.current, frame);
      if (!range) return;
      updateWithFades((current) => ({ ...current, ...range }));
      seekTo(range.trimStart + frame / 2);
    },
    [draftRef, durationRef, frameSecondsRef, seekTo, updateWithFades],
  );

  const setSpeed = useCallback(
    (speed: number) => {
      updateWithFades((current) => ({ ...current, speed }));
    },
    [updateWithFades],
  );

  const setFrameRate = useCallback(
    (frameRate: VideoFrameRate | null) => {
      setDraft((current) => ({ ...current, frameRate }));
    },
    [setDraft],
  );

  const resetTrim = useCallback(() => {
    const full = durationRef.current;
    updateWithFades((current) => ({ ...current, trimStart: 0, trimEnd: full }));
    seekTo(frameSecondsRef.current / 2);
  }, [durationRef, frameSecondsRef, seekTo, updateWithFades]);

  const setVolume = useCallback(
    (volume: number) => {
      setDraft((current) => ({ ...current, volume }));
      activateAudio(volume > 1);
    },
    [activateAudio, setDraft],
  );

  const setFadeIn = useCallback(
    (seconds: number) => {
      updateWithFades((current) => {
        const length = outputDuration(current);
        const fadeIn = Math.min(seconds, length);
        return { ...current, fadeIn, fadeOut: Math.min(current.fadeOut, length - fadeIn) };
      });
      activateAudio(seconds > 0);
    },
    [activateAudio, updateWithFades],
  );

  const setFadeOut = useCallback(
    (seconds: number) => {
      updateWithFades((current) => {
        const length = outputDuration(current);
        const fadeOut = Math.min(seconds, length);
        return { ...current, fadeOut, fadeIn: Math.min(current.fadeIn, length - fadeOut) };
      });
      activateAudio(seconds > 0);
    },
    [activateAudio, updateWithFades],
  );

  const resetFades = useCallback(() => {
    setDraft((current) => ({ ...current, fadeIn: 0, fadeOut: 0 }));
  }, [setDraft]);

  const setFadeCurve = useCallback(
    (fadeCurve: VideoProjectFadeCurve) => {
      setDraft((current) => ({ ...current, fadeCurve }));
      activateAudio(true);
    },
    [activateAudio, setDraft],
  );

  const setLevel = useCallback(
    (level: AudioLevel) => {
      setDraft((current) => ({ ...current, level }));
      activateAudio(level === "normalize");
    },
    [activateAudio, setDraft],
  );

  const setPitch = useCallback(
    (semitones: number) => {
      const clamped = Math.max(
        -AUDIO_PITCH_MAX_SEMITONES,
        Math.min(AUDIO_PITCH_MAX_SEMITONES, Math.round(semitones)),
      );
      setDraft((current) => ({ ...current, pitch: clamped }));
      activateAudio(clamped !== 0);
    },
    [activateAudio, setDraft],
  );

  const setAudioEffects = useCallback(
    (change: Partial<AudioEffects>) => {
      setDraft((current) => ({
        ...current,
        audioEffects: { ...current.audioEffects, ...change },
      }));
      activateAudio(true);
    },
    [activateAudio, setDraft],
  );

  const resetEq = useCallback(() => {
    setDraft((current) => ({
      ...current,
      audioEffects: {
        ...RESTING_EFFECTS,
        noise_reduction: current.audioEffects.noise_reduction,
      },
    }));
  }, [setDraft]);

  const requestSuggestion = useCallback(
    async (mediaPath: string) =>
      (
        await fetchVideoAutoAdjust(
          mediaPath,
          toVideoEditSpec(draftRef.current, durationRef.current),
        )
      ).suggestion,
    [draftRef, durationRef],
  );

  const adjust = useColorAdjust({
    draft,
    update: updateAdjust,
    path,
    name: item?.file.name,
    requestSuggestion,
  });
  const { cancelAuto, setComparing: setAdjustComparing } = adjust;

  const setComparing = useCallback(
    (next: boolean) => {
      setComparingState(next);
      setAdjustComparing(next);
      activateAudio();
    },
    [activateAudio, setAdjustComparing],
  );

  useInsertionEffect(() => {
    beforeActionRef.current = cancelAuto;
    seedDraftRef.current = (spec) => seedDraft(spec, durationRef.current);
  }, [cancelAuto, durationRef, seedDraft]);

  const enterEditMode = useCallback(() => {
    // The element remounts on the mode, and the playback hook re-reads the fresh one.
    videoRef.current?.pause();
    setEditMode(true);
  }, [setEditMode, videoRef]);

  const exitEditMode = useCallback(() => {
    cancelAuto();
    setCropActive(false);
    deactivateMasks();
    setEditMode(false);
  }, [cancelAuto, deactivateMasks, setEditMode]);

  const toggleEditMode = useCallback(() => {
    if (applyingRef.current) return;
    if (editMode) {
      exitEditMode();
      return;
    }
    enterEditMode();
  }, [applyingRef, editMode, enterEditMode, exitEditMode]);

  const { undoDraft: sessionUndo, redoDraft: sessionRedo } = session;
  const undoDraft = useCallback(() => {
    const restored = sessionUndo();
    if (restored) setSizeIntent(null);
    return restored;
  }, [sessionUndo, setSizeIntent]);

  const redoDraft = useCallback(() => {
    const restored = sessionRedo();
    if (restored) setSizeIntent(null);
    return restored;
  }, [sessionRedo, setSizeIntent]);

  const output = outputDimensions(
    { width: sourceWidth, height: sourceHeight },
    draft.crop,
    draft.scale,
    draft.fit,
  );

  return {
    activeMediaRef,
    editMode,
    ready,
    applying,
    progress,
    draft,
    duration,
    frameDuration: frameDurationFor(sourceFrameRate),
    sourceWidth,
    sourceHeight,
    hasAudio,
    hasBackup,
    dirty: session.dirty,
    cropActive,
    ...maskControls,
    aspectId,
    aspectRatio: cropAspectRatio(aspectId, { width: sourceWidth, height: sourceHeight }),
    muted,
    playing,
    playheadTime,
    playheadRef,
    outputWidth: output.width,
    outputHeight: output.height,
    outputSeconds: outputDuration(draft),
    preparingPreview: audioPreview.preparingPreview,
    previewError: audioPreview.previewError,
    measuring: audioPreview.measuring,
    previewLimited: audioPreview.previewLimited,
    setComparing,
    sizeIntent,
    toggleEditMode,
    exitEditMode,
    setTrimStart,
    setTrimEnd,
    setTrimStartAtPlayhead,
    setTrimEndAtPlayhead,
    setTrimLength,
    resetTrim,
    setCrop,
    resetCrop,
    setCropActive,
    selectAspect,
    toggleMuted,
    setSpeed,
    setFrameRate,
    setScale,
    setLongSide,
    setFit,
    setEffect,
    setVolume,
    setFadeIn,
    setFadeOut,
    resetFades,
    setFadeCurve,
    setLevel,
    setPitch,
    setAudioEffects,
    resetEq,
    adjust,
    pending: adjust.autoPending,
    seekTo,
    togglePlay,
    resetDraft: session.resetDraft,
    undoDraft,
    redoDraft,
    canUndo: session.canUndo,
    canRedo: session.canRedo,
    apply: session.apply,
    cancel: session.cancel,
    revert: session.revert,
    handleLoadedMetadata,
  };
}
