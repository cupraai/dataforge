import { useContext, useId, useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import { iconX, type AppIcon } from "@/shared/icons";
import { Icon } from "./Icon";
import { Button } from "./Button";
import { IconButton } from "./IconButton";
import { DialogScope, type DialogScopeInfo } from "./DialogScope";
import { DialogShell } from "./DialogShell";
import type { GuardedAction } from "@/shared/hooks/useDiscardChanges";
import { useLatestRef } from "@/shared/hooks/useLatestRef";
import type { ShortcutDefinition } from "@/shared/lib/shortcuts";
import { DialogSubmissionContext } from "./dialogSubmissionContext";
import { DialogCancelContext } from "./dialogCancelContext";
import { DialogSuspendedContext } from "./dialogSuspendedContext";

/** Ignore Enter still in flight from the keypress that opened the dialog. */
export const OPEN_GRACE_MS = 100;

function entersNewline(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  );
}

export interface DialogProps {
  title: string;
  /** Beside the title, such as the file the dialog is about. */
  subtitle?: string;
  /** Drawn before the title, such as the icon of the job the dialog starts. */
  icon?: AppIcon;
  scope?: DialogScopeInfo;
  /** Above the description, such as pictures of the files it is about. */
  lead?: ReactNode;
  description?: ReactNode;
  role?: "alertdialog" | "dialog";
  panelClassName?: string;
  busy?: boolean;
  suspended?: boolean;
  confirmDisabled?: boolean;
  onCancelAction?: (action: GuardedAction) => Promise<void>;
  onConfirm?: () => void;
  onClose: () => void;
  initialFocusRef?: RefObject<HTMLElement | null>;
  describedById?: string;
  footer?: ReactNode;
  children?: ReactNode;
}

export function Dialog({
  title,
  subtitle,
  icon,
  scope,
  lead,
  description,
  role = "dialog",
  panelClassName,
  busy = false,
  suspended = false,
  confirmDisabled = false,
  onCancelAction,
  onConfirm,
  onClose,
  initialFocusRef,
  describedById,
  footer,
  children,
}: DialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  const openedAtRef = useRef(0);
  const parentSuspended = useContext(DialogSuspendedContext);
  const confirm = () => {
    if (!busy && !confirmDisabled && !suspended && !parentSuspended) onConfirm?.();
  };
  const confirmRef = useLatestRef(confirm);

  useLayoutEffect(() => {
    openedAtRef.current = performance.now();
  }, []);

  return (
    <DialogShell
      block="dialog"
      role={role}
      panelClassName={panelClassName}
      labelledById={titleId}
      describedById={describedById ?? (description ? descriptionId : undefined)}
      onClose={onClose}
      onCancelAction={onCancelAction}
      onKeyDown={(event) => {
        if (
          event.defaultPrevented ||
          event.nativeEvent.isComposing ||
          event.key !== "Enter" ||
          event.shiftKey
        )
          return;
        if (entersNewline(event.target)) return;
        if (
          event.target instanceof Element &&
          event.target.closest("button, a[href], select, [role='button'], [role='combobox']")
        )
          return;
        if (performance.now() - openedAtRef.current < OPEN_GRACE_MS) return;
        event.preventDefault();
        // The same key press may just have applied a number that was being typed.
        confirmRef.current();
      }}
      busy={busy}
      suspended={suspended}
      scrollLock="dialog-open"
      backdropLabel="Close dialog"
      initialFocusRef={initialFocusRef}
    >
      <DialogSubmissionContext.Provider value={{ confirm, busy, disabled: confirmDisabled }}>
        <header className="dialog__header">
          <h2 id={titleId} className="dialog__title">
            {icon && <Icon icon={icon} className="dialog__title-icon" />}
            {title}
          </h2>
          {subtitle && <span className="dialog__subtitle">{subtitle}</span>}
          <IconButton
            icon={iconX}
            label="Close"
            variant="ghost"
            tooltip={false}
            onClick={onClose}
            disabled={busy}
          />
        </header>

        {scope && <DialogScope {...scope} />}

        {lead}

        {description && (
          <p id={descriptionId} className="dialog__description">
            {description}
          </p>
        )}

        {children}

        {footer && <footer className="dialog__actions">{footer}</footer>}
      </DialogSubmissionContext.Provider>
    </DialogShell>
  );
}

interface DialogActionsProps {
  confirmLabel: string;
  /** Key caps on the confirming button; the dialog that shows them listens for them. */
  confirmShortcut?: ShortcutDefinition;
  busyLabel?: string;
  cancelLabel?: string;
  confirmVariant?: "primary" | "warning" | "danger";
  busy?: boolean;
  confirmDisabled?: boolean;
  onConfirm?: () => void;
  onCancel: () => void;
}

export function DialogActions({
  confirmLabel,
  confirmShortcut,
  busyLabel,
  cancelLabel = "Cancel",
  confirmVariant = "primary",
  busy: standaloneBusy = false,
  confirmDisabled: standaloneDisabled = false,
  onConfirm,
  onCancel,
}: DialogActionsProps) {
  const request = useContext(DialogCancelContext);
  const submission = useContext(DialogSubmissionContext);
  const busy = submission?.busy ?? standaloneBusy;
  const confirmDisabled = submission?.disabled ?? standaloneDisabled;
  return (
    <>
      <Button
        disabled={busy}
        onClick={() => {
          if (request) void request(onCancel);
          else onCancel();
        }}
      >
        {cancelLabel}
      </Button>
      <Button
        // Solid, so what deletes never looks like the quiet button beside it.
        variant={confirmVariant === "danger" ? "danger-solid" : confirmVariant}
        busy={busy}
        disabled={confirmDisabled}
        shortcut={confirmShortcut}
        busyLabel={busyLabel}
        onClick={submission?.confirm ?? (() => onConfirm?.())}
      >
        {confirmLabel}
      </Button>
    </>
  );
}
