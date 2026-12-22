import { useContext, useId, type KeyboardEvent } from "react";
import type { ImageFillControls } from "@/features/gallery/hooks/useImageFill";
import {
  BRUSH_FRACTION_STEP,
  BRUSH_MAX_FRACTION,
  BRUSH_MIN_FRACTION,
  type BrushMode,
} from "@/features/gallery/lib/fillMask";
import { holdToCompareProps } from "@/features/gallery/lib/holdToCompare";
import { MAX_FILL_INSTRUCTION_LENGTH } from "@/shared/constants";
import { useGlobalShortcut } from "@/shared/hooks/useGlobalShortcut";
import {
  iconCheck,
  iconEraser,
  iconLoader2,
  iconPencilLine,
  iconRefresh,
  iconSquareSplitHorizontal,
  iconUndo2,
  iconWandSparkles,
  iconX,
} from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { SHORTCUTS } from "@/shared/lib/shortcuts";
import type { FillPreset } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { DialogSuspendedContext } from "@/shared/ui/dialogSuspendedContext";
import { TextArea } from "@/shared/ui/Field";
import { Icon } from "@/shared/ui/Icon";
import { IconButton } from "@/shared/ui/IconButton";
import { SegmentedControl, type SegmentOption } from "@/shared/ui/SegmentedControl";
import { Tooltip } from "@/shared/ui/Tooltip";
import { EditorField, EditorSliderRow } from "./EditPanelParts";
import { FillStatusBar } from "./FillStatusBar";

const BRUSH_OPTIONS: ReadonlyArray<SegmentOption<BrushMode>> = [
  {
    value: "paint",
    label: "Paint",
    icon: iconPencilLine,
    hint: "Paint the selection",
    shortcut: SHORTCUTS.fillBrush,
  },
  {
    value: "erase",
    label: "Erase",
    icon: iconEraser,
    hint: "Erase the selection",
    shortcut: SHORTCUTS.fillEraser,
  },
];

const QUALITY_OPTIONS: ReadonlyArray<SegmentOption<FillPreset>> = [
  { value: "fast", label: "Fast", hint: "Fewer steps: quicker, a little less detail" },
  { value: "quality", label: "Quality", hint: "The full step count: slower, finer detail" },
];

interface FillToolsProps {
  fill: ImageFillControls;
  keptFills: number;
  disabled: boolean;
  onUndoFill: () => void;
}

