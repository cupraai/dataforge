import { useContext, useState } from "react";
import { useBlocker } from "@tanstack/react-router";
import type { LeaveUnsavedProjectDialogProps } from "@/entities/project/ui/LeaveUnsavedProjectDialog";
import type { StoredProjectState } from "@/entities/project/useStoredProject";
import { useDialogNavigationDraft } from "@/shared/hooks/useDialogNavigationDraft";
import { useLatestRef } from "@/shared/hooks/useLatestRef";
import { DialogNavigationContext } from "@/shared/ui/dialogNavigationContext";

type LeavingState = Pick<
  StoredProjectState<unknown>,
  "saveState" | "saveError" | "flush" | "saveAsCopy" | "discard"
>;

interface LeaveProjectOptions {
  /** Whether the project stays open at this route, so going there leaves nothing. */
  staysOpenAt: (routeId: string) => boolean;
  /** Runs before the save, such as stopping playback. */
  beforeLeave?: () => void;
  onExit: () => void;
}

/**
 * Every way out of an open project saves first; when that fails, the user decides. A reload or
 * a closed tab gets the browser's prompt instead.
 */
export function useLeaveProject(
  state: LeavingState,
  { staysOpenAt, beforeLeave, onExit }: LeaveProjectOptions,
) {
  const [asking, setAsking] = useState(false);
  const navigation = useContext(DialogNavigationContext);

  /** Saves what is owed; when that fails, asks the user and resolves false. */
  const confirmLeave = async () => {
    beforeLeave?.();
    if (await state.flush()) return true;
    setAsking(true);
    return false;
  };
  const leave = (then: () => void) => void confirmLeave().then((saved) => saved && then());

  const owesSaveRef = useLatestRef(state.saveState !== "new" && state.saveState !== "saved");
  useDialogNavigationDraft({
    unsavedChanges: false,
    blocked: asking,
    beforeLeave: confirmLeave,
  });
  useBlocker({
    shouldBlockFn: ({ next, action }) => {
      if (staysOpenAt(next.routeId) || (navigation && action !== "PUSH" && action !== "REPLACE"))
        return false;
      return confirmLeave().then((saved) => !saved);
    },
    enableBeforeUnload: () => owesSaveRef.current,
  });

  const conflict = state.saveState === "conflict";
  /** The dialog to show while the user has to decide. */
  const promptProps: LeaveUnsavedProjectDialogProps | null = asking
    ? {
        saveError: state.saveError,
        conflict,
        onSave: () => (conflict ? state.saveAsCopy() : state.flush()),
        onExit: () => {
          state.discard();
          onExit();
        },
        onClose: () => setAsking(false),
      }
    : null;

  return { leave, promptProps };
}
