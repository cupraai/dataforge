import { useCallback, useEffect, type ReactNode } from "react";
import {
  schedulePrefetchDialogMedia,
  type DialogMediaPrefetchTarget,
} from "@/entities/asset/dialogMediaPrefetch";
import { iconChevronLeft, iconChevronRight, iconX } from "@/shared/icons";
import { isEditableTarget } from "@/shared/lib/isEditableTarget";
import { queueIndexAfter, queueStepFor } from "@/shared/lib/shortcuts";
import { DialogShell } from "@/shared/ui/DialogShell";
import { IconButton } from "@/shared/ui/IconButton";
import { ZoomableImage } from "@/shared/zoom/ZoomableImage";

export interface PagedMedia extends DialogMediaPrefetchTarget {
  alt: string;
}

interface MediaPagerDialogProps {
  media: readonly PagedMedia[];
  /** The dialog's accessible name. */
  label: string;
  title: string;
  /** What one of them is called, such as "sample". */
  itemWord: string;
  index: number;
  onIndexChange: (index: number) => void;
  onClose: () => void;
  /** Below the picture: what is known about the one on show. */
  children: ReactNode;
}

/** A read-only lightbox over a few pictures or clips that belong together. */
export function MediaPagerDialog({
  media,
  label,
  title,
  itemWord,
  index,
  onIndexChange,
  onClose,
  children,
}: MediaPagerDialogProps) {
  const goTo = useCallback(
    (offset: number) => {
      if (media.length === 0) return;
      onIndexChange((index + offset + media.length) % media.length);
    },
    [index, media.length, onIndexChange],
  );

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isEditableTarget(event)) return;

      const step = queueStepFor(event);
      if (!step || media.length === 0) return;
      event.preventDefault();
      if (step === "previous") goTo(-1);
      else if (step === "next") goTo(1);
      else onIndexChange(queueIndexAfter(step, index, media.length));
    };

    window.addEventListener("keydown", handleKey);
    return () => {
      window.removeEventListener("keydown", handleKey);
    };
  }, [goTo, index, media.length, onIndexChange]);

  // Warm the neighbours so navigation does not flash empty.
  useEffect(() => {
    const count = media.length;
    const current = media[index];
    if (!current || count < 2) return;

    const targets = new Map<string, DialogMediaPrefetchTarget>();
    for (const offset of [-1, 1]) {
      const neighbour = media[(index + offset + count) % count];
      if (neighbour.path !== current.path) targets.set(neighbour.path, neighbour);
    }
    return schedulePrefetchDialogMedia([...targets.values()]);
  }, [index, media]);

  const shown = media[index];
  if (!shown) return null;

  const hasSiblings = media.length > 1;
  return (
    <DialogShell
      block="media-pager-dialog"
      label={label}
      onClose={onClose}
      scrollLock="media-pager-dialog-open"
      backdropLabel={`Close ${itemWord} viewer`}
    >
      <header className="media-pager-dialog__header">
        <div className="media-pager-dialog__header-text">
          <h2 className="media-pager-dialog__title">{title}</h2>
          <span className="media-pager-dialog__counter">
            {index + 1} / {media.length}
          </span>
        </div>
        <IconButton icon={iconX} label="Close" variant="ghost" onClick={onClose} tooltip={false} />
      </header>

      <div className="media-pager-dialog__stage">
        {hasSiblings && (
          <IconButton
            icon={iconChevronLeft}
            label={`Previous ${itemWord}`}
            className="media-pager-dialog__nav media-pager-dialog__nav--prev"
            onClick={() => goTo(-1)}
            size="lg"
            shape="round"
            tooltip={false}
          />
        )}

        {shown.kind === "video" ? (
          <video
            key={shown.path}
            className="media-pager-dialog__video"
            src={shown.url}
            aria-label={shown.alt}
            controls
            autoPlay
            loop
            muted
            playsInline
          />
        ) : (
          <ZoomableImage
            key={shown.path}
            className="media-pager-dialog__media-wrap"
            imgClassName="media-pager-dialog__img"
            src={shown.url}
            alt={shown.alt}
          />
        )}

        {hasSiblings && (
          <IconButton
            icon={iconChevronRight}
            label={`Next ${itemWord}`}
            className="media-pager-dialog__nav media-pager-dialog__nav--next"
            onClick={() => goTo(1)}
            size="lg"
            shape="round"
            tooltip={false}
          />
        )}
      </div>

      <footer className="media-pager-dialog__footer">{children}</footer>
    </DialogShell>
  );
}
