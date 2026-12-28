import type { ReactNode } from "react";
import type { PopupMenu } from "@/shared/hooks/usePopupMenu";
import { classNames } from "@/shared/lib/classNames";
import { DURATION_QUICK_MS } from "@/shared/lib/motion";
import { AnchoredLayer } from "@/shared/ui/AnchoredLayer";

interface StudioPopoverProps {
  popup: Pick<PopupMenu, "open" | "menuId" | "rootRef" | "panelRef">;
  label: string;
  placement?: "bottom-start" | "bottom-end";
  className?: string;
  children: ReactNode;
}

/** A small panel of settings or pictures, open beside what it is about. */
export function StudioPopover({
  popup,
  label,
  placement = "bottom-start",
  className,
  children,
}: StudioPopoverProps) {
  return (
    <AnchoredLayer
      anchorRef={popup.rootRef}
      floatingRef={popup.panelRef}
      open={popup.open}
      exitDuration={DURATION_QUICK_MS}
      id={popup.menuId}
      role="dialog"
      label={label}
      placement={placement}
      className={classNames("studio-popover", className)}
    >
      {children}
    </AnchoredLayer>
  );
}
