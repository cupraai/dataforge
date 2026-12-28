import { getTopModalDialog } from "@/shared/lib/modalDialogs";

/** An open menu or picker, which has the keys to itself. */
const OPEN_POPUP = '.anchored[data-state="open"]:not([role="tooltip"])';

/** Whether the editor around ``frame`` gets the keys: no dialog lies over it, no menu is open. */
export function editorHasKeys(frame: HTMLElement | null): boolean {
  const dialog = frame?.closest("dialog");
  return getTopModalDialog() === dialog && !dialog?.querySelector(OPEN_POPUP);
}
