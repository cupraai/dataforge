import { useEffect, useRef } from "react";
import type { ColorSample } from "@/features/gallery/hooks/useColorSample";
import type { ColorTransform } from "@/shared/ui/ColorGraph";

/** A few usual tones, shown until the picture itself has been sampled. */
export const NEUTRAL_GRADIENT =
  "linear-gradient(90deg, rgb(51 61 77), rgb(140 107 87), rgb(173 138 107), rgb(128 158 189))";

/** The sampled picture as a look or a grade would leave it, by the preview's own transform. */
export function GradedThumb({
  sample,
  transform,
  swatch,
}: {
  sample?: ColorSample;
  /** Null shows the picture as it is. */
  transform: ColorTransform | null;
  /** A CSS background to show while there is no picture. */
  swatch: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pixels = sample?.pixels ?? null;
  const width = sample?.width ?? 0;
  const height = sample?.height ?? 0;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !pixels || width <= 0 || height <= 0) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    canvas.width = width;
    canvas.height = height;
    const image = ctx.createImageData(width, height);
    const dst = image.data;

    if (transform) {
      const out: [number, number, number] = [0, 0, 0];
      for (let i = 0; i < pixels.length; i += 4) {
        transform(pixels[i] / 255, pixels[i + 1] / 255, pixels[i + 2] / 255, out);
        dst[i] = Math.round(out[0] * 255);
        dst[i + 1] = Math.round(out[1] * 255);
        dst[i + 2] = Math.round(out[2] * 255);
        dst[i + 3] = pixels[i + 3];
      }
    } else {
      dst.set(pixels);
    }
    ctx.putImageData(image, 0, 0);
  }, [height, pixels, transform, width]);

  return (
    <span className="editor-looks__thumb">
      {pixels && width > 0 && height > 0 ? (
        <canvas ref={canvasRef} className="editor-looks__canvas" aria-hidden="true" />
      ) : (
        <span className="editor-looks__swatch" style={{ background: swatch }} aria-hidden="true" />
      )}
    </span>
  );
}
