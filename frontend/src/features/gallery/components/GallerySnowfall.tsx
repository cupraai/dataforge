import { useEffect, useRef } from "react";
import {
  advanceSnowfield,
  drawSnowfield,
  fitSnowfield,
  type Snowfield,
} from "@/features/gallery/lib/snowfall";
import { useMediaQuery } from "@/shared/hooks/useMediaQuery";
import { getAppScrollElement } from "@/shared/lib/appScroll";

/** CSS pixels per art pixel. */
const ART_PIXEL = 3;
const FRAME_MS = 50;

/** Pixel-art snow behind the gallery, filling the visible part of the scroller. */
export function GallerySnowfall() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    const scroller = getAppScrollElement();
    if (!canvas || !context || !scroller) return;

    let field: Snowfield | null = null;
    const paint = () => {
      if (!field) return;
      // Read on every frame, so the snow follows a theme switch.
      context.fillStyle = getComputedStyle(canvas).color;
      drawSnowfield(context, field);
    };
    const fit = () => {
      // Whole screen pixels per art pixel, so all of them stay the same size at any zoom.
      const cell = Math.max(1, Math.round(ART_PIXEL * devicePixelRatio)) / devicePixelRatio;
      const { clientWidth, clientHeight } = scroller;
      field = fitSnowfield(
        field,
        Math.ceil(clientWidth / cell),
        // Up to the top edge. What is too much hangs out there, where it cannot be scrolled to.
        Math.ceil(clientHeight / cell),
      );
      canvas.width = field.columns;
      canvas.height = field.rows;
      canvas.style.width = `${field.columns * cell}px`;
      canvas.style.height = `${field.rows * cell}px`;
      canvas.style.top = `${clientHeight - field.rows * cell}px`;
      paint();
    };

    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(scroller);

    let last = performance.now();
    let frame = requestAnimationFrame(function tick(now) {
      frame = requestAnimationFrame(tick);
      const elapsed = now - last;
      if (!field || elapsed < FRAME_MS) return;
      last = now;
      // A tab that was hidden goes on where it stopped instead of dropping all its snow at once.
      advanceSnowfield(field, Math.min(elapsed, FRAME_MS * 2) / 1000);
      paint();
    });

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [reducedMotion]);

  if (reducedMotion) return null;

  return (
    <div className="gallery-snowfall" aria-hidden="true">
      <canvas ref={canvasRef} className="gallery-snowfall__canvas" />
    </div>
  );
}
