import {
  useCallback,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
  type RefObject,
} from "react";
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
} from "@/features/gallery/lib/stageZoom";
import { useZoomKeys } from "@/features/gallery/hooks/useZoomKeys";
import { useChanged } from "@/shared/hooks/useChanged";
import { useNonPassiveWheel } from "@/shared/hooks/useNonPassiveWheel";
import type { Size } from "@/features/gallery/lib/crop";

interface UseStageZoomOptions {
  stageRef: RefObject<HTMLElement | null>;
  canvasRef: RefObject<HTMLElement | null>;
  /** Off returns to the whole picture; the gestures only belong to the tool that uses them. */
  active: boolean;
  /** A quarter turn lays the canvas on its side, so its screen size swaps. */
  turned: boolean;
  /** Changing file starts unzoomed. */
  resetKey: string;
  /** Alt+wheel: +1 for up (bigger), -1 for down. */
  onAltWheel?: (direction: 1 | -1) => void;
  /** The picture's own pixel width, so 1 can show it at 100%; 0 when unknown. */
  naturalWidth: number;
}

interface StageZoom {
  view: StageView;
  panning: boolean;
  /** Spread on the stage element. */
  handlers: {
    onPointerDown: (event: PointerEvent<HTMLElement>) => void;
    onPointerMove: (event: PointerEvent<HTMLElement>) => void;
    onPointerUp: (event: PointerEvent<HTMLElement>) => void;
    onPointerCancel: (event: PointerEvent<HTMLElement>) => void;
    onMouseDown: (event: MouseEvent<HTMLElement>) => void;
  };
  /** Back to the whole picture. */
  reset: () => void;
  /** Against the picture's own pixels. */
  percent: number;
}

/** Where a pan started, measured once: the frame cannot change size mid-drag. */
interface Pan {
  x: number;
  y: number;
  frame: Size;
  ratio: number;
}

/**
 * Wheel zooms around the pointer, a middle-button drag pans, Alt+wheel is handed back, and the
 * viewer's zoom keys work while active.
 */
export function useStageZoom({
  stageRef,
  canvasRef,
  active,
  turned,
  resetKey,
  onAltWheel,
  naturalWidth,
}: UseStageZoomOptions): StageZoom {
  const [view, setView] = useState<StageView>(UNZOOMED);
  const [panning, setPanning] = useState(false);
  // The canvas's unzoomed layout width, kept from the last measure for the percentage.
  const [fitWidth, setFitWidth] = useState(0);
  const panRef = useRef<Pan | null>(null);

  const activeChanged = useChanged(active);
  const fileChanged = useChanged(resetKey);
  if (activeChanged || fileChanged) {
    setView(UNZOOMED);
    setPanning(false);
  }

  /** The canvas's unzoomed size on screen, the stage's box, and the client-to-CSS pixel ratio. */
  const measure = useCallback((): { frame: Size; rect: DOMRect; ratio: number } | null => {
    const stage = stageRef.current;
    const canvas = canvasRef.current;
    if (!stage || !canvas) return null;
    const rect = stage.getBoundingClientRect();
    const ratio = cssPixelRatio(stage, rect);
    const frame = turned
      ? { width: canvas.offsetHeight, height: canvas.offsetWidth }
      : { width: canvas.offsetWidth, height: canvas.offsetHeight };
    setFitWidth(canvas.offsetWidth);
    return { frame, rect, ratio };
  }, [canvasRef, stageRef, turned]);

  useNonPassiveWheel(
    stageRef,
    (event) => {
      const pixels = wheelPixels(event);
      if (pixels === 0) return;
      event.preventDefault();
      if (event.altKey) {
        onAltWheel?.(pixels < 0 ? 1 : -1);
        return;
      }
      const measured = measure();
      if (!measured) return;
      const { rect } = measured;
      const point = {
        x: (event.clientX - (rect.left + rect.width / 2)) * measured.ratio,
        y: (event.clientY - (rect.top + rect.height / 2)) * measured.ratio,
      };
      setView((current) => zoomAt(current, wheelZoomFactor(pixels), point, measured.frame));
    },
    active,
  );

  const onPointerDown = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      if (!active || event.button !== MIDDLE_BUTTON) return;
      const measured = measure();
      if (!measured) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      panRef.current = { x: event.clientX, y: event.clientY, ...measured };
      setPanning(true);
    },
    [active, measure],
  );

  // Chrome starts its autoscroll on the middle button's mousedown, whatever the pointerdown did.
  const onMouseDown = useCallback(
    (event: MouseEvent<HTMLElement>) => {
      if (active && event.button === MIDDLE_BUTTON) event.preventDefault();
    },
    [active],
  );

  const onPointerMove = useCallback((event: PointerEvent<HTMLElement>) => {
    const pan = panRef.current;
    if (!pan) return;
    const dx = (event.clientX - pan.x) * pan.ratio;
    const dy = (event.clientY - pan.y) * pan.ratio;
    panRef.current = { ...pan, x: event.clientX, y: event.clientY };
    setView((current) => panBy(current, dx, dy, pan.frame));
  }, []);

  const onPointerUp = useCallback((event: PointerEvent<HTMLElement>) => {
    if (!panRef.current) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    panRef.current = null;
    setPanning(false);
  }, []);

  const reset = useCallback(() => setView(UNZOOMED), []);

  /** The scale that shows the picture's own pixels; the canvas's layout width is upright. */
  const actualScale = (width: number) =>
    naturalWidth > 0 && width > 0 ? naturalWidth / width : null;

  /** Keys zoom about the stage's middle. */
  const zoomKeyTo = (target: (current: StageView) => number) => {
    const measured = measure();
    if (!measured) return;
    setView((current) => zoomToScale(current, target(current), { x: 0, y: 0 }, measured.frame));
  };

  useZoomKeys(active, {
    zoomIn: () => zoomKeyTo((current) => current.scale * ZOOM_KEY_STEP),
    zoomOut: () => zoomKeyTo((current) => current.scale / ZOOM_KEY_STEP),
    actualSize: () => {
      const scale = actualScale(canvasRef.current?.offsetWidth ?? 0);
      if (scale !== null) zoomKeyTo(() => scale);
    },
    fit: reset,
  });

  return {
    view,
    panning,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel: onPointerUp,
      onMouseDown,
    },
    reset,
    percent: zoomPercent(view.scale, actualScale(fitWidth)),
  };
}
