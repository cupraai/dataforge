import { Button } from "@/shared/ui/Button";
import { IconButton } from "@/shared/ui/IconButton";
import { DiscardChangesDialog } from "@/shared/ui/DiscardChangesDialog";
import { useCallback, useContext, useEffect, useMemo, useState, type CSSProperties } from "react";
import { dismissDuplicateGroup, resolveDuplicateGroup } from "@/features/gallery/api/duplicates";
import {
  KEEPER_REASON_LABEL,
  chooseKeeper,
  type KeeperReason,
  duplicateGridColumns,
} from "@/features/gallery/lib/duplicates";
import { useDeleteLeftoversNotice } from "@/features/gallery/hooks/useDeleteLeftoversNotice";
import { useDeleteUndoNotice } from "@/features/gallery/hooks/useDeleteUndoNotice";
import { isVideo } from "@/features/gallery/lib/itemKind";
import { galleryItemMediaUrl } from "@/features/gallery/lib/thumbnail";
import { formatApiError } from "@/shared/api/http";
import {
  formatCount,
  formatFileSize,
  formatMegapixels,
  formatModifiedAt,
} from "@/shared/lib/format";
import { classNames } from "@/shared/lib/classNames";
import { iconCheck, iconTrash2, iconTriangleAlert, iconX } from "@/shared/icons";
import { ConfirmDialog } from "@/shared/ui/ConfirmDialog";
import { useDiscardChanges } from "@/shared/hooks/useDiscardChanges";
import { Icon } from "@/shared/ui/Icon";
import { DialogShell } from "@/shared/ui/DialogShell";
import type { DuplicateGroup, GalleryItem } from "@/shared/types";
import { useChanged } from "@/shared/hooks/useChanged";
import { trashName } from "@/shared/lib/platform";
import { Tooltip } from "@/shared/ui/Tooltip";
import { DialogSuspendedContext } from "@/shared/ui/dialogSuspendedContext";
import { isEditableTarget } from "@/shared/lib/isEditableTarget";
import {
  matchesShortcut,
  pressedDigit,
  queueIndexAfter,
  queueStepFor,
  SHORTCUTS,
} from "@/shared/lib/shortcuts";

type PendingAction = "resolve" | "dismiss" | null;

interface DuplicateResolverDialogProps {
  groups: DuplicateGroup[];
  index: number;
  onClose: () => void;
  onIndexChange: (index: number) => void;
  deletesToTrash: boolean;
  /** After each settled group, with the files it deleted; none when it was dismissed. */
  onResolved: (deletedPaths: string[]) => void;
  /** After an Undo put deleted files back. */
  onRestored: () => void;
}

