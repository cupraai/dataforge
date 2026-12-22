import { useCallback, useState } from "react";
import { useMediaQuery } from "@/shared/hooks/useMediaQuery";
import { readStored, writeStored } from "@/shared/lib/storage";

const HIDDEN_KEY = "workspace-sidebar-hidden";

function readHidden(): boolean {
  return readStored(HIDDEN_KEY) === "true";
}

export interface SidebarState {
  /** Whether the sidebar is shown (docked on wide windows, overlay below 1200 px). */
  open: boolean;
  /** True when the sidebar floats over the page with a scrim (< 1200 px). */
  overlay: boolean;
  toggle: () => void;
  show: () => void;
  hide: () => void;
}

/**
 * Owns sidebar visibility: open by default on wide windows (remembered), closed by default and
 * floating as a 264 px overlay below 1200 px.
 */
export function useSidebarState(): SidebarState {
  const [hiddenDesktop, setHiddenDesktop] = useState(readHidden);
  const [showNarrow, setShowNarrow] = useState(false);
  const narrow = useMediaQuery("(max-width: 1199px)");

  const open = narrow ? showNarrow : !hiddenDesktop;
  const overlay = narrow && showNarrow;

  const toggle = useCallback(() => {
    if (narrow) {
      setShowNarrow((current) => !current);
    } else {
      setHiddenDesktop((current) => {
        const next = !current;
        writeStored(HIDDEN_KEY, String(next));
        return next;
      });
    }
  }, [narrow]);

  const show = useCallback(() => {
    if (narrow) {
      setShowNarrow(true);
    } else {
      setHiddenDesktop(false);
      writeStored(HIDDEN_KEY, "false");
    }
  }, [narrow]);

  const hide = useCallback(() => {
    if (narrow) {
      setShowNarrow(false);
    } else {
      setHiddenDesktop(true);
      writeStored(HIDDEN_KEY, "true");
    }
  }, [narrow]);

  return { open, overlay, toggle, show, hide };
}
