import { useCallback, useEffect, useInsertionEffect, useRef, useState } from "react";
import {
  applyImageEdit,
  fetchImageAutoAdjust,
  fetchImageEditState,
  revertImageEdit,
} from "@/features/editing/image/api/imageEdit";
import {
  ORIGINAL_ASPECT_ID,
  aspectIdForCrop,
  cropAspectRatio,
  type CropRect,
  type Orientation,
} from "@/shared/geometry/crop";
import { MIN_SCALE, initialSizeIntent, type SizeIntent } from "@/shared/geometry/editSpec";
import { useColorAdjust, type ColorAdjustControls } from "@/entities/edit/useColorAdjust";
import { useImageFill, type ImageFillControls } from "@/features/editing/image/useImageFill";
import { useMaskRegions, type MaskRegionControls } from "@/entities/edit/useMaskRegions";
import {
  draftFromSpec,
  emptyDraft,
  isIdentityEdit,
  orientationOf,
  outputDimensions,
  rotateBy,
  scaleForLongSide,
  specsEqual,
  swapsAxes,
  toImageEditSpec,
  type ImageEditDraft,
} from "@/features/editing/image/imageEdit";
import { useEditDraftSetters } from "@/features/editing/useEditDraftSetters";
import { useEditSession } from "@/features/editing/useEditSession";
import type { GalleryItem, StyleEffect, ImageEditSpec, ImageFill, SizeFit } from "@/shared/types";
import { useLatestRef } from "@/shared/hooks/useLatestRef";
import { useChanged } from "@/shared/hooks/useChanged";
import { formatDimensions } from "@/shared/lib/format";

export interface UseImageEditOptions {
  item: GalleryItem | undefined;
  onEdited?: () => void | Promise<void>;
  /** Owned by the dialog so the mode sticks across next/prev. */
  editMode: boolean;
  setEditMode: (editMode: boolean) => void;
}

export interface ImageEdit extends MaskRegionControls {
  editMode: boolean;
  ready: boolean;
  applying: boolean;
  draft: ImageEditDraft;
  sourceWidth: number;
  sourceHeight: number;
  hasBackup: boolean;
  dirty: boolean;
  cropActive: boolean;
  aspectId: string;
  aspectRatio: number | null;
  orientation: Orientation;
  outputWidth: number;
  outputHeight: number;
  toggleEditMode: () => void;
  exitEditMode: () => void;
  setCrop: (crop: CropRect) => void;
  setCropActive: (active: boolean) => void;
  selectAspect: (aspectId: string) => void;
  rotateClockwise: () => void;
  rotateCounterClockwise: () => void;
  toggleMirrorH: () => void;
  toggleMirrorV: () => void;
  resetRotateAndFlip?: () => void;
  resetCrop?: () => void;
  setEffect: (effect: StyleEffect | null) => void;
  setScale: (scale: number) => void;
  setLongSide?: (pixels: number) => void;
  setFit?: (fit: SizeFit | null) => void;
  sizeIntent?: SizeIntent | null;
  adjust: ColorAdjustControls;
  fill: ImageFillControls;
  fillActive: boolean;
  setFillActive: (active: boolean) => void;
  /** Drops the newest kept fill; earlier ones cannot go without the ones built on them. */
  undoFill: () => void;
  clearFills?: () => void;
  /** Unsaved work Apply would not take: an Auto measurement, a fill run or an undecided result. */
  pending: boolean;
  resetDraft: () => void;
  /** Steps back through the draft's changes since it was loaded or last applied. */
  undoDraft: () => boolean;
  redoDraft: () => boolean;
  canUndo?: boolean;
  canRedo?: boolean;
  apply: () => void;
  revert: () => void;
  handleLoad: (image: HTMLImageElement) => void;
}

