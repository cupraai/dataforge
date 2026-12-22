import type { ImgHTMLAttributes, ReactNode } from "react";
import { useRef } from "react";
import { useImageZoom } from "@/features/gallery/hooks/useImageZoom";
import { classNames } from "@/shared/lib/classNames";
import { useNonPassiveWheel } from "@/shared/hooks/useNonPassiveWheel";
import { ZoomBadge } from "./ZoomBadge";

interface ZoomableImageProps {
  src: string;
  alt: string;
  imgClassName?: string;
  className?: string;
  zoomable?: boolean;
  /** Also zoom with the keyboard (1, 0, + and -); for the one image a view is about. */
  zoomKeys?: boolean;
  onLoad?: ImgHTMLAttributes<HTMLImageElement>["onLoad"];
  children?: ReactNode;
}

export function ZoomableImage({
  src,
  alt,
  imgClassName,
  className,
  zoomable = true,
  zoomKeys = false,
  onLoad,
  children,
}: ZoomableImageProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const zoom = useImageZoom({
    resetKey: src,
    enabled: zoomable,
    measureRef: rootRef,
    keys: zoomKeys,
  });
  const { zoomed, panning, canvasStyle, toggleZoom, percent } = zoom;
  useNonPassiveWheel(rootRef, zoom.handleWheel, zoomable);

  if (!zoomable) {
    return (
      <div className={classNames("zoomable-image", "zoomable-image--static", className)}>
        <div className="zoomable-image__canvas">
          <img
            className={classNames("zoomable-image__img", imgClassName)}
            src={src}
            alt={alt}
            draggable={false}
            onLoad={onLoad}
          />
          {children}
        </div>
      </div>
    );
  }

  return (
    <div
      ref={rootRef}
      className={classNames(
        "zoomable-image",
        zoomed && "zoomable-image--zoomed",
        panning && "zoomable-image--panning",
        className,
      )}
      {...zoom.pointerHandlers}
      role="button"
      tabIndex={0}
      aria-label={zoomed ? `Zoom out ${alt}` : `Zoom in ${alt}`}
      aria-pressed={zoomed}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        toggleZoom();
      }}
    >
      <div className="zoomable-image__canvas" style={canvasStyle}>
        <img
          className={classNames("zoomable-image__img", imgClassName)}
          src={src}
          alt={alt}
          draggable={false}
          onLoad={onLoad}
        />
        {children}
      </div>
      {percent !== null && <ZoomBadge percent={percent} />}
    </div>
  );
}
