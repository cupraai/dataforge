import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useColorSample } from "@/entities/edit/useColorSample";
import type { ImageEdit } from "@/features/editing/image/useImageEdit";
import { changedAdjustCount, formatEffect, isAdjustIdentity } from "@/entities/edit/colorAdjust";
import { isIdentityCrop } from "@/shared/geometry/crop";
import {
  formatRotation,
  scaleForLongSide,
  scaleForTargetHeight,
  scaleForTargetWidth,
  swapsAxes,
} from "@/features/editing/image/imageEdit";
import {
  iconCrop,
  iconOpacity,
  iconPaintBucket,
  iconSliders,
  iconSwatchBook,
} from "@/shared/icons";
import { formatDimensions, formatMegapixelsPrecise } from "@/shared/lib/format";
import { AdjustTools } from "@/entities/edit/ui/AdjustTools";
import {
  ApplyProgress,
  CropAndSizeTools,
  MaskTools,
  OutputNote,
  OutputSummary,
} from "@/entities/edit/ui/EditPanelParts";
import {
  EditorWorkspace,
  type EditorChangeChip,
  type EditorRailTool,
} from "@/features/editing/EditorWorkspace";
import { EffectTools } from "@/entities/edit/ui/EffectTools";
import { FillTools } from "./FillTools";

type ToolId = "crop" | "color" | "effects" | "masks" | "fill";

const TOOLS: ReadonlyArray<EditorRailTool<ToolId>> = [
  { id: "crop", railLabel: "Crop", title: "Crop and size", icon: iconCrop },
  { id: "color", railLabel: "Color", title: "Color", icon: iconSliders },
  { id: "effects", railLabel: "Effects", title: "Effects", icon: iconSwatchBook },
  { id: "masks", railLabel: "Masks", title: "Masks", icon: iconOpacity },
  { id: "fill", railLabel: "Fill", title: "Generative fill", icon: iconPaintBucket },
];

// Fill binds `1` to 100% stage zoom, so the rail leaves that digit alone while Fill is active.
const FILL_ZOOM_DIGITS: ReadonlySet<number> = new Set([1]);

interface ImageEditPanelProps {
  edit: ImageEdit;
  busy: boolean;
  onRevertRequested: () => void;
  /** File name shown bold in the 54px footer. */
  fileName?: string;
  /** Preview URL sampled for the live ColorGraph and Effects thumbnails. */
  sampleSrc?: string;
  /** Media stage rendered inside the center well; omitted in compact hosts. */
  stage?: ReactNode;
  comparing?: boolean;
  onCompareChange?: (comparing: boolean) => void;
  onClose?: () => void;
}

