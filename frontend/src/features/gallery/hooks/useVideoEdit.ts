import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import {
  applyVideoEdit,
  cancelVideoEdit,
  fetchVideoAutoAdjust,
  fetchVideoEditState,
  revertVideoEdit,
} from "@/features/gallery/api/videoEdit";
import {
  IDENTITY_CROP,
  ORIGINAL_ASPECT_ID,
  aspectIdForCrop,
  cropAspectRatio,
  type CropRect,
} from "@/features/gallery/lib/crop";
import {
  draftForDuration,
  draftFromSpec,
  emptyDraft,
  isIdentityEdit,
  outputDimensions,
  outputDuration,
  snapTrimEnd,
  snapTrimStart,
  specsEqual,
  toVideoEditSpec,
  trimForLength,
  type VideoEditDraft,
} from "@/features/gallery/lib/videoEdit";
import { frameDurationFor, frameIndexAt } from "@/features/gallery/lib/frameGrid";
import { useVideoPreviewPlayback } from "@/features/gallery/hooks/useVideoPreviewPlayback";
import { useColorAdjust, type ColorAdjustControls } from "@/features/gallery/hooks/useColorAdjust";
import { useMaskRegions, type MaskRegionControls } from "@/features/gallery/hooks/useMaskRegions";
import { hasUsableDuration } from "@/features/gallery/lib/videoFrameCapture";
import { useEditRun } from "@/features/gallery/hooks/useEditRun";
import { useEditDraftSetters } from "@/features/gallery/hooks/useEditDraftSetters";
import { useDraftHistory } from "@/features/gallery/hooks/useDraftHistory";
import type {
  GalleryItem,
  SizeFit,
  StyleEffect,
  VideoEditSpec,
  VideoFrameRate,
} from "@/shared/types";
import { formatDurationPrecise } from "@/shared/lib/format";
import { useLatestRef } from "@/shared/hooks/useLatestRef";
import { useChanged } from "@/shared/hooks/useChanged";
import { useStoredStore } from "@/shared/lib/storedStore";
import { previewMuted } from "@/features/gallery/lib/videoSound";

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
  setFit?: (fit: SizeFit | null) => void;
  setVolume: (volume: number) => void;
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
  const [draft, setDraft] = useState<VideoEditDraft>(() => emptyDraft(Number.NaN));
  // Spec (no duration) so it survives the gap between an item swap and the new element reporting one.
  const [savedSpec, setSavedSpec] = useState<VideoEditSpec | null>(null);
  const [aspectId, setAspectId] = useState(ORIGINAL_ASPECT_ID);
  const [cropActive, setCropActive] = useState(false);
  // Shared with the viewer's controls; remounts pick it up from the muted effect and
  // handleLoadedMetadata.
  const muted = useStoredStore(previewMuted);

  const draftRef = useLatestRef(draft);
  const durationRef = useLatestRef(duration);
  const frameSeconds = frameDurationFor(sourceFrameRate);
  const frameSecondsRef = useLatestRef(frameSeconds);
  const seededPathRef = useRef<string | null>(null);
  const mutedRef = useLatestRef(muted);
  const savedSpecRef = useLatestRef(savedSpec);
  const sourceRef = useLatestRef({ width: sourceWidth, height: sourceHeight });

  const { setMasks, setCrop, selectAspect, setEffect, setScale, setFit, updateAdjust } =
    useEditDraftSetters({ setDraft, sourceRef, setAspectId, setCropActive });

  const {
    clearSelection: clearMaskSelection,
    deactivate: deactivateMasks,
    ...maskControls
  } = useMaskRegions(draft.masks, setMasks);

  const path = item?.path;
  // The saved spec has been read for this path; editing before then would apply a draft missing it.
  const [loadedPath, setLoadedPath] = useState<string | null>(null);
  const ready =
    hasUsableDuration(duration) && sourceWidth > 0 && sourceHeight > 0 && loadedPath === path;
  const history = useDraftHistory(draft, setDraft, ready ? (path ?? null) : null, savedSpec);
  const {
    applying,
    progress,
    hasBackup,
    setHasBackup,
    applyingRef,
    mountedRef,
    run: runEdit,
  } = useEditRun({ item, onEdited: options.onEdited, ready, progressEvent: "video_edit" });

  // Read per frame rather than captured, so a handle dragged mid-playback lands on the next lap.
  const getRange = useCallback(
    () => ({ start: draftRef.current.trimStart, end: draftRef.current.trimEnd }),
    [draftRef],
  );

  const { activeMediaRef, playing, playheadTime, playheadRef, seekTo, togglePlay, syncFrom } =
    useVideoPreviewPlayback({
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
  if (editModeChanged || pathChanged) {
    setDuration(Number.NaN);
    setSourceWidth(0);
    setSourceHeight(0);
    setDraft(emptyDraft(Number.NaN));
    setSourceFrameRate(null);
    setSavedSpec(null);
    setAspectId(ORIGINAL_ASPECT_ID);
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
        const duration = video.duration;
        setDraft((current) => draftForDuration(current, previousDuration, duration));
        return;
      }

      setDraft(emptyDraft(video.duration));

      // Sticky mode remounts a fresh `<video autoPlay>` that would start with the muted attribute.
      if (optionsRef.current.editMode) {
        video.muted = mutedRef.current;
        syncFrom(video);
      }
    },
    [durationRef, mutedRef, optionsRef, syncFrom],
  );

  const seedDraft = useCallback(
    (spec: VideoEditSpec | null, forDuration: number) => {
      const seeded = draftFromSpec(spec, forDuration);
      setDraft(seeded);
      setAspectId(aspectIdForCrop(seeded.crop, sourceRef.current));
      clearMaskSelection();
      // Half a frame in: a seek to a boundary can land on either of the frames it divides.
      seekTo(seeded.trimStart + frameSecondsRef.current / 2);
    },
    [clearMaskSelection, frameSecondsRef, seekTo, sourceRef],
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
        if (optionsRef.current.item?.path !== forPath) return;
        setHasBackup(state.has_backup);
        // Through the ref too: seedDraft runs before this state update is visible.
        frameSecondsRef.current = frameDurationFor(state.frame_rate);
        setSourceFrameRate(state.frame_rate ?? null);
        setSavedSpec(state.spec ?? null);
        seedDraft(state.spec ?? null, durationRef.current);
      } catch {
        // Missing spec: open on an empty draft like an unedited file.
      }
      if (mountedRef.current && optionsRef.current.item?.path === forPath) setLoadedPath(forPath);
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
  ]);

  // Preview plays every source frame at the chosen rate; setpts drops frames instead.
  useEffect(() => {
    if (!editMode) return;
    for (const ref of [videoRef, standbyVideoRef]) {
      const video = ref?.current;
      if (!video) continue;
      video.playbackRate = draft.speed;
      // Native media volume cannot amplify; only the rendered output supports a boost.
      video.volume = Math.min(1, Math.max(0, draft.volume));
      video.muted = video === activeMediaRef.current ? muted : true;
    }
  }, [activeMediaRef, draft.speed, draft.volume, editMode, muted, path, standbyVideoRef, videoRef]);

  const toggleMuted = useCallback(() => {
    previewMuted.set(!previewMuted.get());
  }, []);

  // Park the playhead inside the kept frame, as the render does.
  const setTrimStart = useCallback(
    (seconds: number) => {
      const frame = frameSecondsRef.current;
      const next = snapTrimStart(seconds, draftRef.current, durationRef.current, frame);
      setDraft((current) => ({ ...current, trimStart: next }));
      seekTo(next + frame / 2);
    },
    [draftRef, durationRef, frameSecondsRef, seekTo],
  );

  const setTrimEnd = useCallback(
    (seconds: number) => {
      const frame = frameSecondsRef.current;
      const next = snapTrimEnd(seconds, draftRef.current, durationRef.current, frame);
      setDraft((current) => ({ ...current, trimEnd: next }));
      seekTo(Math.max(draftRef.current.trimStart + frame / 2, next - frame / 2));
    },
    [draftRef, durationRef, frameSecondsRef, seekTo],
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
      setDraft((current) => ({ ...current, ...range }));
      seekTo(range.trimStart + frame / 2);
    },
    [draftRef, durationRef, frameSecondsRef, seekTo],
  );

  const setSpeed = useCallback((speed: number) => {
    setDraft((current) => ({ ...current, speed }));
  }, []);

  const setFrameRate = useCallback((frameRate: VideoFrameRate | null) => {
    setDraft((current) => ({ ...current, frameRate }));
  }, []);

  const resetTrim = useCallback(() => {
    const full = durationRef.current;
    setDraft((current) => ({ ...current, trimStart: 0, trimEnd: full }));
    seekTo(frameSecondsRef.current / 2);
  }, [durationRef, frameSecondsRef, seekTo]);

  const resetCrop = useCallback(() => {
    setAspectId(ORIGINAL_ASPECT_ID);
    setDraft((current) => ({ ...current, crop: IDENTITY_CROP }));
  }, []);

  const setVolume = useCallback((volume: number) => {
    setDraft((current) => ({ ...current, volume }));
  }, []);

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
    name: item?.name,
    requestSuggestion,
  });
  const { cancelAuto } = adjust;

  const resetDraft = useCallback(() => {
    cancelAuto();
    seedDraft(savedSpecRef.current, durationRef.current);
  }, [cancelAuto, durationRef, savedSpecRef, seedDraft]);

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

  const revert = useCallback(() => {
    cancelAuto();
    runEdit(
      revertVideoEdit,
      (name) => `Restored the original ${name}.`,
      () => {
        setSavedSpec(null);
        seedDraft(null, durationRef.current);
      },
    );
  }, [cancelAuto, durationRef, runEdit, seedDraft]);

  const apply = useCallback(() => {
    cancelAuto();
    const currentDraft = draftRef.current;
    const currentDuration = durationRef.current;

    // Identity draft restores the backup instead of re-encoding; else only Revert returns to 1x.
    if (isIdentityEdit(currentDraft, currentDuration)) {
      revert();
      return;
    }

    const spec = toVideoEditSpec(currentDraft, currentDuration);
    const seconds = outputDuration(currentDraft);

    runEdit(
      (mediaPath) => applyVideoEdit(mediaPath, spec),
      (name) => `Edited ${name} - ${formatDurationPrecise(seconds)} long.`,
      () => setSavedSpec(spec),
    );
  }, [cancelAuto, draftRef, durationRef, revert, runEdit]);

  const cancel = useCallback(() => {
    const currentItem = optionsRef.current.item;
    if (!currentItem || !applyingRef.current) return;
    void cancelVideoEdit(currentItem.path);
  }, [applyingRef, optionsRef]);

  // Dirty vs disk, not an untouched source: an identity draft after a write means Revert.
  const dirty =
    ready &&
    (savedSpec === null
      ? !isIdentityEdit(draft, duration)
      : !specsEqual(toVideoEditSpec(draft, duration), savedSpec));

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
    hasBackup,
    dirty,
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
    setFit,
    setEffect,
    setVolume,
    adjust,
    pending: adjust.autoPending,
    seekTo,
    togglePlay,
    resetDraft,
    undoDraft: history.undo,
    redoDraft: history.redo,
    canUndo: history.canUndo,
    canRedo: history.canRedo,
    apply,
    cancel,
    revert,
    handleLoadedMetadata,
  };
}
