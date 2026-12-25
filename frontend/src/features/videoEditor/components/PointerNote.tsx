import { useContext } from "react";
import { createPortal } from "react-dom";
import { classNames } from "@/shared/lib/classNames";
import { DialogHostContext } from "@/shared/ui/dialogHostContext";

export interface PointerNoteState {
  text: string;
  /** The edit cannot be made there; the text says why. */
  refused: boolean;
  x: number;
  y: number;
}

/** How far right of the pointer the note starts, and how wide it gets, in pixels. */
const BESIDE_PX = 14;
const WIDEST_PX = 300;
const ABOVE_PX = 34;

/** What a drag does right now, beside the pointer, where the eyes are. */
export function PointerNote({ text, refused, x, y }: PointerNoteState) {
  const host = useContext(DialogHostContext);
  // The note names what the clips already show, so it is not read out on every pixel.
  return createPortal(
    <p
      className={classNames("video-timeline__note", refused && "video-timeline__note--refused")}
      style={{
        left: Math.min(x + BESIDE_PX, window.innerWidth - WIDEST_PX),
        top: Math.max(4, y - ABOVE_PX),
      }}
      aria-hidden="true"
    >
      {text}
    </p>,
    host?.current ?? document.body,
  );
}
