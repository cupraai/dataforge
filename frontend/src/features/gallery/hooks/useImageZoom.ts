import {
  useCallback,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import { useZoomKeys } from "@/features/gallery/hooks/useZoomKeys";
import {
  MIDDLE_BUTTON,
  UNZOOMED,
  ZOOM_KEY_STEP,
  cssPixelRatio,
  panBy,
  wheelPixels,
  wheelZoomFactor,
  zoomAt,
  zoomPercent,
  zoomToScale,
  type StageView,
  type ZoomBounds,
} from "@/features/gallery/lib/stageZoom";
import { useChanged } from "@/shared/hooks/useChanged";

/** A click zooms this far relative to the fitted image, so it always magnifies visibly. */
export const IMAGE_ZOOM_SCALE = 2.5;

/** Pointer travel, in CSS pixels, that turns a press into a pan rather than a click. */
const DRAG_SLOP_PX = 3;

export interface ZoomRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Unzoomed layout from the viewport's top-left; content is the painted image. */
export interface ZoomGeometry {
  viewport: { width: number; height: number };
  canvas: ZoomRect;
  content: ZoomRect;
  /** The image's own pixel width, so a scale can be read as a percentage; 0 when unknown. */
  naturalWidth: number;
}

/** The painted box of an `object-fit: contain` image centred in its element box. */
export function containedRect(box: ZoomRect, naturalWidth: number, naturalHeight: number) {
  if (naturalWidth <= 0 || naturalHeight <= 0 || box.width <= 0 || box.height <= 0) return box;
  const ratio = Math.min(box.width / naturalWidth, box.height / naturalHeight);
  const width = naturalWidth * ratio;
  const height = naturalHeight * ratio;
  return {
    x: box.x + (box.width - width) / 2,
    y: box.y + (box.height - height) / 2,
    width,
    height,
  };
}

/** Must run while unzoomed: the canvas transform would skew every measured box. */
export function measureZoomGeometry(viewport: HTMLElement): ZoomGeometry | null {
  const viewportRect = viewport.getBoundingClientRect();
  if (viewportRect.width <= 0 || viewportRect.height <= 0) return null;

  // Rects are visual pixels and the transform CSS pixels; they differ under scaling.
  const unit = cssPixelRatio(viewport, viewportRect);
  const relative = (rect: DOMRect): ZoomRect => ({
    x: (rect.left - viewportRect.left) * unit,
    y: (rect.top - viewportRect.top) * unit,
    width: rect.width * unit,
    height: rect.height * unit,
  });

  const canvasElement = viewport.querySelector<HTMLElement>(".zoomable-image__canvas") ?? viewport;
  const canvas = relative(canvasElement.getBoundingClientRect());
  const img = canvasElement.querySelector("img");
  let content = canvas;
  const naturalWidth = img?.naturalWidth ?? 0;
  if (img) {
    const box = relative(img.getBoundingClientRect());
    content =
      getComputedStyle(img).objectFit === "contain"
        ? containedRect(box, img.naturalWidth, img.naturalHeight)
        : box;
  }
  if (content.width <= 0 || content.height <= 0) return null;

  return {
    viewport: { width: viewportRect.width * unit, height: viewportRect.height * unit },
    canvas,
    content,
    naturalWidth,
  };
}

/** The scale that shows the image at its own pixel size, or null when that is unknown. */
export function actualSizeScale(geometry: ZoomGeometry): number | null {
  if (geometry.naturalWidth <= 0 || geometry.content.width <= 0) return null;
  return geometry.naturalWidth / geometry.content.width;
}

function boundsOf(geometry: ZoomGeometry): ZoomBounds {
  return { viewport: geometry.viewport, content: geometry.content };
}

/** A client point as an offset from the unzoomed picture's centre, in CSS pixels. */
function pointIn(geometry: ZoomGeometry, element: HTMLElement, clientX: number, clientY: number) {
  const rect = element.getBoundingClientRect();
  const unit = cssPixelRatio(element, rect);
  const { content } = geometry;
  return {
    x: (clientX - rect.left) * unit - (content.x + content.width / 2),
    y: (clientY - rect.top) * unit - (content.y + content.height / 2),
  };
}

/** The viewport's centre, as `pointIn` measures. */
function centreOf(geometry: ZoomGeometry) {
  const { viewport, content } = geometry;
  return {
    x: viewport.width / 2 - (content.x + content.width / 2),
    y: viewport.height / 2 - (content.y + content.height / 2),
  };
}

interface Pan {
  startX: number;
  startY: number;
  x: number;
  y: number;
  unit: number;
  moved: boolean;
}

interface ImageZoomOptions {
  /** A new key starts unzoomed. */
  resetKey?: string;
  enabled?: boolean;
  /**
   * The element whose layout is measured, so panes sharing one zoom take the same transform; the
   * pane under the pointer when unset. Keys and Enter need it.
   */
  measureRef?: RefObject<HTMLElement | null>;
  /** Also zoom with the keyboard (1, 0, + and -); for the one picture a view is about. */
  keys?: boolean;
}

/**
 * The viewer's zoom, on the editor's model (`lib/stageZoom`): a click zooms in at the pointer and
 * back out, the wheel zooms about the pointer, and a drag pans.
 */
export function useImageZoom({
  resetKey,
  enabled = true,
  measureRef,
  keys = false,
}: ImageZoomOptions = {}) {
  const [view, setView] = useState<StageView>(UNZOOMED);
  const [geometry, setGeometry] = useState<ZoomGeometry | null>(null);
  const [panning, setPanning] = useState(false);
  const panRef = useRef<Pan | null>(null);
  // A left drag ends in a click event; it must not toggle the zoom too.
  const suppressClickRef = useRef(false);
  const zoomed = geometry !== null && view.scale > 1;

  const keyChanged = useChanged(resetKey);
  if ((keyChanged || !enabled) && (geometry !== null || view !== UNZOOMED)) {
    setView(UNZOOMED);
    setGeometry(null);
    setPanning(false);
  }

  const zoomToFit = useCallback(() => {
    setView(UNZOOMED);
    setGeometry(null);
  }, []);

  const settle = useCallback(
    (measured: ZoomGeometry, next: StageView) => {
      if (next.scale <= 1) {
        zoomToFit();
        return;
      }
      setGeometry(measured);
      setView(next);
    },
    [zoomToFit],
  );

  /** Must measure while unzoomed: the transform would skew every box. */
  const geometryFor = useCallback(
    (fallback?: HTMLElement) => {
      if (zoomed) return geometry;
      const element = measureRef?.current ?? fallback;
      return element ? measureZoomGeometry(element) : null;
    },
    [geometry, measureRef, zoomed],
  );

  /** Zooms about the viewport's middle, as the keys do. */
  const zoomTo = useCallback(
    (target: (current: StageView, measured: ZoomGeometry) => number, fallback?: HTMLElement) => {
      if (!enabled) return;
      const measured = geometryFor(fallback);
      if (!measured) return;
      const current = zoomed ? view : UNZOOMED;
      const scale = target(current, measured);
      settle(measured, zoomToScale(current, scale, centreOf(measured), boundsOf(measured)));
    },
    [enabled, geometryFor, settle, view, zoomed],
  );

  /** A wheel notch zooms about the pointer over `element`. */
  const handleWheel = useCallback(
    (event: WheelEvent, element: HTMLElement) => {
      if (!enabled) return;
      const pixels = wheelPixels(event);
      if (pixels === 0) return;
      event.preventDefault();
      const box = geometryFor(element);
      if (!box) return;
      const point = pointIn(box, element, event.clientX, event.clientY);
      settle(box, zoomAt(zoomed ? view : UNZOOMED, wheelZoomFactor(pixels), point, boundsOf(box)));
    },
    [enabled, geometryFor, settle, view, zoomed],
  );

  /** `element` stands in for an unset or unmounted `measureRef`. */
  const toggleZoom = useCallback(
    (element?: HTMLElement) => {
      if (zoomed) zoomToFit();
      else zoomTo(() => IMAGE_ZOOM_SCALE, element);
    },
    [zoomTo, zoomToFit, zoomed],
  );

  useZoomKeys(enabled && keys, {
    zoomIn: () => zoomTo((current) => current.scale * ZOOM_KEY_STEP),
    zoomOut: () => zoomTo((current) => current.scale / ZOOM_KEY_STEP),
    actualSize: () => zoomTo((_, measured) => actualSizeScale(measured) ?? IMAGE_ZOOM_SCALE),
    fit: zoomToFit,
  });

  /** Spread on each element showing the zoomed picture. */
  const pointerHandlers = useMemo(
    () => ({
      onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
        // A middle-button pan ends without a click, so nothing may be left to swallow.
        suppressClickRef.current = false;
        if (!enabled || !zoomed || (event.button !== 0 && event.button !== MIDDLE_BUTTON)) return;
        const element = event.currentTarget;
        element.setPointerCapture?.(event.pointerId);
        panRef.current = {
          startX: event.clientX,
          startY: event.clientY,
          x: event.clientX,
          y: event.clientY,
          unit: cssPixelRatio(element),
          moved: false,
        };
      },
      onPointerMove: (event: ReactPointerEvent<HTMLElement>) => {
        const pan = panRef.current;
        if (!pan || !geometry) return;
        const dx = (event.clientX - pan.x) * pan.unit;
        const dy = (event.clientY - pan.y) * pan.unit;
        const travel = Math.hypot(event.clientX - pan.startX, event.clientY - pan.startY);
        panRef.current = {
          ...pan,
          x: event.clientX,
          y: event.clientY,
          moved: pan.moved || travel > DRAG_SLOP_PX,
        };
        if (!pan.moved && travel <= DRAG_SLOP_PX) return;
        setPanning(true);
        setView((current) => panBy(current, dx, dy, boundsOf(geometry)));
      },
      onPointerUp: (event: ReactPointerEvent<HTMLElement>) => endPan(event),
      onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => endPan(event),
      // Chrome starts its autoscroll on the middle button's mousedown.
      onMouseDown: (event: ReactMouseEvent<HTMLElement>) => {
        if (enabled && event.button === MIDDLE_BUTTON) event.preventDefault();
      },
      onClick: (event: ReactMouseEvent<HTMLElement>) => {
        if (suppressClickRef.current) {
          suppressClickRef.current = false;
          return;
        }
        if (!enabled) return;
        event.preventDefault();
        if (zoomed) {
          zoomToFit();
          return;
        }
        const box = measureZoomGeometry(measureRef?.current ?? event.currentTarget);
        if (!box) return;
        const point = pointIn(box, event.currentTarget, event.clientX, event.clientY);
        settle(box, zoomToScale(UNZOOMED, IMAGE_ZOOM_SCALE, point, boundsOf(box)));
      },
    }),
    [enabled, geometry, measureRef, settle, zoomToFit, zoomed],
  );

  function endPan(event: ReactPointerEvent<HTMLElement>) {
    const pan = panRef.current;
    if (!pan) return;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    // Only a left button's release is followed by a click.
    suppressClickRef.current = pan.moved && event.type === "pointerup" && event.button === 0;
    panRef.current = null;
    setPanning(false);
  }

  const canvasStyle = useMemo(() => {
    if (!zoomed || !geometry) return undefined;
    // The canvas scales from its top-left; this keeps the picture's centre at its offset.
    const { canvas, content } = geometry;
    const cx = content.x + content.width / 2 - canvas.x;
    const cy = content.y + content.height / 2 - canvas.y;
    const x = cx * (1 - view.scale) + view.x;
    const y = cy * (1 - view.scale) + view.y;
    return { transform: `translate(${x}px, ${y}px) scale(${view.scale})` } as const;
  }, [geometry, view, zoomed]);

  return {
    zoomed,
    panning,
    canvasStyle,
    /** Against the image's own pixels; null while fitted. */
    percent: zoomed && geometry ? zoomPercent(view.scale, actualSizeScale(geometry)) : null,
    pointerHandlers,
    handleWheel,
    toggleZoom,
  };
}
