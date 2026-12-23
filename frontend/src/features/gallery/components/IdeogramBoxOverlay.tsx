import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { containedRect, type ZoomRect } from "@/features/gallery/hooks/useImageZoom";
import { arrowDelta, useRectDrag } from "@/features/gallery/hooks/useRectDrag";
import {
  CROP_HANDLES,
  CROP_HANDLE_NAMES,
  MIN_MASK_FRACTION,
  UPRIGHT,
  moveCrop,
  resizeCrop,
  type CropHandle,
  type CropRect,
} from "@/features/gallery/lib/crop";
import { classNames } from "@/shared/lib/classNames";
import {
  ideogramBoxColor,
  type IdeogramBox,
  type IdeogramBoxBounds,
} from "@/shared/lib/ideogramCaption";
import { Tooltip } from "@/shared/ui/Tooltip";

interface IdeogramBoxOverlayProps {
  boxes: readonly IdeogramBox[];
  /** The element being edited: its box stands out and the others step back. */
  activeIndex?: number | null;
  /** The element pointed at, here or in the caption. */
  hotIndex?: number | null;
  onHotChange?: (index: number | null) => void;
  /** Selects or deselects a box when clicked on the picture (Focus view). */
  onSelect?: (index: number | null) => void;
  /** Updates the selected box's 0-1000 bounds when moved or resized on the picture. */
  onBoxChange?: (index: number, next: IdeogramBoxBounds) => void;
}

// Below this, on the 0-1000 grid, a tag above the box would leave the picture.
const TAG_ROOM = 60;
const EMPTY_PAINTED = { left: 0, top: 0, width: 0, height: 0 };

function percent(value: number): string {
  return `${value / 10}%`;
}

function boxToRect(box: IdeogramBox): CropRect {
  return {
    x: box.left / 1000,
    y: box.top / 1000,
    width: Math.max(MIN_MASK_FRACTION, (box.right - box.left) / 1000),
    height: Math.max(MIN_MASK_FRACTION, (box.bottom - box.top) / 1000),
  };
}

function rectToBounds(rect: CropRect): IdeogramBoxBounds {
  return {
    top: Math.round(rect.y * 1000),
    left: Math.round(rect.x * 1000),
    bottom: Math.round((rect.y + rect.height) * 1000),
    right: Math.round((rect.x + rect.width) * 1000),
  };
}

/**
 * Bounding boxes over the painted image. Render it inside `ZoomableImage`, after the image:
 * it sits in the zoom canvas, so it zooms and pans with the picture. When `onBoxChange` is
 * supplied (Focus view), clicking a number selects the box so it moves and resizes like a crop.
 */