/** Generative fill settings panel: 3-step guide, brush, instruction, quality, and keep/retry. */
export function FillTools({ fill, keptFills, disabled, onUndoFill }: FillToolsProps) {
  const instructionId = useId();
  const suspended = useContext(DialogSuspendedContext);
  const deciding = fill.candidate !== null;
  const paintLocked = disabled || !fill.canPaint || suspended;
  const requestLocked = disabled || fill.generating;
  const hasStrokes = fill.strokes.length > 0;
  const canUndoStroke = !paintLocked && hasStrokes;

  const paintKeys = { enabled: !paintLocked, whenLocked: true };
  useGlobalShortcut(SHORTCUTS.fillBrush, () => fill.setBrushMode("paint"), paintKeys);
  useGlobalShortcut(SHORTCUTS.fillEraser, () => fill.setBrushMode("erase"), paintKeys);
  useGlobalShortcut(
    SHORTCUTS.fillBrushSize,
    (event) => fill.stepBrush(event.key === "]" ? 1 : -1),
    paintKeys,
  );
  useGlobalShortcut(SHORTCUTS.fillUndoStroke, () => fill.undoStroke(), {
    ...paintKeys,
    enabled: canUndoStroke,
  });

  const onInstructionKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (fill.canGenerate) fill.generate();
  };

  const step1Active = !hasStrokes && !deciding && !fill.generating;
  const step2Active = hasStrokes && !deciding && !fill.generating;
  const step3Active = deciding;

  return (
    <>
      <ol className="editor-how">
        <li className={classNames("editor-how__step", step1Active && "editor-how__step--active")}>
          Paint over what should change, with its edge and shadow.
        </li>
        <li className={classNames("editor-how__step", step2Active && "editor-how__step--active")}>
          Describe what should appear, or leave it empty to remove it.
        </li>
        <li className={classNames("editor-how__step", step3Active && "editor-how__step--active")}>
          Keep the result or try again.
        </li>
      </ol>

      <FillStatusBar fill={fill} />

      {!deciding && (
        <>
          <div className="editor-row">
            <SegmentedControl
              label="Brush"
              size="sm"
              value={fill.brushMode}
              options={BRUSH_OPTIONS}
              disabled={paintLocked}
              onChange={fill.setBrushMode}
            />
            <IconButton
              icon={iconUndo2}
              label="Undo stroke"
              tooltip="Undo stroke"
              shortcut={SHORTCUTS.fillUndoStroke}
              variant="ghost"
              size="sm"
              disabled={!canUndoStroke}
              onClick={fill.undoStroke}
            />
            <Button
              variant="text"
              size="sm"
              disabled={paintLocked || !hasStrokes}
              onClick={fill.clearStrokes}
            >
              Clear
            </Button>
          </div>

          <EditorSliderRow
            label="Brush size"
            min={BRUSH_MIN_FRACTION}
            max={BRUSH_MAX_FRACTION}
            step={BRUSH_FRACTION_STEP}
            origin={BRUSH_MIN_FRACTION}
            value={fill.brushFraction}
            display={`${fill.brushRadius * 2} px`}
            disabled={paintLocked}
            onChange={fill.setBrushFraction}
          />
        </>
      )}

      <EditorField label="Instruction" htmlFor={instructionId}>
        <TextArea
          id={instructionId}
          rows={2}
          aria-label="Instruction"
          placeholder="Empty removes it"
          maxLength={MAX_FILL_INSTRUCTION_LENGTH}
          value={fill.instruction}
          disabled={requestLocked}
          onChange={(event) => fill.setInstruction(event.currentTarget.value)}
          onKeyDown={onInstructionKey}
        />
      </EditorField>

      <EditorField label="Quality">
        <SegmentedControl
          label="Quality"
          size="sm"
          stretch
          value={fill.preset}
          options={QUALITY_OPTIONS}
          disabled={requestLocked}
          onChange={fill.setPreset}
        />
      </EditorField>

      {fill.generating ? (
        <div className="editor-fill-gen">
          <Button
            size="sm"
            disabled={disabled || fill.progress === "starting"}
            onClick={fill.cancel}
          >
            <Icon icon={iconLoader2} spin />
            Cancel
          </Button>
        </div>
      ) : deciding ? (
        <div className="editor-row">
          <Button
            icon={iconCheck}
            variant="primary"
            size="sm"
            disabled={disabled || fill.candidateStale}
            onClick={fill.keep}
          >
            Keep fill
          </Button>
          <Button
            icon={iconRefresh}
            size="sm"
            disabled={disabled || !fill.canGenerate}
            onClick={fill.generate}
          >
            Regenerate
          </Button>
          <Tooltip content="Hold to see the original">
            <Button
              icon={iconSquareSplitHorizontal}
              size="sm"
              aria-pressed={fill.showBefore}
              disabled={disabled || fill.candidateStale}
              {...holdToCompareProps(fill.setShowBefore)}
            >
              Before
            </Button>
          </Tooltip>
          <Button variant="text" icon={iconX} size="sm" disabled={disabled} onClick={fill.discard}>
            Discard
          </Button>
        </div>
      ) : (
        <Button
          icon={iconWandSparkles}
          variant="primary"
          size="sm"
          className="editor-action-start"
          disabled={disabled || !fill.canGenerate}
          onClick={fill.generate}
        >
          Generate
        </Button>
      )}

      {keptFills > 0 && (
        <>
          <hr className="editor__rule" />
          <div className="editor-linerow">
            <span className="editor-hint">
              {keptFills === 1 ? "1 kept fill" : `${keptFills} kept fills`}
            </span>
            <Button
              icon={iconUndo2}
              size="sm"
              disabled={disabled || fill.generating || deciding}
              onClick={onUndoFill}
            >
              Undo last fill
            </Button>
          </div>
        </>
      )}
    </>
  );
}
