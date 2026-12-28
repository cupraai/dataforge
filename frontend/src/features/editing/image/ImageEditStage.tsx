import { useRef, useState, type CSSProperties } from "react";
import { swapsAxes } from "@/features/editing/image/imageEdit";
import { classNames } from "@/shared/lib/classNames";
import { imageOriginalUrl } from "@/features/editing/image/api/imageEdit";
import { fillPreviewUrl } from "@/features/editing/image/imageFill";
import { useStageZoom } from "@/shared/zoom/useStageZoom";
import { AdjustCanvas } from "@/features/editing/AdjustCanvas";
import { CropOverlay } from "@/entities/edit/ui/CropOverlay";
import { FillOverlay } from "./FillOverlay";
import { MaskOverlay } from "@/features/editing/MaskOverlay";
import { ZoomBadge } from "@/shared/zoom/ZoomBadge";
import type { AdjustedPicture } from "@/entities/edit/adjustedPicture";
import type { ImageEdit } from "@/features/editing/image/useImageEdit";

interface ImageEditStageProps {
  edit: ImageEdit;
  /** The file being edited: its original shows until the draft has fills, which the server
   * composites onto it. */
  path: string;
  alt: string;
  disabled: boolean;
  /** Held by "Hold for original": temporarily reveals the raw original without overlays or turn. */
  comparing?: boolean;
}

/** Measures nothing: a rotated img lays out upright. __canvas must be absolute for the overlays. */
export function ImageEditStage({
  edit,
  path,
  alt,
  disabled,
  comparing = false,
}: ImageEditStageProps) {
  const imageRef = useRef<HTMLImageElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const [picture, setPicture] = useState<AdjustedPicture | null>(null);
  const [covered, setCovered] = useState(false);
  const { fill } = edit;
  // Every tool works on the filled picture, so crop, blur and Adjust show what Apply writes.
  const src = imageOriginalUrl(path);
  const shown =
    !comparing && fill.previewIds.length > 0 ? fillPreviewUrl(path, fill.previewIds) : src;

  const turned = !comparing && swapsAxes(edit.draft.rotate);
  const comparable = !disabled && fill.candidate !== null && !fill.candidateStale;
  // The Fill tool's own: a brush wants close-up work, and the wheel means nothing to the others.
  const zoom = useStageZoom({
    stageRef,
    canvasRef,
    active: edit.fillActive,
    turned,
    resetKey: path,
    onAltWheel: fill.stepBrush,
    naturalWidth: edit.sourceWidth,
  });
  const zoomed = zoom.view.scale > 1;

  const canvasStyle = {
    "--edit-zoom": zoom.view.scale,
    "--edit-pan-x": `${zoom.view.x}px`,
    "--edit-pan-y": `${zoom.view.y}px`,
    "--edit-rotate": comparing ? "0deg" : `${edit.draft.rotate}deg`,
    "--edit-flip-x": comparing ? 1 : edit.draft.mirrorH ? -1 : 1,
    "--edit-flip-y": comparing ? 1 : edit.draft.mirrorV ? -1 : 1,
  } as CSSProperties;

  return (
    <div
      ref={stageRef}
      className={classNames(
        "image-edit-stage",
        turned && "image-edit-stage--turned",
        zoomed && "image-edit-stage--zoomed",
        zoom.panning && "image-edit-stage--panning",
      )}
      {...zoom.handlers}
    >
      <div ref={canvasRef} className="image-edit-stage__canvas" style={canvasStyle}>
        <img
          ref={imageRef}
          className={classNames(
            "image-edit-stage__img",
            // Hidden, not removed: it still sizes the stage and feeds the preview its pixels.
            covered && !comparing && "image-edit-stage__img--covered",
          )}
          src={shown}
          alt={alt}
          draggable={false}
          onLoad={(event) => edit.handleLoad(event.currentTarget)}
          onError={() => {
            if (shown !== src) fill.reportPreviewError();
          }}
        />
        <AdjustCanvas
          key={shown}
          mediaRef={imageRef}
          sourceWidth={edit.sourceWidth}
          sourceHeight={edit.sourceHeight}
          crop={edit.draft.crop}
          scale={edit.draft.scale}
          effect={edit.draft.effect}
          controls={edit.adjust}
          onPictureChange={setPicture}
          onShowingChange={setCovered}
        />
        {!comparing && (edit.draft.masks.length > 0 || edit.maskActive) && !edit.adjust.zoomed && (
          <MaskOverlay
            mediaRef={imageRef}
            src={shown}
            masks={edit.draft.masks}
            selectedId={edit.selectedMaskId}
            sourceWidth={edit.sourceWidth}
            sourceHeight={edit.sourceHeight}
            orientation={edit.orientation}
            disabled={disabled}
            interactive={edit.maskActive}
            picture={picture}
            onSelect={edit.selectMask}
            onChange={edit.setMaskRect}
            onAdd={!edit.maskLimitReached ? edit.addMask : undefined}
            onRemove={edit.removeMask}
          />
        )}
        {!comparing && edit.fillActive && (
          <FillOverlay
            mediaRef={imageRef}
            sourceWidth={edit.sourceWidth}
            sourceHeight={edit.sourceHeight}
            orientation={edit.orientation}
            strokes={fill.strokes}
            brushRadius={fill.brushRadius}
            erasing={fill.brushMode === "erase"}
            interactive={!disabled && edit.ready && fill.canPaint}
            showStrokes={fill.candidate === null}
            working={fill.generating}
            onCompare={comparable ? fill.setShowBefore : undefined}
            onStroke={fill.addStroke}
          />
        )}
        {!comparing && edit.cropActive && (
          <CropOverlay
            mediaRef={imageRef}
            crop={edit.draft.crop}
            sourceWidth={edit.sourceWidth}
            sourceHeight={edit.sourceHeight}
            aspectRatio={edit.aspectRatio}
            orientation={edit.orientation}
            disabled={disabled}
            onCropChange={edit.setCrop}
          />
        )}
      </div>
      {zoomed && <ZoomBadge percent={zoom.percent} onFit={zoom.reset} />}
    </div>
  );
}
