import { useCallback, useId, useMemo, useRef, useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { restoreCaptionFromBackup } from "@/entities/caption/api/captions";
import { captionBackupCompareQueryOptions } from "@/entities/caption/captionBackupQueries";
import type { CaptionDiffLayout } from "@/entities/caption/ui/CaptionWordDiff";
import { formatBackupStamp } from "@/features/operations/forms/captionHelpers";
import { formatApiError } from "@/shared/api/http";
import { useDebouncedValue } from "@/shared/hooks/useDebouncedValue";
import { iconArchiveRestore, iconColumns2, iconRefresh, iconRows3, iconX } from "@/shared/icons";
import { folderKey } from "@/shared/lib/folderPath";
import { formatCount } from "@/shared/lib/format";
import { readStored, writeStored } from "@/shared/lib/storage";
import type { CaptionBackupCompareEntry, CaptionBackupDiffResponse } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { DialogShell } from "@/shared/ui/DialogShell";
import { EmptyState } from "@/shared/ui/EmptyState";
import { Icon } from "@/shared/ui/Icon";
import { IconButton } from "@/shared/ui/IconButton";
import { SegmentedControl } from "@/shared/ui/SegmentedControl";
import { RestoreDiffPane } from "./RestoreDiffPane";
import { RestoreFileList, type RestoreKindFilter } from "./RestoreFileList";

const RESTORE_LAYOUT_KEY = "restore-captions-diff-layout";

function readInitialLayout(): CaptionDiffLayout {
  return readStored(RESTORE_LAYOUT_KEY) === "inline" ? "inline" : "split";
}

function isEditableTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  );
}

export interface RestoreCaptionsDialogProps {
  folderPath: string;
  folderLabel: string;
  scopeLabel: string;
  paths: string[] | undefined;
  queuedAfter?: string;
  busy?: boolean;
  onStartRestore: (paths: string[] | undefined) => Promise<boolean>;
  onClose: () => void;
}