export function IdeogramBoxOverlay({
  boxes,
  activeIndex = null,
  hotIndex = null,
  onHotChange,
  onSelect,
  onBoxChange,
}: IdeogramBoxOverlayProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [frame, setFrame] = useState<ZoomRect | null>(null);

  const interactive = Boolean(onBoxChange);

  useLayoutEffect(() => {
    const img = ref.current?.parentElement?.querySelector("img");
    if (!img) return;
    // Offsets are layout pixels from the canvas, so the zoom transform leaves them alone.
    const measure = () =>
      setFrame(
        img.naturalWidth > 0
          ? containedRect(
              {
                x: img.offsetLeft,
                y: img.offsetTop,
                width: img.offsetWidth,
                height: img.offsetHeight,
              },
              img.naturalWidth,
              img.naturalHeight,
            )
          : null,
      );
    measure();
    img.addEventListener("load", measure);
    const observer = new ResizeObserver(measure);
    observer.observe(img);
    return () => {
      img.removeEventListener("load", measure);
      observer.disconnect();
    };
  }, []);

  const paintedBox = frame
    ? { left: frame.x, top: frame.y, width: frame.width, height: frame.height }
    : EMPTY_PAINTED;
  const drag = useRectDrag(paintedBox, UPRIGHT, !interactive);

  const startDrag = useCallback(
    (box: IdeogramBox) => (event: PointerEvent<HTMLElement>) => {
      event.stopPropagation();
      drag.begin(event, boxToRect(box));
    },
    [drag],
  );

  const dragBox = useCallback(
    (box: IdeogramBox) => (event: PointerEvent<HTMLButtonElement>) => {
      const move = drag.delta(event);
      if (move && onBoxChange) {
        onBoxChange(
          box.index,
          rectToBounds(moveCrop(move.rect, move.dx, move.dy, MIN_MASK_FRACTION)),
        );
      }
    },
    [drag, onBoxChange],
  );

  const dragHandle = useCallback(
    (box: IdeogramBox, handle: CropHandle) => (event: PointerEvent<HTMLButtonElement>) => {
      const move = drag.delta(event);
      if (move && onBoxChange) {
        onBoxChange(
          box.index,
          rectToBounds(resizeCrop(move.rect, handle, move.dx, move.dy, null, MIN_MASK_FRACTION)),
        );
      }
    },
    [drag, onBoxChange],
  );

  const nudgeBox = useCallback(
    (box: IdeogramBox) => (event: KeyboardEvent<HTMLButtonElement>) => {
      if (!onBoxChange) return;
      if (event.key === "Escape" && onSelect) {
        event.preventDefault();
        event.stopPropagation();
        onSelect(null);
        return;
      }
      const delta = arrowDelta(event, UPRIGHT);
      if (!delta) return;
      event.preventDefault();
      event.stopPropagation();
      onBoxChange(
        box.index,
        rectToBounds(moveCrop(boxToRect(box), delta.dx, delta.dy, MIN_MASK_FRACTION)),
      );
    },
    [onBoxChange, onSelect],
  );

  const nudgeHandle = useCallback(
    (box: IdeogramBox, handle: CropHandle) => (event: KeyboardEvent<HTMLButtonElement>) => {
      if (!onBoxChange) return;
      const delta = arrowDelta(event, UPRIGHT);
      if (!delta) return;
      event.preventDefault();
      event.stopPropagation();
      onBoxChange(
        box.index,
        rectToBounds(
          resizeCrop(boxToRect(box), handle, delta.dx, delta.dy, null, MIN_MASK_FRACTION),
        ),
      );
    },
    [onBoxChange],
  );

  const focused = boxes.some((box) => box.index === activeIndex);

  return (
    <div
      ref={ref}
      className={classNames("ideogram-boxes", focused && "ideogram-boxes--focused")}
      hidden={frame === null}
      style={
        frame
          ? { left: frame.x, top: frame.y, width: frame.width, height: frame.height }
          : undefined
      }
      aria-hidden={interactive ? undefined : "true"}
    >
      {boxes.map((box) => {
        const isActive = box.index === activeIndex;
        const isHot = hotIndex === box.index;
        const boxNumber = box.index + 1;
        const boxName = `Box ${boxNumber}`;
        const tagLabel = box.desc ? `Element ${boxNumber}: ${box.desc}` : `Element ${boxNumber}`;

        const tag = interactive ? (
          <Tooltip content={box.desc ?? `Element ${boxNumber}`} placement="top">
            <button
              type="button"
              className="ideogram-boxes__tag"
              aria-pressed={isActive}
              aria-label={tagLabel}
              onPointerDown={(event) => event.stopPropagation()}
              onPointerUp={(event) => event.stopPropagation()}
              onPointerEnter={() => onHotChange?.(box.index)}
              onPointerLeave={() => onHotChange?.(null)}
              onClick={(event) => {
                event.stopPropagation();
                onSelect?.(isActive ? null : box.index);
              }}
            >
              {boxNumber}
            </button>
          </Tooltip>
        ) : (
          <span className="ideogram-boxes__tag">{boxNumber}</span>
        );

        const style = {
          "--bbox-color": ideogramBoxColor(box.index),
          top: percent(box.top),
          left: percent(box.left),
          width: percent(box.right - box.left),
          height: percent(box.bottom - box.top),
        } as CSSProperties;

        if (interactive && isActive) {
          return (
            <div
              key={box.index}
              className={classNames(
                "ideogram-boxes__box",
                "ideogram-boxes__box--active",
                "ideogram-boxes__box--interactive",
                box.top < TAG_ROOM && "ideogram-boxes__box--tag-inside",
              )}
              style={style}
              role="group"
              aria-label={boxName}
            >
              <button
                type="button"
                className="ideogram-boxes__surface"
                aria-label={`Move ${boxName}`}
                onPointerDown={startDrag(box)}
                onPointerMove={dragBox(box)}
                onPointerUp={drag.end}
                onPointerCancel={drag.end}
                onKeyDown={nudgeBox(box)}
              />
              {tag}
              {CROP_HANDLES.map((handle) => (
                <button
                  key={handle}
                  type="button"
                  className={classNames(
                    "ideogram-boxes__handle",
                    `ideogram-boxes__handle--${handle}`,
                  )}
                  aria-label={`${boxName} ${CROP_HANDLE_NAMES[handle]}`}
                  onPointerDown={startDrag(box)}
                  onPointerMove={dragHandle(box, handle)}
                  onPointerUp={drag.end}
                  onPointerCancel={drag.end}
                  onKeyDown={nudgeHandle(box, handle)}
                />
              ))}
            </div>
          );
        }

        return (
          <div
            key={box.index}
            className={classNames(
              "ideogram-boxes__box",
              box.top < TAG_ROOM && "ideogram-boxes__box--tag-inside",
              isActive && "ideogram-boxes__box--active",
              isHot && "ideogram-boxes__box--hot",
            )}
            style={style}
          >
            {tag}
          </div>
        );
      })}
    </div>
  );
}
