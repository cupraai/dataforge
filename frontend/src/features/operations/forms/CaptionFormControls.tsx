import { useId } from "react";
import { formatModelName, type VisionLlmInfo } from "@/entities/service/visionLlm";
import {
  THINKING_LABELS,
  UNKNOWN_THINKING_CHOICES,
  supportedThinking,
} from "@/entities/service/thinking";
import type { CaptionFormat, Thinking } from "@/shared/types";
import { Checkbox } from "@/shared/ui/Checkbox";
import { SegmentedControl, type SegmentOption } from "@/shared/ui/SegmentedControl";

const CAPTION_FORMAT_OPTIONS: readonly SegmentOption<CaptionFormat>[] = [
  { value: "text", label: "Prose" },
  { value: "ideogram", label: "Ideogram 4 JSON" },
];

export function CaptionFormatField({
  value,
  disabled,
  onChange,
}: {
  value: CaptionFormat;
  disabled?: boolean;
  onChange: (value: CaptionFormat) => void;
}) {
  const labelId = useId();
  return (
    <div className="field">
      <span id={labelId} className="field__label">
        Format
      </span>
      <SegmentedControl
        labelledBy={labelId}
        value={value}
        options={CAPTION_FORMAT_OPTIONS}
        stretch
        disabled={disabled}
        onChange={onChange}
      />
    </div>
  );
}

export function ThinkingControls({
  thinking,
  preserveThinking,
  visionInfo,
  visionReady,
  disabled,
  onChangeThinking,
  onChangePreserve,
}: {
  thinking: Thinking;
  preserveThinking: boolean;
  visionInfo: VisionLlmInfo | null;
  visionReady: boolean;
  disabled?: boolean;
  onChangeThinking: (thinking: Thinking) => void;
  onChangePreserve: (preserve: boolean) => void;
}) {
  const labelId = useId();
  const choices = visionInfo?.thinkingChoices ?? UNKNOWN_THINKING_CHOICES;
  const effective = supportedThinking(thinking, choices);
  const modelName =
    visionInfo?.reachable && visionInfo.loaded && visionInfo.servedModel
      ? formatModelName(visionInfo.servedModel)
      : "";

  return (
    <>
      <div className="field">
        <div className="field__label-row">
          <span id={labelId} className="field__label">
            Thinking
          </span>
          {modelName && <span className="job-form__model-name">{modelName}</span>}
        </div>
        {!visionReady ? (
          <div
            className="thinking-choice__loading"
            role="status"
            aria-label="Loading the model's thinking choices..."
          />
        ) : (
          <SegmentedControl
            labelledBy={labelId}
            value={effective}
            options={choices.map((choice) => ({ value: choice, label: THINKING_LABELS[choice] }))}
            stretch
            disabled={disabled || choices.length === 1}
            onChange={onChangeThinking}
          />
        )}
      </div>
      <Checkbox
        variant="switch"
        label="Preserve thinking"
        hint="Keeps earlier reasoning in the prompt."
        checked={preserveThinking && effective !== "off"}
        disabled={disabled || effective === "off"}
        onChange={onChangePreserve}
      />
    </>
  );
}
