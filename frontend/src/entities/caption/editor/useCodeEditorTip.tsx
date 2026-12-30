import { useCallback, useEffect, useRef, useState, type MouseEvent } from "react";
import { AnchoredLayer } from "@/shared/ui/AnchoredLayer";

const TIP_DELAY_MS = 400;

/** Names a CodeMirror widget or mark under the pointer; they live outside React's `Tooltip`. */
export function useCodeEditorTip() {
  const anchorRef = useRef<HTMLElement | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [label, setLabel] = useState<string | null>(null);

  const hide = useCallback(() => {
    clearTimeout(timerRef.current);
    anchorRef.current = null;
    setLabel(null);
  }, []);
  useEffect(() => () => clearTimeout(timerRef.current), []);

  const show = (event: MouseEvent<HTMLElement>) => {
    const target =
      event.target instanceof Element ? event.target.closest<HTMLElement>("[data-tip]") : null;
    if (target === anchorRef.current) return;
    hide();
    if (!target) return;
    anchorRef.current = target;
    timerRef.current = setTimeout(() => setLabel(target.dataset.tip ?? null), TIP_DELAY_MS);
  };

  return {
    handlers: { onMouseOver: show, onMouseLeave: hide, onMouseDownCapture: hide },
    bubble: (
      <AnchoredLayer
        anchorRef={anchorRef}
        open={label !== null}
        placement="bottom-center"
        offset={8}
        gutter={8}
        className="tooltip__bubble"
        role="tooltip"
      >
        {label}
        <span className="tooltip__arrow" aria-hidden="true" />
      </AnchoredLayer>
    ),
  };
}
