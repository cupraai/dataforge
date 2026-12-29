import { useContext, type CSSProperties, type ReactNode, type RefObject } from "react";
import { useMediaQuery } from "@/shared/hooks/useMediaQuery";
import { classNames } from "@/shared/lib/classNames";
import { DialogSuspendedContext } from "./dialogSuspendedContext";

/** Below this width the docked inspector floats over the gallery with a dimmed backdrop. */
export const INSPECTOR_OVERLAY_QUERY = "(max-width: 979px)";

interface InspectorPanelProps {
  block: string;
  label?: string;
  onClose?: () => void;
  busy?: boolean;
  suspended?: boolean;
  style?: CSSProperties;
  panelRef?: RefObject<HTMLDivElement | null>;
  children: ReactNode;
}

/** A docked inspector participates in the page's focus order and never acquires modality. */
export function InspectorPanel({
  block,
  label,
  onClose,
  busy = false,
  suspended: locallySuspended = false,
  style,
  panelRef,
  children,
}: InspectorPanelProps) {
  const contextSuspended = useContext(DialogSuspendedContext);
  const backdropDisabled = busy || contextSuspended || locallySuspended;
  const overlay = useMediaQuery(INSPECTOR_OVERLAY_QUERY);

  return (
    <>
      {overlay && onClose && (
        <button
          type="button"
          className={`${block}__inline-backdrop`}
          aria-hidden="true"
          tabIndex={-1}
          disabled={backdropDisabled}
          onClick={onClose}
        />
      )}
      <aside
        className={classNames(block, `${block}--inline`, overlay && `${block}--overlay`)}
        aria-label={label}
        style={style}
        aria-hidden={contextSuspended || undefined}
        inert={contextSuspended}
      >
        <div ref={panelRef} className={`${block}__panel`} tabIndex={-1}>
          {children}
        </div>
      </aside>
    </>
  );
}
