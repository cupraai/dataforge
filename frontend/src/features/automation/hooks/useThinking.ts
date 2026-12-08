import { useState } from "react";
import { useVisionLlmInfo } from "@/features/automation/hooks/useVisionLlmInfo";
import { UNKNOWN_THINKING_CHOICES, supportedThinking } from "@/features/automation/lib/thinking";
import type { Thinking } from "@/shared/types";

export interface ThinkingChoice {
  /** The choice to show and submit. */
  value: Thinking;
  /** The loaded model's choices, weakest first. */
  choices: readonly Thinking[];
  /** The server has not answered yet. */
  loading: boolean;
  changed: boolean;
  onChange: (thinking: Thinking) => void;
}

/** A job dialog's thinking, limited to what the loaded model's chat template offers. */
export function useThinking(initial: Thinking): ThinkingChoice {
  const [chosen, setChosen] = useState(initial);
  const { info, ready } = useVisionLlmInfo();
  const offered = info?.thinkingChoices ?? null;
  const choices = offered ?? UNKNOWN_THINKING_CHOICES;
  const value = supportedThinking(chosen, choices);
  return {
    value,
    choices,
    loading: !ready,
    // Swapping in the model's strongest choice is not an unsaved edit.
    changed: value !== supportedThinking(initial, choices),
    onChange: setChosen,
  };
}
