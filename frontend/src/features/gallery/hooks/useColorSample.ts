import { useEffect, useState, type RefObject } from "react";

/** Small enough that re-binning the live histogram stays well under a frame budget. */
const MAX_SAMPLE_SIDE = 128;

export interface ColorSample {
  pixels: Uint8ClampedArray | null;
  width: number;
  height: number;
}

export const EMPTY_SAMPLE: ColorSample = { pixels: null, width: 0, height: 0 };

function fitSampleSize(width: number, height: number): { width: number; height: number } {
  if (width <= 0 || height <= 0) return { width: 0, height: 0 };
  const scale = Math.min(1, MAX_SAMPLE_SIDE / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** The picture in a few thousand pixels: enough to count light and color, and to draw small. */
export function readColorSample(
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
): ColorSample {
  const size = fitSampleSize(sourceWidth, sourceHeight);
  if (size.width <= 0 || size.height <= 0) return EMPTY_SAMPLE;

  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return EMPTY_SAMPLE;

  try {
    ctx.drawImage(source, 0, 0, size.width, size.height);
    const data = ctx.getImageData(0, 0, size.width, size.height).data;
    return { pixels: data, width: size.width, height: size.height };
  } catch {
    return EMPTY_SAMPLE;
  }
}

/**
 * Downsamples an image URL or active `<video>` frame into a small RGBA pixel buffer for
 * `ColorGraph` and graded `EffectTools` thumbnails. Safe when Canvas 2D is unavailable.
 */
export function useColorSample({
  imageSrc,
  videoRef,
  active,
}: {
  imageSrc?: string;
  videoRef?: RefObject<HTMLVideoElement | null>;
  active: boolean;
}): ColorSample {
  const [sample, setSample] = useState<ColorSample>(EMPTY_SAMPLE);

  useEffect(() => {
    if (!active || !imageSrc) return;

    let cancelled = false;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (cancelled) return;
      setSample(readColorSample(img, img.naturalWidth, img.naturalHeight));
    };
    img.onerror = () => {
      if (!cancelled) setSample(EMPTY_SAMPLE);
    };
    img.src = imageSrc;

    return () => {
      cancelled = true;
    };
  }, [active, imageSrc]);

  useEffect(() => {
    if (!active || !videoRef) return;
    const video = videoRef.current;
    if (!video) return;

    const capture = () => {
      if (video.readyState < video.HAVE_CURRENT_DATA || video.videoWidth <= 0) return;
      setSample(readColorSample(video, video.videoWidth, video.videoHeight));
    };

    capture();
    const events = ["loadeddata", "seeked", "canplay", "pause"] as const;
    for (const eventName of events) {
      video.addEventListener(eventName, capture);
    }
    return () => {
      for (const eventName of events) {
        video.removeEventListener(eventName, capture);
      }
    };
  }, [active, videoRef]);

  return active ? sample : EMPTY_SAMPLE;
}
