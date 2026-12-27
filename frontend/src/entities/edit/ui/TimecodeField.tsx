import { useState } from "react";
import { classNames } from "@/shared/lib/classNames";
import { Tooltip } from "@/shared/ui/Tooltip";
import { parseTimecode } from "@/features/videoEditor/lib/timecode";
import { formatTimecode } from "@/features/videoEditor/lib/timeline";

const HINT = "Type a timecode, frames (36f), seconds (1.5s), or +12 / -3 frames; Enter applies.";

interface TimecodeFieldProps {
  label: string;
  value: number;
  frameRate: number;
  /** Seconds on the frame grid; called when the field is left changed, as Enter does. */
  onCommit: (seconds: number) => void;
  className?: string;
  disabled?: boolean;
}

/**
 * A time shown as the editor shows it, and typed back exactly: Enter applies it and gives the keys
 * back to the editor, Escape puts the old one back.
 */
export function TimecodeField({
  label,
  value,
  frameRate,
  onCommit,
  className,
  disabled = false,
}: TimecodeFieldProps) {
  const shown = formatTimecode(value, frameRate);
  // From the focus on the field holds still, while the time it shows may run on.
  const [draft, setDraft] = useState<{ text: string; from: string } | null>(null);
  const [invalid, setInvalid] = useState(false);
  const text = draft?.text ?? shown;

  /** The typed time; null for one that cannot be read, undefined for none. */
  const typed = (): number | null | undefined => {
    if (!draft || draft.text.trim() === draft.from) return undefined;
    const seconds = parseTimecode(draft.text, frameRate, value);
    return seconds !== null && seconds >= 0 ? seconds : null;
  };
  const start = () => {
    setDraft({ text: shown, from: shown });
    setInvalid(false);
  };
  return (
    <Tooltip content={invalid ? `Not a time this field can read. ${HINT}` : HINT}>
      <input
        className={classNames("video-editor__timecode-field", className)}
        value={text}
        aria-label={label}
        aria-invalid={invalid || undefined}
        spellCheck={false}
        autoComplete="off"
        disabled={disabled}
        onFocus={(event) => {
          start();
          event.currentTarget.select();
        }}
        onChange={(event) => {
          setDraft({ text: event.target.value, from: draft?.from ?? shown });
          setInvalid(false);
        }}
        onBlur={() => {
          const seconds = typed();
          if (typeof seconds === "number") onCommit(seconds);
          setDraft(null);
          setInvalid(false);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            if (typed() === null) setInvalid(true);
            else event.currentTarget.blur();
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            start();
          }
        }}
      />
    </Tooltip>
  );
}