export function DuplicateResolverDialog({
  groups,
  index,
  onClose,
  onIndexChange,
  deletesToTrash,
  onResolved,
  onRestored,
}: DuplicateResolverDialogProps) {
  // Frozen at mount: resolving a group removes files and would reshuffle it under the index.
  const [queue, setQueue] = useState(() => groups);
  const notifyDeleteLeftovers = useDeleteLeftoversNotice();
  const notifyDeleteUndo = useDeleteUndoNotice();
  const group = queue[index];

  const [keepPath, setKeepPath] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingAction>(null);
  const [error, setError] = useState<string | null>(null);
  const [settledGroups, setSettledGroups] = useState<ReadonlySet<string>>(() => new Set());
  const [confirmOpen, setConfirmOpen] = useState(false);

  const busy = pending !== null;

  const suggestion = useMemo(() => (group ? chooseKeeper(group.members) : null), [group]);

  if (useChanged(group?.group)) {
    setKeepPath(null);
    setError(null);
    setPending(null);
    setConfirmOpen(false);
  }

  const selectedPath = keepPath ?? suggestion?.path ?? null;
  const alreadySettled = group ? settledGroups.has(group.group) : false;
  const discardChanges = useDiscardChanges({
    unsavedChanges: !alreadySettled && keepPath !== null && keepPath !== suggestion?.path,
    busy,
    suspended: confirmOpen,
    onNavigationDiscard: onClose,
  });
  const { request: requestDiscard } = discardChanges;

  const discard = useMemo(
    () =>
      group === undefined || selectedPath === null
        ? []
        : group.members.filter((member) => member.path !== selectedPath),
    [group, selectedPath],
  );

  const closeDialog = useCallback(() => {
    void requestDiscard(onClose);
  }, [requestDiscard, onClose]);

  const goTo = useCallback(
    (next: number) => {
      if (next >= 0 && next < queue.length && next !== index)
        void requestDiscard(() => onIndexChange(next));
    },
    [requestDiscard, index, onIndexChange, queue.length],
  );

  const settle = useCallback(
    (groupId: string, deletedPaths: string[]) => {
      setSettledGroups((current) => new Set(current).add(groupId));
      onResolved(deletedPaths);

      if (index < queue.length - 1) {
        onIndexChange(index + 1);
      } else {
        onClose();
      }
    },
    [index, onClose, onIndexChange, onResolved, queue.length],
  );

  const handleResolve = useCallback(async () => {
    if (!group || selectedPath === null || busy || discard.length === 0) return;

    setConfirmOpen(false);
    setPending("resolve");
    setError(null);

    try {
      const result = await resolveDuplicateGroup(
        selectedPath,
        discard.map((member) => member.path),
      );

      // What did go to the trash keeps its Undo and its leftovers warning either way.
      notifyDeleteLeftovers(result.deletes);
      notifyDeleteUndo(result.deletes, onRestored);
      if (result.failed.length > 0) {
        const removedPaths = result.deletes.map((entry) => entry.path);
        if (removedPaths.length > 0) {
          const removedSet = new Set(removedPaths);
          setQueue((current) =>
            current.map((entry) =>
              entry.group === group.group
                ? {
                    ...entry,
                    members: entry.members.filter((member) => !removedSet.has(member.path)),
                  }
                : entry,
            ),
          );
          onResolved(removedPaths);
        }
        setError(`Could not delete ${result.failed.join(", ")}.`);
        return;
      }
      settle(
        group.group,
        discard.map((member) => member.path),
      );
    } catch (caught) {
      setError(formatApiError(caught));
    } finally {
      setPending(null);
    }
  }, [
    busy,
    discard,
    group,
    notifyDeleteLeftovers,
    notifyDeleteUndo,
    onResolved,
    onRestored,
    selectedPath,
    settle,
  ]);

  const handleDismiss = useCallback(async () => {
    if (!group || busy) return;

    setPending("dismiss");
    setError(null);

    try {
      const result = await dismissDuplicateGroup(group.members.map((member) => member.path));

      if (result.failed.length > 0) {
        setError(`Could not clear the finding for ${result.failed.join(", ")}.`);
        return;
      }

      settle(group.group, []);
    } catch (caught) {
      setError(formatApiError(caught));
    } finally {
      setPending(null);
    }
  }, [busy, group, settle]);

  const requestResolve = useCallback(() => {
    if (deletesToTrash) {
      void handleResolve();
      return;
    }
    setConfirmOpen(true);
  }, [deletesToTrash, handleResolve]);

  // Like the other review queues: arrows page, Ctrl+Enter resolves; a digit picks the keeper.
  const parentSuspended = useContext(DialogSuspendedContext);
  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (!group || busy || confirmOpen || discardChanges.confirming || parentSuspended) return;
      if (event.defaultPrevented || isEditableTarget(event)) return;
      if (matchesShortcut(event, SHORTCUTS.resolveOrAccept)) {
        if (alreadySettled || discard.length === 0) return;
        event.preventDefault();
        requestResolve();
        return;
      }
      if (matchesShortcut(event, SHORTCUTS.pickKeeper)) {
        const member = group.members[(pressedDigit(event) ?? 0) - 1];
        if (!member || alreadySettled) return;
        event.preventDefault();
        setKeepPath(member.path);
        return;
      }
      const step = queueStepFor(event);
      if (!step) return;
      event.preventDefault();
      goTo(queueIndexAfter(step, index, queue.length));
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [
    alreadySettled,
    busy,
    confirmOpen,
    discard.length,
    discardChanges.confirming,
    goTo,
    group,
    index,
    parentSuspended,
    queue.length,
    requestResolve,
  ]);

  if (!group) return null;

  return (
    <>
      <DialogShell
        block="duplicate-resolver-dialog"
        label={`Resolve duplicate group ${index + 1} of ${queue.length}`}
        onClose={closeDialog}
        busy={busy}
        suspended={confirmOpen || discardChanges.confirming}
        scrollLock="duplicate-resolver-dialog-open"
      >
        <header className="duplicate-resolver-dialog__header">
          <div className="duplicate-resolver-dialog__header-text">
            <h2 className="duplicate-resolver-dialog__title">Resolve duplicates</h2>
            <span className="duplicate-resolver-dialog__counter">
              Group {index + 1} / {queue.length}
            </span>
          </div>
          <IconButton
            icon={iconX}
            label="Close"
            onClick={closeDialog}
            disabled={busy}
            tooltip={false}
          />
        </header>

        <div className="duplicate-resolver-dialog__body" data-scroll-lock-allow>
          <div
            className="duplicate-resolver-dialog__grid"
            style={
              { "--duplicate-columns": duplicateGridColumns(group.members.length) } as CSSProperties
            }
            role="radiogroup"
            aria-label="Which file to keep"
          >
            {group.members.map((member, memberIndex) => (
              <MemberCard
                key={member.path}
                member={member}
                number={memberIndex + 1}
                selected={member.path === selectedPath}
                suggestedReason={suggestion?.path === member.path ? suggestion.reason : null}
                disabled={busy || alreadySettled}
                onSelect={() => setKeepPath(member.path)}
              />
            ))}
          </div>

          {error && (
            <p className="duplicate-resolver-dialog__error" role="alert">
              <Icon icon={iconTriangleAlert} className="duplicate-resolver-dialog__error-icon" />
              {error}
            </p>
          )}
        </div>

        <footer className="duplicate-resolver-dialog__footer">
          <Button disabled={busy || index === 0} onClick={() => goTo(index - 1)}>
            Back
          </Button>
          <Button disabled={busy || index === queue.length - 1} onClick={() => goTo(index + 1)}>
            Skip
          </Button>
          <Button
            variant="warning"
            busy={pending === "dismiss"}
            disabled={busy || alreadySettled}
            onClick={() => {
              void handleDismiss();
            }}
          >
            {pending === "dismiss" ? "Clearing..." : "Not duplicates"}
          </Button>
          <Button
            variant="primary"
            busy={pending === "resolve"}
            disabled={busy || alreadySettled || discard.length === 0}
            onClick={requestResolve}
          >
            {pending === "resolve" ? "Deleting..." : "Resolve"}
          </Button>
        </footer>
      </DialogShell>

      {confirmOpen && (
        <ConfirmDialog
          title={`Delete ${discard.length} ${discard.length === 1 ? "file" : "files"}?`}
          description={`${discard
            .map((member) => member.name)
            .join(
              ", ",
            )} will be deleted permanently. This drive has no ${trashName()}, so it cannot be undone. ${
            group.members.find((member) => member.path === selectedPath)?.name ?? "The kept file"
          } is kept.`}
          confirmLabel="Delete permanently"
          confirmVariant="danger"
          busy={busy}
          onConfirm={() => {
            void handleResolve();
          }}
          onCancel={() => {
            if (!busy) setConfirmOpen(false);
          }}
        />
      )}
      {discardChanges.promptProps && <DiscardChangesDialog {...discardChanges.promptProps} />}
    </>
  );
}

