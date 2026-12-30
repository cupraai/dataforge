import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { thumbnailUrl } from "@/entities/asset/api/media";
import { captionBackupDiffQueryOptions } from "@/entities/caption/captionBackupQueries";
import { collapseDiffLines, diffCaptionWords } from "@/entities/caption/captionWordDiff";
import { isJsonCaption, readableJson } from "@/entities/caption/jsonCaption";
import {
  CaptionDiffLegend,
  CaptionDiffStat,
  CaptionDiffView,
  type CaptionDiffLayout,
} from "@/entities/caption/ui/CaptionWordDiff";
import { formatBackupStamp } from "@/features/operations/forms/captionHelpers";
import { JobNotice } from "@/features/operations/sheet/JobSheetPrimitives";
import { formatApiError } from "@/shared/api/http";
import {
  iconArchiveRestore,
  iconCheck,
  iconChevronDown,
  iconChevronUp,
  iconFileImage,
  iconRefresh,
  iconVideo,
} from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { formatCount } from "@/shared/lib/format";
import type { CaptionBackupCompareEntry, CaptionBackupDiffResponse } from "@/shared/types";
import { Badge } from "@/shared/ui/Badge";
import { Button } from "@/shared/ui/Button";
import { EmptyState } from "@/shared/ui/EmptyState";
import { Icon } from "@/shared/ui/Icon";
import { IconButton } from "@/shared/ui/IconButton";
import { MiddleTruncate } from "@/shared/ui/MiddleTruncate";
import { Switch } from "@/shared/ui/Switch";

interface RestoreDiffPaneProps {
  entry: CaptionBackupCompareEntry | null;
  index: number;
  totalVisible: number;
  layout: CaptionDiffLayout;
  isRestored: boolean;
  restoring: boolean;
  restoreError: string | null;
  disabled?: boolean;
  hasActiveFilters: boolean;
  onClearFilters: () => void;
  onPrev: () => void;
  onNext: () => void;
  onRestoreOne: (entry: CaptionBackupCompareEntry, diff: CaptionBackupDiffResponse) => void;
  onClearRestoreError: () => void;
}

function DetailThumb({ entry }: { entry: CaptionBackupCompareEntry }) {
  const [failed, setFailed] = useState(false);
  const isVideo = entry.media_type === "video";
  const src = thumbnailUrl(entry.path, 400, entry.version ?? undefined);

  return (
    <div className="restore-diff__thumb" aria-hidden="true">
      {failed ? (
        <Icon icon={isVideo ? iconVideo : iconFileImage} className="restore-diff__thumb-icon" />
      ) : (
        <img src={src} alt="" draggable={false} onError={() => setFailed(true)} />
      )}
      {isVideo && !failed && (
        <span className="restore-diff__video-mark">
          <Icon icon={iconVideo} />
        </span>
      )}
    </div>
  );
}

