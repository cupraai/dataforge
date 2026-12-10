import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { containedRect, type ZoomRect } from "@/features/gallery/hooks/useImageZoom";
import { classNames } from "@/shared/lib/classNames";
import { ideogramBoxColor, type IdeogramBox } from "@/shared/lib/ideogramCaption";

interface IdeogramBoxOverlayProps {
  boxes: readonly IdeogramBox[];
  /** The element being edited: its box stands out and the others step back. */
  activeIndex?: number | null;
}

// Below this, on the 0-1000 grid, a tag above the box would leave the picture.
const TAG_ROOM = 60;
function percent(value: number): string {
  return `${value / 10}%`;
}

/**
 * Bounding boxes over the painted image. Render it inside `ZoomableImage`, after the image:
 * it sits in the zoom canvas, so it zooms and pans with the picture.
 */
export function IdeogramBoxOverlay({ boxes, activeIndex = null }: IdeogramBoxOverlayProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [frame, setFrame] = useState<ZoomRect | null>(null);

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
      aria-hidden="true"
    >
      {boxes.map((box) => (
        <div
          key={box.index}
          className={classNames(
            "ideogram-boxes__box",
            box.top < TAG_ROOM && "ideogram-boxes__box--tag-inside",
            box.index === activeIndex && "ideogram-boxes__box--active",
          )}
          style={
            {
              "--bbox-color": ideogramBoxColor(box.index),
              top: percent(box.top),
              left: percent(box.left),
              width: percent(box.right - box.left),
              height: percent(box.bottom - box.top),
            } as CSSProperties
          }
        >
          {/* Numbered like the caption's elements, so each box maps back to its entry. */}
          <span className="ideogram-boxes__tag">{box.index + 1}</span>
        </div>
      ))}
    </div>
  );
}