function MemberCard({
  member,
  number,
  selected,
  suggestedReason,
  disabled,
  onSelect,
}: {
  member: GalleryItem;
  /** Its digit key, counted from 1. */
  number: number;
  selected: boolean;
  suggestedReason: KeeperReason | null;
  disabled: boolean;
  onSelect: () => void;
}) {
  const modified = member.modified_at ? formatModifiedAt(member.modified_at) : null;
  const captionLength = member.description?.length ?? 0;

  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      className={classNames(
        "duplicate-resolver-dialog__card",
        selected && "duplicate-resolver-dialog__card--keep",
      )}
      disabled={disabled}
      onClick={onSelect}
    >
      <span className="duplicate-resolver-dialog__card-stage">
        {isVideo(member) ? (
          <video
            className="duplicate-resolver-dialog__card-media"
            src={galleryItemMediaUrl(member)}
            autoPlay
            loop
            muted
            playsInline
            preload="metadata"
          />
        ) : (
          <img
            className="duplicate-resolver-dialog__card-media"
            src={galleryItemMediaUrl(member)}
            alt={member.name}
            loading="lazy"
          />
        )}

        <span
          className={classNames(
            "duplicate-resolver-dialog__badge",
            selected
              ? "duplicate-resolver-dialog__badge--keep"
              : "duplicate-resolver-dialog__badge--discard",
          )}
        >
          <Icon
            icon={selected ? iconCheck : iconTrash2}
            className="duplicate-resolver-dialog__badge-icon"
          />
          <span className="duplicate-resolver-dialog__badge-label">
            {selected ? "Keep" : "Delete"}
          </span>
        </span>
        {number <= 9 && (
          <span className="duplicate-resolver-dialog__number" aria-hidden="true">
            {number}
          </span>
        )}
        {/* On the media, so a suggested card's picture stays as tall as the rest of its row. */}
        {suggestedReason && (
          <span className="duplicate-resolver-dialog__suggestion">
            {KEEPER_REASON_LABEL[suggestedReason]}
          </span>
        )}
      </span>

      <Tooltip content={member.name} whenTruncated>
        <span className="duplicate-resolver-dialog__card-name">{member.name}</span>
      </Tooltip>

      <span className="duplicate-resolver-dialog__meta">
        {member.width && member.height ? (
          <>
            <span className="duplicate-resolver-dialog__meta-value">
              {member.width} × {member.height}
            </span>
            <span className="duplicate-resolver-dialog__meta-value">
              {formatMegapixels(member.width, member.height)}
            </span>
          </>
        ) : (
          <span className="duplicate-resolver-dialog__meta-value">Unknown size</span>
        )}
        {member.size != null && (
          <span className="duplicate-resolver-dialog__meta-value">
            {formatFileSize(member.size)}
          </span>
        )}
        <span className="duplicate-resolver-dialog__meta-value">
          {captionLength > 0 ? `${formatCount(captionLength)} char caption` : "No caption"}
        </span>
        {modified && <span className="duplicate-resolver-dialog__meta-value">{modified}</span>}
      </span>
      {/* Its words, not just its length: a better caption on a copy should not go unnoticed. */}
      {member.description && (
        <Tooltip content={member.description} whenTruncated>
          <span className="duplicate-resolver-dialog__caption">{member.description}</span>
        </Tooltip>
      )}
    </button>
  );
}