export function useImageEdit(options: UseImageEditOptions): ImageEdit {
  const { item, editMode, setEditMode } = options;

  const [sourceWidth, setSourceWidth] = useState(0);
  const [sourceHeight, setSourceHeight] = useState(0);
  const [aspectId, setAspectId] = useState(ORIGINAL_ASPECT_ID);
  const [cropActive, setCropActive] = useState(false);
  const [fillActive, setFillActive] = useState(false);
  // The saved spec has been read; editing before then would apply a draft missing it.
  const [stateLoaded, setStateLoaded] = useState(false);

  const sourceRef = useLatestRef({ width: sourceWidth, height: sourceHeight });
  const beforeActionRef = useRef<(action: "apply" | "revert" | "reset") => void>(() => {});
  const canApplyRef = useRef<() => boolean>(() => true);
  const seedDraftRef = useRef<(spec: ImageEditSpec | null) => void>(() => {});

  const path = item?.file.path;
  const sized = sourceWidth > 0 && sourceHeight > 0;
  const ready = sized && stateLoaded;

  const session = useEditSession<ImageEditDraft, ImageEditSpec>({
    item,
    onEdited: options.onEdited,
    initialDraft: emptyDraft,
    ready,
    beforeAction: (action) => beforeActionRef.current(action),
    canApply: () => canApplyRef.current(),
    isIdentity: isIdentityEdit,
    toSpec: toImageEditSpec,
    specsEqual,
    applyRequest: applyImageEdit,
    describeApply: (name, currentDraft) => {
      const size = outputDimensions(
        sourceRef.current,
        currentDraft.crop,
        currentDraft.rotate,
        currentDraft.scale,
        currentDraft.fit,
      );
      return `Edited ${name} - ${formatDimensions(size.width, size.height)}.`;
    },
    revertRequest: revertImageEdit,
    onSeed: (spec) => seedDraftRef.current(spec),
  });

  const {
    draft,
    setDraft,
    draftRef,
    setSavedSpec,
    applying,
    hasBackup,
    setHasBackup,
    applyingRef,
    mountedRef,
  } = session;
  const turnedRef = useLatestRef(swapsAxes(draft.rotate));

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
    turnedRef,
    setAspectId,
    setCropActive,
    scaleForLongSide,
  });

  const {
    clearSelection: clearMaskSelection,
    deactivate: deactivateMasks,
    ...maskControls
  } = useMaskRegions(draft.masks, setMasks);

  // Keyed on path alone; has_backup, applying and cropActive would race paging.
  // Skip allocating fresh resting state while browsing outside edit mode.
  const imagePathChanged = useChanged(path);
  if (
    imagePathChanged &&
    (editMode || sourceWidth > 0 || sourceHeight > 0 || stateLoaded || !isIdentityEdit(draft))
  ) {
    setSourceWidth(0);
    setSourceHeight(0);
    setDraft(emptyDraft());
    setSavedSpec(null);
    setStateLoaded(false);
    setAspectId(ORIGINAL_ASPECT_ID);
    resetSizeIntent();
    clearMaskSelection();
  }

  const handleLoad = useCallback((image: HTMLImageElement) => {
    setSourceWidth(image.naturalWidth);
    setSourceHeight(image.naturalHeight);
  }, []);

  const seedDraft = useCallback(
    (spec: ImageEditSpec | null) => {
      const seeded = draftFromSpec(spec);
      setDraft(seeded);
      const src = sourceRef.current;
      setAspectId(aspectIdForCrop(seeded.crop, src, swapsAxes(seeded.rotate)));
      const cropped = outputDimensions(src, seeded.crop, seeded.rotate, 1);
      const output = outputDimensions(src, seeded.crop, seeded.rotate, seeded.scale, seeded.fit);
      const croppedLong = Math.max(cropped.width, cropped.height);
      const outputLong = Math.max(output.width, output.height);
      const minLong = Math.max(1, Math.round(croppedLong * MIN_SCALE));
      setSizeIntent(initialSizeIntent(seeded.scale, seeded.fit, croppedLong, outputLong, minLong));
      clearMaskSelection();
    },
    [clearMaskSelection, setDraft, setSizeIntent, sourceRef],
  );

  // Wait for a real size; keyed on path so a refresh keeps the draft.
  const loadPath = editMode && sized ? path : undefined;
  if (useChanged(loadPath) && loadPath) setStateLoaded(false);
  useEffect(() => {
    if (!editMode || !path || !sized) return;

    let cancelled = false;
    void (async () => {
      try {
        const state = await fetchImageEditState(path);
        if (cancelled || !mountedRef.current) return;
        setHasBackup(state.has_backup);
        setSavedSpec(state.spec ?? null);
        seedDraft(state.spec ?? null);
      } catch {
        // Missing spec: open on an empty draft like an unedited file.
      }
      if (!cancelled && mountedRef.current) setStateLoaded(true);
    })();

    return () => {
      cancelled = true;
    };
  }, [editMode, mountedRef, path, seedDraft, setHasBackup, setSavedSpec, sized]);

  const aspectIdRef = useLatestRef(aspectId);
  const turn = useCallback(
    (turns: number) => {
      const nextRotate = rotateBy(draftRef.current.rotate, turns);
      setDraft((current) => ({ ...current, rotate: rotateBy(current.rotate, turns) }));
      if (aspectIdRef.current !== "free") {
        setAspectId(
          aspectIdForCrop(draftRef.current.crop, sourceRef.current, swapsAxes(nextRotate)),
        );
      }
    },
    [aspectIdRef, draftRef, setDraft, sourceRef],
  );

  const rotateClockwise = useCallback(() => turn(1), [turn]);
  const rotateCounterClockwise = useCallback(() => turn(-1), [turn]);

  // Mirror runs before rotate in the render pipeline, so a quarter turn swaps screen flip axes.
  const toggleMirrorH = useCallback(() => {
    setDraft((current) =>
      swapsAxes(current.rotate)
        ? { ...current, mirrorV: !current.mirrorV }
        : { ...current, mirrorH: !current.mirrorH },
    );
  }, [setDraft]);

  const toggleMirrorV = useCallback(() => {
    setDraft((current) =>
      swapsAxes(current.rotate)
        ? { ...current, mirrorH: !current.mirrorH }
        : { ...current, mirrorV: !current.mirrorV },
    );
  }, [setDraft]);

  const resetRotateAndFlip = useCallback(() => {
    setDraft((current) => ({ ...current, rotate: 0, mirrorH: false, mirrorV: false }));
  }, [setDraft]);

  const clearFills = useCallback(() => {
    setDraft((current) => ({ ...current, fills: [] }));
  }, [setDraft]);

  const requestSuggestion = useCallback(
    async (mediaPath: string) =>
      (await fetchImageAutoAdjust(mediaPath, toImageEditSpec(draftRef.current))).suggestion,
    [draftRef],
  );

  const adjust = useColorAdjust({
    draft,
    update: updateAdjust,
    path,
    name: item?.file.name,
    requestSuggestion,
  });
  const { cancelAuto } = adjust;

  const keepFill = useCallback(
    (kept: ImageFill) => {
      setDraft((current) => ({ ...current, fills: [...current.fills, kept] }));
    },
    [setDraft],
  );

  const undoFill = useCallback(() => {
    setDraft((current) => ({ ...current, fills: current.fills.slice(0, -1) }));
  }, [setDraft]);

  const fill = useImageFill({
    path,
    source: { width: sourceWidth, height: sourceHeight },
    fills: draft.fills,
    open: editMode && fillActive && stateLoaded,
    onKeep: keepFill,
  });
  const { reset: resetFill } = fill;
  const fillPendingRef = useLatestRef(fill.pending);

  useInsertionEffect(() => {
    seedDraftRef.current = seedDraft;
    beforeActionRef.current = (action) => {
      cancelAuto();
      if (action !== "apply") resetFill();
    };
    // Keep or discard the result first: Apply never generates, and never drops one unasked.
    canApplyRef.current = () => !fillPendingRef.current;
  }, [cancelAuto, fillPendingRef, resetFill, seedDraft]);

  const exitEditMode = useCallback(() => {
    cancelAuto();
    resetFill();
    setCropActive(false);
    setFillActive(false);
    deactivateMasks();
    setEditMode(false);
  }, [cancelAuto, deactivateMasks, resetFill, setEditMode]);

  const toggleEditMode = useCallback(() => {
    if (applyingRef.current) return;
    if (editMode) {
      exitEditMode();
      return;
    }
    setEditMode(true);
  }, [applyingRef, editMode, exitEditMode, setEditMode]);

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
    draft.rotate,
    draft.scale,
    draft.fit,
  );

  return {
    editMode,
    ready,
    applying,
    draft,
    sourceWidth,
    sourceHeight,
    hasBackup,
    dirty: session.dirty,
    cropActive,
    ...maskControls,
    aspectId,
    aspectRatio: cropAspectRatio(
      aspectId,
      { width: sourceWidth, height: sourceHeight },
      swapsAxes(draft.rotate),
    ),
    orientation: orientationOf(draft),
    outputWidth: output.width,
    outputHeight: output.height,
    sizeIntent,
    toggleEditMode,
    exitEditMode,
    setCrop,
    setCropActive,
    selectAspect,
    rotateClockwise,
    rotateCounterClockwise,
    toggleMirrorH,
    toggleMirrorV,
    resetRotateAndFlip,
    resetCrop,
    setScale,
    setLongSide,
    setFit,
    setEffect,
    adjust,
    fill,
    fillActive,
    setFillActive,
    undoFill,
    clearFills,
    pending: adjust.autoPending || fill.pending,
    resetDraft: session.resetDraft,
    undoDraft,
    redoDraft,
    canUndo: session.canUndo,
    canRedo: session.canRedo,
    apply: session.apply,
    revert: session.revert,
    handleLoad,
  };
}
