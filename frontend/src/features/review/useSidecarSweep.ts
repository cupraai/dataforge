import { createElement, useCallback, useMemo, useState } from "react";
import { deleteSidecars } from "@/features/review/sidecars";
import { sidecarSweepOutcome } from "@/features/review/sidecarSweep";
import {
  SidecarSweepDialog,
  type SidecarSweepDialogProps,
} from "@/features/review/SidecarSweepDialog";
import { formatApiError } from "@/shared/api/http";
import { useNotify } from "@/shared/notifications/notifications";
import type { OverlayComponentProps } from "@/shared/overlays/overlayStore";
import { useOverlaySlot } from "@/shared/overlays/useOverlaySlot";
import type { SidecarKind } from "@/shared/types";

type SidecarSweepOverlayProps = SidecarSweepDialogProps & OverlayComponentProps;

function SidecarSweepOverlay({ onClose: _onClose, ...props }: SidecarSweepOverlayProps) {
  return createElement(SidecarSweepDialog, props);
}

export interface UseSidecarSweepOptions {
  folderPath: string | undefined;
  folderLabel: string;
  issueCount: number;
  duplicateCount: number;
  qualityCount: number;
  emptyCaptionCount: number;
  onSwept: () => void | Promise<void>;
}

export function useSidecarSweep({
  folderPath,
  folderLabel,
  issueCount,
  duplicateCount,
  qualityCount,
  emptyCaptionCount,
  onSwept,
}: UseSidecarSweepOptions) {
  const notify = useNotify();
  const [pending, setPending] = useState<SidecarKind | null>(null);
  const [busy, setBusy] = useState(false);

  const counts = useMemo<Record<SidecarKind, number>>(
    () => ({
      issue: issueCount,
      duplicate: duplicateCount,
      quality: qualityCount,
      empty_caption: emptyCaptionCount,
    }),
    [duplicateCount, emptyCaptionCount, issueCount, qualityCount],
  );

  const openSweep = useCallback(
    (kind: SidecarKind) => {
      if (busy || !folderPath || counts[kind] === 0) return;
      setPending(kind);
    },
    [busy, counts, folderPath],
  );

  const cancelSweep = useCallback(() => {
    if (busy) return;
    setPending(null);
  }, [busy]);

  const confirmSweep = useCallback(async () => {
    if (!folderPath || !pending || busy) return;

    setBusy(true);

    try {
      const result = await deleteSidecars(folderPath, pending);
      setPending(null);
      // Refreshed before notifying, so the toast and the grid never disagree about
      // what is left.
      await onSwept();
      notify(sidecarSweepOutcome(result));
    } catch (error: unknown) {
      // Closed even on failure: leaving it open hands back a button that will only
      // fail the same way again.
      setPending(null);
      notify({ variant: "danger", message: formatApiError(error) });
    } finally {
      setBusy(false);
    }
  }, [busy, folderPath, notify, onSwept, pending]);

  const overlayProps = useMemo(
    () =>
      pending
        ? {
            pending,
            count: counts[pending],
            folderPath,
            folderLabel,
            busy,
            onConfirm: () => {
              void confirmSweep();
            },
            onCancel: cancelSweep,
          }
        : null,
    [busy, cancelSweep, confirmSweep, counts, folderLabel, folderPath, pending],
  );
  useOverlaySlot(SidecarSweepOverlay, overlayProps, {
    key: "sidecar-sweep",
    onDismiss: cancelSweep,
  });

  return useMemo(
    () => ({
      busy,
      counts,
      openSweep,
    }),
    [busy, counts, openSweep],
  );
}

export type SidecarSweepActions = ReturnType<typeof useSidecarSweep>;