export function ImageEditPanel({
  edit,
  busy,
  onRevertRequested,
  fileName,
  sampleSrc,
  stage,
  comparing = false,
  onCompareChange,
  onClose,
}: ImageEditPanelProps) {
  const [activeTool, setActiveTool] = useState<ToolId>("crop");

  const locked = !edit.ready || busy || edit.applying;
  const source = useMemo(
    () => ({ width: edit.sourceWidth, height: edit.sourceHeight }),
    [edit.sourceHeight, edit.sourceWidth],
  );

  const cropped = !isIdentityCrop(edit.draft.crop);
  const rotatedOrFlipped = edit.draft.rotate !== 0 || edit.draft.mirrorH || edit.draft.mirrorV;
  const resized = edit.draft.fit !== null || Math.abs(edit.draft.scale - 1) > 1e-6;
  const adjustCount = changedAdjustCount(edit.draft.adjust);

  const modified: Record<ToolId, boolean> = {
    crop: cropped || rotatedOrFlipped || resized,
    color: !isAdjustIdentity(edit.draft.adjust),
    effects: Boolean(edit.draft.effect),
    masks: edit.draft.masks.length > 0,
    fill: edit.draft.fills.length > 0,
  };

  const { setCropActive, setMaskActive, setFillActive } = edit;
  const { setActive: setAdjustActive, setComparing: setAdjustComparing } = edit.adjust;

  // Keyed on the tool rather than on the click, or the one the panel opens on is never armed.
  useEffect(() => {
    setCropActive(activeTool === "crop");
    setMaskActive(activeTool === "masks");
    setAdjustActive(activeTool === "color");
    setFillActive(activeTool === "fill");
  }, [activeTool, setAdjustActive, setCropActive, setFillActive, setMaskActive]);

  const sample = useColorSample({
    imageSrc: sampleSrc,
    active: edit.ready && (activeTool === "color" || activeTool === "effects"),
  });

  const handleCompareChange = useCallback(
    (next: boolean) => {
      onCompareChange?.(next);
      setAdjustComparing(next);
    },
    [onCompareChange, setAdjustComparing],
  );

  const chips = useMemo<EditorChangeChip<ToolId>[]>(() => {
    const list: EditorChangeChip<ToolId>[] = [];
    if (cropped) {
      list.push({
        key: "crop",
        label: "Crop",
        tool: "crop",
        onRemove: () => {
          if (edit.resetCrop) edit.resetCrop();
          else edit.selectAspect("original");
        },
      });
    }
    if (rotatedOrFlipped) {
      const parts = [
        edit.draft.rotate !== 0 ? `Turn ${formatRotation(edit.draft.rotate)}` : null,
        edit.draft.mirrorH || edit.draft.mirrorV ? "Flip" : null,
      ].filter(Boolean);
      list.push({
        key: "rotate",
        label: parts.join(", "),
        tool: "crop",
        onRemove: () => edit.resetRotateAndFlip?.(),
      });
    }
    if (resized) {
      const sizeLabel = edit.draft.fit
        ? `${edit.draft.fit.megapixels.toFixed(2)} MP`
        : `Scale ${Math.round(edit.draft.scale * 100)}%`;
      list.push({
        key: "size",
        label: sizeLabel,
        tool: "crop",
        onRemove: () => edit.setScale(1),
      });
    }
    if (adjustCount > 0) {
      list.push({
        key: "color",
        label: `Color, ${adjustCount}`,
        tool: "color",
        onRemove: edit.adjust.reset,
      });
    }
    if (edit.draft.effect) {
      list.push({
        key: "effects",
        label: formatEffect(edit.draft.effect),
        tool: "effects",
        onRemove: () => edit.setEffect(null),
      });
    }
    if (edit.draft.masks.length > 0) {
      const n = edit.draft.masks.length;
      list.push({
        key: "masks",
        label: n === 1 ? "1 mask" : `${n} masks`,
        tool: "masks",
        onRemove: edit.clearMasks,
      });
    }
    if (edit.draft.fills.length > 0) {
      const n = edit.draft.fills.length;
      list.push({
        key: "fills",
        label: n === 1 ? "1 fill" : `${n} fills`,
        tool: "fill",
        onRemove: () => {
          if (edit.clearFills) edit.clearFills();
          else edit.undoFill();
        },
      });
    }
    return list;
  }, [adjustCount, cropped, edit, resized, rotatedOrFlipped]);

  const anyChanged = Object.values(modified).some(Boolean);

  return (
    <EditorWorkspace
      label="Image editing"
      fileName={fileName}
      tools={TOOLS}
      activeTool={activeTool}
      onSelectTool={setActiveTool}
      reservedDigits={activeTool === "fill" ? FILL_ZOOM_DIGITS : undefined}
      modified={modified}
      locked={locked}
      stage={stage}
      canUndo={edit.canUndo}
      canRedo={edit.canRedo}
      onUndo={edit.undoDraft}
      onRedo={edit.redoDraft}
      comparing={comparing}
      compareDisabled={!anyChanged}
      onCompareChange={handleCompareChange}
      output={
        edit.ready ? (
          <OutputSummary
            from={formatDimensions(edit.sourceWidth, edit.sourceHeight)}
            to={formatDimensions(edit.outputWidth, edit.outputHeight)}
            detail={formatMegapixelsPrecise(edit.outputWidth, edit.outputHeight)}
          />
        ) : (
          <OutputNote>The tools load with the image.</OutputNote>
        )
      }
      chips={chips}
      hasBackup={edit.hasBackup}
      dirty={edit.dirty}
      pending={edit.pending}
      applying={edit.applying}
      applyingNode={<ApplyProgress label="Saving" />}
      onApply={edit.apply}
      onRevertRequested={onRevertRequested}
      onClose={onClose}
      onResetDraft={edit.resetDraft}
    >
      {activeTool === "crop" && (
        <CropAndSizeTools
          aspectId={edit.aspectId}
          crop={edit.draft.crop}
          source={source}
          ratio={edit.aspectRatio}
          quarterTurn={swapsAxes(edit.draft.rotate)}
          scale={edit.draft.scale}
          fit={edit.draft.fit}
          sizeIntent={edit.sizeIntent}
          outputWidth={edit.outputWidth}
          outputHeight={edit.outputHeight}
          disabled={locked}
          onSelectAspect={edit.selectAspect}
          onCrop={edit.setCrop}
          onScale={edit.setScale}
          onLongSide={
            edit.setLongSide ??
            ((pixels) => edit.setScale(scaleForLongSide(source, edit.draft.crop, pixels)))
          }
          onFit={edit.setFit}
          onOutputWidth={(width) =>
            edit.setScale(scaleForTargetWidth(source, edit.draft.crop, edit.draft.rotate, width))
          }
          onOutputHeight={(height) =>
            edit.setScale(scaleForTargetHeight(source, edit.draft.crop, edit.draft.rotate, height))
          }
          orientationControls={{
            mirrorHActive: swapsAxes(edit.draft.rotate) ? edit.draft.mirrorV : edit.draft.mirrorH,
            mirrorVActive: swapsAxes(edit.draft.rotate) ? edit.draft.mirrorH : edit.draft.mirrorV,
            onRotateLeft: edit.rotateCounterClockwise,
            onRotateRight: edit.rotateClockwise,
            onFlipH: edit.toggleMirrorH,
            onFlipV: edit.toggleMirrorV,
          }}
        />
      )}

      {activeTool === "color" && (
        <AdjustTools
          controls={edit.adjust}
          effect={edit.draft.effect}
          samplePixels={sample.pixels}
          disabled={locked}
        />
      )}

      {activeTool === "effects" && (
        <EffectTools
          effect={edit.draft.effect}
          sample={sample}
          disabled={locked}
          onChange={edit.setEffect}
        />
      )}

      {activeTool === "masks" && (
        <MaskTools masks={edit} regions={edit.draft.masks} disabled={locked} />
      )}

      {activeTool === "fill" && (
        <FillTools
          fill={edit.fill}
          keptFills={edit.draft.fills.length}
          disabled={locked}
          onUndoFill={edit.undoFill}
        />
      )}
    </EditorWorkspace>
  );
}