/** Wide master-detail dialog to inspect caption backup diffs and restore all or chosen files. */
export function RestoreCaptionsDialog({
  folderPath,
  folderLabel,
  scopeLabel,
  paths,
  queuedAfter,
  busy = false,
  onStartRestore,
  onClose,
}: RestoreCaptionsDialogProps) {
  const titleId = useId();
  const queryClient = useQueryClient();
  const searchRef = useRef<HTMLInputElement>(null);

  const [query, setQuery] = useState("");
  const debouncedQuery = useDebouncedValue(query, 200);
  const [kindFilter, setKindFilter] = useState<RestoreKindFilter>("all");
  const [layout, setLayout] = useState<CaptionDiffLayout>(readInitialLayout);
  const [activePath, setActivePath] = useState<string | null>(null);
  const [selectedPaths, setSelectedPaths] = useState<ReadonlySet<string>>(() => new Set());
  const [restoredPaths, setRestoredPaths] = useState<ReadonlySet<string>>(() => new Set());
  const [restoringPath, setRestoringPath] = useState<string | null>(null);
  const [restoreErrorByPath, setRestoreErrorByPath] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);

  const compareQuery = useQuery({
    ...captionBackupCompareQueryOptions(folderPath, paths, debouncedQuery.trim()),
    enabled: Boolean(folderPath),
    retry: false,
    placeholderData: keepPreviousData,
  });

  const data = compareQuery.data;
  const queryItems = useMemo(() => data?.items ?? [], [data]);

  const kindCounts = useMemo(() => {
    const counts = { changed: 0, missing: 0, unreadable: 0 };
    for (const item of queryItems) counts[item.kind] += 1;
    return counts;
  }, [queryItems]);

  const effectiveKind: RestoreKindFilter =
    kindFilter !== "all" && kindCounts[kindFilter] === 0 ? "all" : kindFilter;

  const visibleItems = useMemo(() => {
    if (effectiveKind === "all") return queryItems;
    return queryItems.filter((item) => item.kind === effectiveKind);
  }, [effectiveKind, queryItems]);

  const resolvedActivePath = useMemo(() => {
    if (visibleItems.length === 0) return null;
    if (activePath && visibleItems.some((item) => item.path === activePath)) return activePath;
    return visibleItems[0].path;
  }, [activePath, visibleItems]);

  const activeIndex = useMemo(
    () =>
      resolvedActivePath ? visibleItems.findIndex((item) => item.path === resolvedActivePath) : -1,
    [resolvedActivePath, visibleItems],
  );
  const activeEntry = activeIndex >= 0 ? visibleItems[activeIndex] : null;

  const stepActive = useCallback(
    (delta: -1 | 1) => {
      if (visibleItems.length === 0) return;
      const next = Math.min(visibleItems.length - 1, Math.max(0, activeIndex + delta));
      setActivePath(visibleItems[next].path);
    },
    [activeIndex, visibleItems],
  );

  const toggleSelected = useCallback((path: string) => {
    setSelectedPaths((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }, []);

  const toggleAllVisible = useCallback(() => {
    const selectable = visibleItems
      .filter((entry) => entry.can_restore && !restoredPaths.has(entry.path))
      .map((entry) => entry.path);
    if (selectable.length === 0) return;
    setSelectedPaths((current) => {
      const allChosen = selectable.every((path) => current.has(path));
      const next = new Set(current);
      for (const path of selectable) {
        if (allChosen) next.delete(path);
        else next.add(path);
      }
      return next;
    });
  }, [restoredPaths, visibleItems]);

  const clearSelection = useCallback(() => {
    setSelectedPaths(new Set());
  }, []);

  const clearFilters = useCallback(() => {
    setQuery("");
    setKindFilter("all");
  }, []);

  const handleRestoreOne = useCallback(
    async (entry: CaptionBackupCompareEntry, diff: CaptionBackupDiffResponse) => {
      if (busy || restoringPath || !diff.can_restore) return;
      setRestoringPath(entry.path);
      setSubmitError(null);
      setRestoreErrorByPath((current) => {
        if (!(entry.path in current)) return current;
        const copy = { ...current };
        delete copy[entry.path];
        return copy;
      });
      try {
        await restoreCaptionFromBackup(entry.path, diff.revision ?? null);
        setRestoredPaths((current) => new Set(current).add(entry.path));
        setSelectedPaths((current) => {
          if (!current.has(entry.path)) return current;
          const next = new Set(current);
          next.delete(entry.path);
          return next;
        });
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ["folder", folderKey(folderPath)] }),
          queryClient.invalidateQueries({
            queryKey: ["operations", "plan", "restore_captions", folderPath],
          }),
        ]);
      } catch (err) {
        setRestoreErrorByPath((current) => ({ ...current, [entry.path]: formatApiError(err) }));
      } finally {
        setRestoringPath(null);
      }
    },
    [busy, folderPath, queryClient, restoringPath],
  );

  const scopeDifferingCount = data ? data.changed + data.missing + data.unreadable : 0;
  const remainingCount = Math.max(0, scopeDifferingCount - restoredPaths.size);
  const selectedCount = selectedPaths.size;
  const canStartBulk = !busy && restoringPath === null && (selectedCount > 0 || remainingCount > 0);

  const handleBatchRestore = useCallback(async () => {
    if (!canStartBulk) return;
    setSubmitError(null);
    const chosen = selectedCount > 0 ? Array.from(selectedPaths) : paths;
    try {
      await onStartRestore(chosen);
    } catch (err) {
      setSubmitError(formatApiError(err));
    }
  }, [canStartBulk, onStartRestore, paths, selectedCount, selectedPaths]);

  const stamp = formatBackupStamp(data?.updated_at);
  const primaryLabel = queuedAfter
    ? "Add to queue"
    : selectedCount > 0
      ? `Restore ${formatCount(selectedCount)} selected`
      : `Restore all ${formatCount(remainingCount)}`;
  const activeError = activeEntry ? (restoreErrorByPath[activeEntry.path] ?? null) : null;
  const hasActiveFilters = Boolean(query.trim()) || effectiveKind !== "all";

  return (
    <DialogShell
      block="dialog"
      panelClassName="restore-dialog"
      labelledById={titleId}
      onClose={onClose}
      busy={busy || restoringPath !== null}
      scrollLock="dialog-open"
      backdropLabel="Close caption comparison"
      initialFocusRef={searchRef}
      onKeyDown={(event) => {
        if (event.defaultPrevented || event.nativeEvent.isComposing) return;
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        const editing = isEditableTarget(event.target);

        if (event.key === "ArrowDown" || (!editing && event.key === "j")) {
          if (visibleItems.length > 0) {
            event.preventDefault();
            stepActive(1);
          }
          return;
        }
        if (event.key === "ArrowUp" || (!editing && event.key === "k")) {
          if (visibleItems.length > 0) {
            event.preventDefault();
            stepActive(-1);
          }
          return;
        }
        if (
          !editing &&
          event.key === " " &&
          !(event.target instanceof HTMLButtonElement) &&
          activeEntry &&
          activeEntry.can_restore &&
          !restoredPaths.has(activeEntry.path)
        ) {
          event.preventDefault();
          toggleSelected(activeEntry.path);
        }
      }}
    >
      <header className="restore-dialog__header">
        <div className="restore-dialog__heading">
          <Icon icon={iconArchiveRestore} className="restore-dialog__icon" />
          <div className="restore-dialog__titles">
            <h2 id={titleId} className="restore-dialog__title">
              Compare caption backup
            </h2>
            <p className="restore-dialog__sub">
              {folderLabel} · {scopeLabel}
              {stamp ? ` · Backup of ${stamp}` : ""}
            </p>
          </div>
        </div>

        <div className="restore-dialog__header-actions">
          <SegmentedControl
            label="Diff layout"
            size="sm"
            value={layout}
            options={[
              { value: "split", label: "Split", icon: iconColumns2 },
              { value: "inline", label: "Inline", icon: iconRows3 },
            ]}
            onChange={(next) => {
              setLayout(next);
              writeStored(RESTORE_LAYOUT_KEY, next);
            }}
          />
          <IconButton
            icon={iconX}
            label="Close"
            variant="ghost"
            tooltip={false}
            disabled={busy || restoringPath !== null}
            onClick={onClose}
          />
        </div>
      </header>

      <div className="restore-dialog__body">
        {compareQuery.isPending && !data ? (
          <div className="restore-dialog__state" role="status">
            <p className="restore-dialog__state-text">Checking backup differences...</p>
          </div>
        ) : compareQuery.isError && !data ? (
          <div className="restore-dialog__state">
            <EmptyState
              size="sm"
              variant="error"
              title="Could not load backup differences"
              description={formatApiError(compareQuery.error)}
              action={
                <Button size="sm" icon={iconRefresh} onClick={() => void compareQuery.refetch()}>
                  Try again
                </Button>
              }
            />
          </div>
        ) : (
          <>
            <RestoreFileList
              items={visibleItems}
              totalMatchingQuery={queryItems.length}
              kindCounts={kindCounts}
              kindFilter={effectiveKind}
              onKindFilterChange={setKindFilter}
              query={query}
              onQueryChange={setQuery}
              searchRef={searchRef}
              activePath={resolvedActivePath}
              onSelectActive={setActivePath}
              selectedPaths={selectedPaths}
              restoredPaths={restoredPaths}
              onToggleSelected={toggleSelected}
              onToggleAllVisible={toggleAllVisible}
              onClearSelection={clearSelection}
              disabled={busy || restoringPath !== null}
              searching={compareQuery.isFetching && compareQuery.isPlaceholderData}
            />

            <RestoreDiffPane
              entry={activeEntry}
              index={activeIndex}
              totalVisible={visibleItems.length}
              layout={layout}
              isRestored={Boolean(activeEntry && restoredPaths.has(activeEntry.path))}
              restoring={Boolean(activeEntry && restoringPath === activeEntry.path)}
              restoreError={activeError}
              disabled={busy}
              hasActiveFilters={hasActiveFilters}
              onClearFilters={clearFilters}
              onPrev={() => stepActive(-1)}
              onNext={() => stepActive(1)}
              onRestoreOne={(entry, diff) => void handleRestoreOne(entry, diff)}
              onClearRestoreError={() => {
                if (!activeEntry) return;
                setRestoreErrorByPath((current) => {
                  if (!(activeEntry.path in current)) return current;
                  const copy = { ...current };
                  delete copy[activeEntry.path];
                  return copy;
                });
              }}
            />
          </>
        )}
      </div>

      <footer className="restore-dialog__footer">
        <div className="restore-dialog__summary" aria-live="polite">
          {submitError ? (
            <span className="restore-dialog__summary-error" role="alert">
              {submitError}
            </span>
          ) : selectedCount > 0 ? (
            <>
              <b className="restore-dialog__summary-main">
                {queuedAfter
                  ? `Queues ${queuedAfter} · ${formatCount(selectedCount)} selected`
                  : `${formatCount(selectedCount)} ${selectedCount === 1 ? "caption" : "captions"} selected`}
              </b>
              <span className="restore-dialog__summary-sub">
                Restores only the checked files · Can be undone from Activity
              </span>
            </>
          ) : remainingCount > 0 ? (
            <>
              <b className="restore-dialog__summary-main">
                {queuedAfter
                  ? `Queues ${queuedAfter}`
                  : `${formatCount(remainingCount)} ${remainingCount === 1 ? "caption differs" : "captions differ"} from backup`}
              </b>
              <span className="restore-dialog__summary-sub">
                {restoredPaths.size > 0
                  ? `${formatCount(restoredPaths.size)} already restored · Can be undone from Activity`
                  : "Can be undone from Activity"}
              </span>
            </>
          ) : (
            <span className="restore-dialog__summary-sub">
              {restoredPaths.size > 0
                ? `${formatCount(restoredPaths.size)} ${restoredPaths.size === 1 ? "caption" : "captions"} restored in this session.`
                : "No remaining differences."}
            </span>
          )}
        </div>

        <Button disabled={busy || restoringPath !== null} onClick={onClose}>
          Close
        </Button>
        <Button
          variant="primary"
          busy={busy}
          busyLabel="Starting..."
          disabled={!canStartBulk}
          onClick={() => void handleBatchRestore()}
        >
          {primaryLabel}
        </Button>
      </footer>
    </DialogShell>
  );
}
