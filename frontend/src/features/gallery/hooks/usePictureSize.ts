import { useCallback, useState } from "react";
import { readStored, writeStored } from "@/shared/lib/storage";

const STORAGE_KEY = "gallery-picture-size";

export const PICTURE_SIZE_MIN = 150;
export const PICTURE_SIZE_MAX = 460;
export const PICTURE_SIZE_DEFAULT = 268;

export function clampPictureSize(value: number): number {
  if (!Number.isFinite(value)) return PICTURE_SIZE_DEFAULT;
  return Math.round(Math.min(PICTURE_SIZE_MAX, Math.max(PICTURE_SIZE_MIN, value)));
}

function readPictureSize(): number {
  const raw = readStored(STORAGE_KEY);
  if (!raw) return PICTURE_SIZE_DEFAULT;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? clampPictureSize(parsed) : PICTURE_SIZE_DEFAULT;
}

/** Remembered target picture width in CSS pixels for card masonry and justified picture rows. */
export function usePictureSize() {
  const [pictureSize, setPictureSizeState] = useState(readPictureSize);

  const setPictureSize = useCallback((value: number) => {
    const next = clampPictureSize(value);
    setPictureSizeState(next);
    writeStored(STORAGE_KEY, String(next));
  }, []);

  return { pictureSize, setPictureSize };
}