/** Spacious detail pane comparing one file's current caption against its backup copy. */
export function RestoreDiffPane({
  entry,
  index,
  totalVisible,
  layout,
  isRestored,
  restoring,
  restoreError,
  disabled = false,
  hasActiveFilters,
  onClearFilters,
  onPrev,
  onNext,
  onRestoreOne,
  onClearRestoreError,
}: RestoreDiffPaneProps) {
  const [showFullJson, setShowFullJson] = useState(false);

  const diffQuery = useQuery({
    ...captionBackupDiffQueryOptions(entry?.path ?? ""),
    enabled: Boolean(entry),
    retry: false,
  });

  const diff = diffQuery.data;
  const currentText = diff?.current ?? "";
  const backupText = diff?.backup ?? "";
  const currentIsJson = Boolean(
    diff &&
    (diff.current_extension === ".json" ||
      isJsonCaption(currentText, diff.current_extension ?? null)),
  );
  const backupIsJson = Boolean(
    diff &&
    (diff.backup_extension === ".json" || isJsonCaption(backupText, diff.backup_extension ?? null)),
  );
  const bothJson = Boolean(
    diff &&
    currentIsJson &&
    backupIsJson &&
    diff.current !== null &&
    diff.current !== undefined &&
    diff.backup !== null &&
    diff.backup !== undefined &&
    !diff.error,
  );
  const anyJson = currentIsJson || backupIsJson;

  const segments = useMemo(() => {
    if (!diff || diff.error || diff.backup === null || diff.backup === undefined) return [];
    if (bothJson) {
      const laidOut = [readableJson(currentText), readableJson(backupText)] as const;
      if (laidOut[0] !== laidOut[1]) {
        const full = diffCaptionWords(...laidOut);
        return showFullJson ? full : collapseDiffLines(full, 0);
      }
    }
    return diffCaptionWords(currentText, backupText);
  }, [backupText, bothJson, currentText, diff, showFullJson]);

  if (!entry) {
    return (
      <section className="restore-diff restore-diff--empty" aria-label="Caption comparison">
        <EmptyState
          size="sm"
          title={hasActiveFilters ? "No matching captions" : "Nothing left to restore"}
          description={
            hasActiveFilters
              ? "Try another search term or status filter."
              : "Every backed-up caption in this scope already matches."
          }
          action={
            hasActiveFilters ? (
              <Button size="sm" onClick={onClearFilters}>
                Clear filters
              </Button>
            ) : undefined
          }
        />
      </section>
    );
  }

  const stamp = formatBackupStamp(diff?.backup_updated_at);
  const extensionLabel =
    diff?.current_extension &&
    diff?.backup_extension &&
    diff.current_extension !== diff.backup_extension
      ? `${diff.current_extension} → ${diff.backup_extension}`
      : (diff?.backup_extension ?? diff?.current_extension ?? null);
  const statusBadge = isRestored
    ? { tone: "success" as const, label: "Restored" }
    : entry.kind === "missing"
      ? { tone: "accent" as const, label: "New caption" }
      : entry.kind === "unreadable"
        ? {
            tone: entry.can_restore ? ("warning" as const) : ("danger" as const),
            label: "Unreadable",
          }
        : { tone: "neutral" as const, label: "Changed" };
  const canCompareText = Boolean(diff && !diff.error && !isRestored);

  return (
    <section className="restore-diff" aria-label={`Caption diff for ${entry.name}`}>
      <header className="restore-diff__head">
        <DetailThumb key={`${entry.path}:${entry.version ?? ""}`} entry={entry} />

        <div className="restore-diff__info">
          <div className="restore-diff__title-row">
            <h3 className="restore-diff__name">
              <MiddleTruncate text={entry.name} />
            </h3>
            <Badge tone={statusBadge.tone} size="sm">
              {statusBadge.label}
            </Badge>
          </div>
          <div className="restore-diff__facts">
            {extensionLabel && <span className="restore-diff__ext">{extensionLabel}</span>}
            {stamp && <span>Backup of {stamp}</span>}
            {canCompareText && segments.length > 0 && (
              <CaptionDiffStat segments={segments} addedVerb="restored" />
            )}
          </div>
        </div>

        <div className="restore-diff__actions">
          <div className="restore-diff__pager">
            <span className="restore-diff__pos">
              {formatCount(index + 1)} / {formatCount(totalVisible)}
            </span>
            <IconButton
              icon={iconChevronUp}
              size="xs"
              variant="ghost"
              label="Previous caption"
              tooltip="Previous (↑)"
              disabled={index <= 0}
              onClick={onPrev}
            />
            <IconButton
              icon={iconChevronDown}
              size="xs"
              variant="ghost"
              label="Next caption"
              tooltip="Next (↓)"
              disabled={index < 0 || index >= totalVisible - 1}
              onClick={onNext}
            />
          </div>

          {isRestored ? (
            <span className="restore-diff__restored-tag">
              <Icon icon={iconCheck} className="restore-diff__restored-icon" />
              Restored
            </span>
          ) : (
            <Button
              size="sm"
              icon={iconArchiveRestore}
              busy={restoring}
              busyLabel="Restoring..."
              disabled={disabled || restoring || !diff || !diff.can_restore}
              onClick={() => {
                if (diff) onRestoreOne(entry, diff);
              }}
            >
              Restore this caption
            </Button>
          )}
        </div>
      </header>

      {restoreError && (
        <div className="restore-diff__banner">
          <JobNotice
            tone="bad"
            title="Could not restore this caption"
            actions={
              <Button
                size="xs"
                icon={iconRefresh}
                onClick={() => {
                  onClearRestoreError();
                  void diffQuery.refetch();
                }}
              >
                Reload diff
              </Button>
            }
          >
            {restoreError}
          </JobNotice>
        </div>
      )}

      {canCompareText && (layout === "inline" || bothJson) && (
        <div className="restore-diff__bar">
          {layout === "inline" ? (
            <CaptionDiffLegend removed="Current caption" added="Backup" />
          ) : (
            <span className="restore-diff__bar-note">
              {showFullJson ? "Showing full JSON" : "Showing changed JSON fields"}
            </span>
          )}
          {bothJson && (
            <Switch
              size="sm"
              label="Full JSON"
              checked={showFullJson}
              onChange={setShowFullJson}
              className="restore-diff__json-toggle"
            />
          )}
        </div>
      )}

      <div className="restore-diff__body">
        {diffQuery.isPending ? (
          <p className="restore-diff__note">Loading diff...</p>
        ) : diffQuery.isError ? (
          <div className="restore-diff__error">
            <p className="field__hint field__hint--error" role="alert">
              {formatApiError(diffQuery.error)}
            </p>
            <Button size="xs" icon={iconRefresh} onClick={() => void diffQuery.refetch()}>
              Try again
            </Button>
          </div>
        ) : isRestored ? (
          <div className="restore-diff__single">
            <JobNotice icon={iconCheck} title="Restored from backup">
              The current caption now matches the backup copy below.
            </JobNotice>
            <p className={classNames("caption-diff", backupIsJson && "caption-diff--json")}>
              {backupText ? (
                backupIsJson ? (
                  readableJson(backupText)
                ) : (
                  backupText
                )
              ) : (
                <span className="caption-diff-split__empty">Empty caption</span>
              )}
            </p>
          </div>
        ) : diff?.error ? (
          <div className="restore-diff__single">
            <JobNotice tone={diff.can_restore ? "attn" : "bad"} title={diff.error}>
              {diff.can_restore
                ? "Restoring replaces the unreadable file with the backup caption below."
                : "This backup file cannot be read, so it cannot be restored."}
            </JobNotice>
            {diff.can_restore && diff.backup !== null && diff.backup !== undefined && (
              <div className="restore-diff__preview-card">
                <p className="restore-diff__preview-label">Backup caption</p>
                <p className={classNames("caption-diff", backupIsJson && "caption-diff--json")}>
                  {backupText ? (
                    backupIsJson ? (
                      readableJson(backupText)
                    ) : (
                      backupText
                    )
                  ) : (
                    <span className="caption-diff-split__empty">Empty caption</span>
                  )}
                </p>
              </div>
            )}
            {!diff.can_restore && diff.current !== null && diff.current !== undefined && (
              <div className="restore-diff__preview-card">
                <p className="restore-diff__preview-label">Current caption</p>
                <p className={classNames("caption-diff", currentIsJson && "caption-diff--json")}>
                  {currentIsJson ? readableJson(currentText) : currentText}
                </p>
              </div>
            )}
          </div>
        ) : layout === "split" ? (
          <div className="restore-diff__split-frame">
            <div className="restore-diff__split-heads">
              <span className="restore-diff__split-head restore-diff__split-head--before">
                Current caption
              </span>
              <span className="restore-diff__split-head restore-diff__split-head--after">
                Backup
              </span>
            </div>
            <CaptionDiffView
              segments={segments}
              layout="split"
              emptySideLabel="No caption"
              json={anyJson}
              className="restore-diff__split-view"
            />
          </div>
        ) : (
          <CaptionDiffView
            segments={segments}
            layout="inline"
            emptySideLabel="No caption"
            json={anyJson}
          />
        )}
      </div>
    </section>
  );
}
