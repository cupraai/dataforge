import { useCallback, useState, type Dispatch, type RefObject, type SetStateAction } from "react";
import {
  IDENTITY_CROP,
  ORIGINAL_ASPECT_ID,
  cropAspectRatio,
  cropForAspect,
  type CropRect,
  type Size,
} from "@/shared/geometry/crop";
import { sameNumber, sizeFitsEqual, type SizeIntent } from "@/shared/geometry/editSpec";
import type { MaskDraft } from "@/entities/edit/mask";
import type { AdjustDraft } from "@/entities/edit/useColorAdjust";
import { useLatestRef } from "@/shared/hooks/useLatestRef";
import type { SizeFit, StyleEffect } from "@/shared/types";

/** The draft fields the image and video editors share. */
export interface PictureEditDraft extends AdjustDraft {
  masks: MaskDraft[];
  crop: CropRect;
  scale: number;
  fit: SizeFit | null;
  effect: StyleEffect | null;
}

interface EditDraftSetterOptions<D extends PictureEditDraft> {
  setDraft: Dispatch<SetStateAction<D>>;
  sourceRef: RefObject<Size>;
  turnedRef?: RefObject<boolean>;
  setAspectId: (aspectId: string) => void;
  setCropActive: (active: boolean) => void;
  scaleForLongSide: (source: Size, crop: CropRect, pixels: number) => number;
}

/** Setters for the draft fields the image and video editors share. */
export function useEditDraftSetters<D extends PictureEditDraft>({
  setDraft,
  sourceRef,
  turnedRef,
  setAspectId,
  setCropActive,
  scaleForLongSide,
}: EditDraftSetterOptions<D>) {
  const [sizeIntent, setSizeIntentState] = useState<SizeIntent | null>(null);
  const sizeIntentRef = useLatestRef(sizeIntent);

  const setSizeIntent = useCallback(
    (next: SizeIntent | null) => {
      sizeIntentRef.current = next;
      setSizeIntentState(next);
    },
    [sizeIntentRef],
  );

  // Safe during render (item swap) because it touches only state, not the ref.
  const resetSizeIntent = useCallback(() => {
    setSizeIntentState(null);
  }, []);

  const applyCrop = useCallback(
    (nextCrop: CropRect) => {
      setDraft((current) => {
        const intent = sizeIntentRef.current;
        if (intent?.kind === "long" && current.fit === null) {
          const source = sourceRef.current;
          const expected = scaleForLongSide(source, current.crop, intent.pixels);
          if (sameNumber(current.scale, expected)) {
            const nextScale = scaleForLongSide(source, nextCrop, intent.pixels);
            return { ...current, crop: nextCrop, scale: nextScale };
          }
        }
        return { ...current, crop: nextCrop };
      });
    },
    [scaleForLongSide, setDraft, sizeIntentRef, sourceRef],
  );

  const setMasks = useCallback(
    (update: (current: MaskDraft[]) => MaskDraft[]) => {
      setDraft((current) => ({ ...current, masks: update(current.masks) }));
    },
    [setDraft],
  );

  const setCrop = useCallback(
    (crop: CropRect) => {
      applyCrop(crop);
    },
    [applyCrop],
  );

  const resetCrop = useCallback(() => {
    setAspectId(ORIGINAL_ASPECT_ID);
    applyCrop(IDENTITY_CROP);
  }, [applyCrop, setAspectId]);

  // Owned here so it resets with the item and restores with a stored spec.
  const selectAspect = useCallback(
    (nextAspectId: string) => {
      setAspectId(nextAspectId);

      // Free only releases the lock; keep the rectangle the user already shaped.
      const ratio = cropAspectRatio(nextAspectId, sourceRef.current, turnedRef?.current ?? false);
      if (ratio === null) return;

      setCropActive(true);
      // Frame fractions, so the source's own aspect divides out first.
      const frame = sourceRef.current.width / sourceRef.current.height;
      if (!Number.isFinite(frame) || frame <= 0) return;
      applyCrop(cropForAspect(ratio / frame));
    },
    [applyCrop, setAspectId, setCropActive, sourceRef, turnedRef],
  );

  const setEffect = useCallback(
    (effect: StyleEffect | null) => {
      setDraft((current) => ({ ...current, effect }));
    },
    [setDraft],
  );

  const setScale = useCallback(
    (scale: number) => {
      setSizeIntent(Math.abs(scale - 1) < 1e-6 ? null : { kind: "scale", scale });
      setDraft((current) =>
        current.fit === null && sameNumber(current.scale, scale)
          ? current
          : { ...current, scale, fit: null },
      );
    },
    [setDraft, setSizeIntent],
  );

  const setLongSide = useCallback(
    (pixels: number) => {
      setSizeIntent({ kind: "long", pixels });
      setDraft((current) => {
        const nextScale = scaleForLongSide(sourceRef.current, current.crop, pixels);
        return current.fit === null && sameNumber(current.scale, nextScale)
          ? current
          : { ...current, scale: nextScale, fit: null };
      });
    },
    [scaleForLongSide, setDraft, setSizeIntent, sourceRef],
  );

  const setFit = useCallback(
    (fit: SizeFit | null) => {
      setSizeIntent(null);
      setDraft((current) =>
        sizeFitsEqual(current.fit, fit) && sameNumber(current.scale, 1)
          ? current
          : { ...current, fit, scale: 1 },
      );
    },
    [setDraft, setSizeIntent],
  );

  const updateAdjust = useCallback(
    (change: (current: AdjustDraft) => AdjustDraft) => {
      setDraft((current) => ({
        ...current,
        ...change({ adjust: current.adjust, autoAdjust: current.autoAdjust }),
      }));
    },
    [setDraft],
  );

  return {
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
  };
}
