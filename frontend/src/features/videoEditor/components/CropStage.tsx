import { useEffect, useRef } from "react";
import { CropOverlay } from "@/features/gallery/components/CropOverlay";
import type { CropRect } from "@/features/gallery/lib/crop";
import type { Box } from "@/features/videoEditor/lib/composition";
import { cropOf, cropPatch } from "@/features/videoEditor/lib/cropEdges";
import type { PreviewEngine } from "@/features/videoEditor/lib/previewEngine";
import type { Clip } from "@/features/videoEditor/lib/timeline";
import { classNames } from "@/shared/lib/classNames";
import type { VideoProjectSource } from "@/shared/types";
import type { ClipEdit } from "./InspectorParts";

/**
 * The whole picture of the clip's file at the playhead, with its crop to drag: where the clip
 * lies when ``place`` is given, else as large as the room allows.
 */
export function CropStage({
  engine,
  clip,
  source,
  place,
  width,
  height,
  onEdit,
}: {
  engine: PreviewEngine;
  clip: Clip;
  source: Pick<VideoProjectSource, "width" | "height">;
  /** In pixels of the picture it lies on. */
  place: Box | null;
  /** The room there is, in pixels. */
  width: number;
  height: number;
  onEdit: ClipEdit;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sourceWidth = source.width ?? 16;
  const sourceHeight = source.height ?? 9;
  const fitted = Math.min(width / sourceWidth, height / sourceHeight);
  const size = {
    width: Math.max(1, place ? Math.round(place.width) : Math.floor(sourceWidth * fitted)),
    height: Math.max(1, place ? Math.round(place.height) : Math.floor(sourceHeight * fitted)),
  };

  useEffect(() => {
    const draw = () => {
      const canvas = canvasRef.current;
      const context = canvas?.getContext("2d");
      const picture = engine.sourcePicture(clip.id);
      if (!canvas || !context || !picture) return;
      context.drawImage(picture.source, 0, 0, canvas.width, canvas.height);
    };
    draw();
    return engine.subscribeDraw(draw);
  }, [clip.id, engine, size.height, size.width]);

  // The overlay reports each step of a drag; letting go makes them one step to undo.
  const lastRef = useRef<CropRect | null>(null);
  const settle = () => {
    if (lastRef.current) onEdit(cropPatch(lastRef.current), true);
    lastRef.current = null;
  };
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  return (
    <div
      className={classNames("video-editor__crop", place && "video-editor__crop--placed")}
      style={place ? { ...size, left: Math.round(place.left), top: Math.round(place.top) } : size}
      // The picture under it would choose the clip pressed on.
      onPointerDown={(event) => event.stopPropagation()}
      onPointerUp={settle}
      onPointerCancel={settle}
      onKeyUp={settle}
      onBlur={settle}
      role="presentation"
    >
      <canvas
        ref={canvasRef}
        width={Math.round(size.width * ratio)}
        height={Math.round(size.height * ratio)}
        aria-label="The whole picture"
      />
      <CropOverlay
        mediaRef={canvasRef}
        crop={cropOf(clip)}
        sourceWidth={sourceWidth}
        sourceHeight={sourceHeight}
        aspectRatio={null}
        disabled={false}
        onCropChange={(crop) => {
          lastRef.current = crop;
          onEdit(cropPatch(crop), false);
        }}
      />
    </div>
  );
}
