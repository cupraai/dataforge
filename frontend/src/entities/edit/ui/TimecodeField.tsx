import { useRef, useState } from "react";
import { useScrub } from "@/shared/hooks/useScrub";
import { classNames } from "@/shared/lib/classNames";
import { Tooltip } from "@/shared/ui/Tooltip";
import { formatTimecode, parseTimecode } from "@/entities/edit/timecode";

const HINT = "Type a timecode, frames (36f), seconds (1.5s), or +12 / -3 frames; Enter applies.";
const SCRUB_HINT = `Drag sideways to change it frame by frame. ${HINT}`;

interface TimecodeFieldProps {
  label: string;
  value: number;
  frameRate: number;
  /** Seconds on the frame grid; `final` is false while the time is being dragged. */
  onCommit: (seconds: number, final: boolean) => void;
  /** Lets a drag and the arrow keys move the time by frames. */
  scrub?: boolean;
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
  scrub = false,
  className,
  disabled = false,
}: TimecodeFieldProps) {
  const inputRef = useRef<HTMLInputElement>(null);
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
  const scrubs = scrub && !disabled;
  const move = (seconds: number, final: boolean) =>
    onCommit(Math.max(0, Math.round(seconds * frameRate)) / frameRate, final);
  const scrubProps = useScrub({
    inputRef,
    value,
    nudge: 1 / frameRate,
    disabled: !scrubs,
    onScrub: move,
    onCancel: (before) => onCommit(before, true),
  });
  const hint = scrub ? SCRUB_HINT : HINT;
  return (
    <Tooltip content={invalid ? `Not a time this field can read. ${HINT}` : hint}>
      <input
        {...scrubProps}
        ref={inputRef}
        className={classNames(
          "video-editor__timecode-field",
          scrubs && "video-editor__timecode-field--scrub",
          className,
        )}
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
          if (typeof seconds === "number") onCommit(seconds, true);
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
          } else if (scrub && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
            event.preventDefault();
            const frames = (event.shiftKey ? 10 : 1) * (event.key === "ArrowUp" ? 1 : -1);
            setDraft(null);
            setInvalid(false);
            move(value + frames / frameRate, true);
          }
        }}
      />
    </Tooltip>
  );
}
