import { useId } from "react";
import { SegmentedControl } from "@/shared/ui/SegmentedControl";
import type { ThinkingChoice } from "@/features/automation/hooks/useThinking";
import { THINKING_LABELS } from "@/features/automation/lib/thinking";

interface ThinkingSelectorProps {
  thinking: ThinkingChoice;
  disabled?: boolean;
}

/** The Thinking row of the vision-LLM job dialogs. */
export function ThinkingSelector({ thinking, disabled = false }: ThinkingSelectorProps) {
  const { value, choices, loading, onChange } = thinking;
  const labelId = useId();

  return (
    <div className="field">
      <span id={labelId} className="field__label">
        Thinking
      </span>
      {loading ? (
        <div
          className="thinking-choice__loading skeleton-shimmer"
          role="status"
          aria-label="Loading the model's thinking choices..."
        />
      ) : (
        <SegmentedControl
          labelledBy={labelId}
          value={value}
          options={choices.map((choice) => ({ value: choice, label: THINKING_LABELS[choice] }))}
          stretch
          disabled={disabled || choices.length === 1}
          onChange={onChange}
        />
      )}
    </div>
  );
}
