import { useDeferredValue, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { saveCaption } from "@/entities/caption/api/captions";
import type { CaptionDiffLayout } from "@/entities/caption/ui/CaptionWordDiff";
import { operationSampleQueryOptions } from "@/entities/operation/operationCatalog";
import {
  defineOperation,
  type OperationFormProps,
  type OperationSampleProps,
} from "@/features/operations/defineOperation";
import { formatBackupStamp } from "@/features/operations/forms/captionHelpers";
import { CaptionSampleDiff } from "@/features/operations/sheet/CaptionSampleDiff";
import { JobNotice } from "@/features/operations/sheet/JobSheetPrimitives";
import { formatApiError } from "@/shared/api/http";
import { CAPTION_BACKUP_DIR_NAME } from "@/shared/constants";
import { iconArchiveRestore, iconColumns2, iconRefresh, iconRows3 } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { folderKey } from "@/shared/lib/folderPath";
import { formatCount } from "@/shared/lib/format";
import { readStored, writeStored } from "@/shared/lib/storage";
import type { CaptionBackupCompareSample } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { SearchInput } from "@/shared/ui/SearchInput";
import { SegmentedControl } from "@/shared/ui/SegmentedControl";

const RESTORE_LAYOUT_KEY = "restore-captions-diff-layout";

type RestoreKindFilter = "all" | "changed" | "new" | "unreadable";

function sampleKind(sample: CaptionBackupCompareSample): "changed" | "new" | "unreadable" {
  if (sample.error) return "unreadable";
  return sample.current === null ? "new" : "changed";
}

export function RestoreCaptionsForm({ context }: OperationFormProps<"restore_captions">) {
  if (context.editingStep) {
    return (
      <p className="job-form__empty-note">
        Restores captions from each run folder&apos;s {CAPTION_BACKUP_DIR_NAME}/ directory. This job
        has no options.
      </p>
    );
  }
  const stamp = formatBackupStamp(context.backupPreview?.updated_at);
  if (!context.hasCaptionBackup) {
    return (
      <JobNotice tone="attn" title="No backup yet">
        Run Backup captions to make one.
      </JobNotice>
    );
  }
  return (
    <JobNotice title={stamp ? `Backup of ${stamp}` : "Backup ready"}>
      {context.backupPreview ? `${formatCount(context.backupPreview.total)} captions. ` : ""}
      Files whose media is gone are skipped. The backup is kept.
    </JobNotice>
  );
}

export function RestoreCaptionsSample({
  context,
  disabled,
}: OperationSampleProps<"restore_captions">) {
  const queryClient = useQueryClient();
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [kindFilter, setKindFilter] = useState<RestoreKindFilter>("all");
  const [layout, setLayout] = useState<CaptionDiffLayout>(() =>
    readStored(RESTORE_LAYOUT_KEY) === "split" ? "split" : "inline",
  );
  const [restoringPath, setRestoringPath] = useState<string | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);

  const sampleQuery = useQuery({
    ...operationSampleQueryOptions("restore_captions", context.folderPath, {}, context.paths),
    enabled: context.hasCaptionBackup && Boolean(context.folderPath),
    retry: false,
  });

  const preview = sampleQuery.data;
  const samples = useMemo(() => preview?.samples ?? [], [preview]);
  const counts = useMemo(() => {
    const tally = { changed: 0, new: 0, unreadable: 0 };
    for (const sample of samples) tally[sampleKind(sample)] += 1;
    return tally;
  }, [samples]);

  const effectiveFilter = kindFilter !== "all" && counts[kindFilter] === 0 ? "all" : kindFilter;

  const filtered = useMemo(() => {
    const needle = deferredQuery.trim().toLowerCase();
    return samples.filter((sample) => {
      if (effectiveFilter !== "all" && sampleKind(sample) !== effectiveFilter) return false;
      if (!needle) return true;
      const text = `${sample.name} ${sample.current ?? ""} ${sample.backup}`.toLowerCase();
      return text.includes(needle);
    });
  }, [deferredQuery, effectiveFilter, samples]);

  const canRestoreOne = !disabled;

  const handleRestoreOne = async (sample: CaptionBackupCompareSample) => {
    if (!canRestoreOne || restoringPath || sample.error) return;
    setRestoringPath(sample.path);
    setRowError(null);
    try {
      await saveCaption(sample.path, sample.backup, { baseRevision: sample.revision ?? null });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["folder", folderKey(context.folderPath)] }),
        queryClient.invalidateQueries({
          queryKey: ["operations", "plan", "restore_captions", context.folderPath],
        }),
        queryClient.invalidateQueries({
          queryKey: ["operations", "sample", "restore_captions", context.folderPath],
        }),
      ]);
    } catch (err) {
      setRowError(formatApiError(err));
    } finally {
      setRestoringPath(null);
    }
  };

  if (!context.hasCaptionBackup) return null;
  if (sampleQuery.isFetching && !preview) {
    return <p className="job-sample-note">Checking backup differences...</p>;
  }
  if (sampleQuery.isError) {
    return (
      <div className="job-dry-run">
        <p className="field__hint field__hint--error" role="alert">
          {formatApiError(sampleQuery.error)}
        </p>
        <Button size="xs" icon={iconRefresh} onClick={() => void sampleQuery.refetch()}>
          Try again
        </Button>
      </div>
    );
  }
  if (samples.length === 0) return null;

  return (
    <div className="job-restore-list">
      <div className="job-restore-list__bar">
        <SearchInput
          label="Filter by file or caption"
          placeholder="Filter by file or caption"
          value={query}
          onChange={setQuery}
        />
        <SegmentedControl
          label="Diff layout"
          size="sm"
          value={layout}
          options={[
            { value: "inline", label: "Inline", icon: iconRows3 },
            { value: "split", label: "Split", icon: iconColumns2 },
          ]}
          onChange={(next) => {
            setLayout(next);
            writeStored(RESTORE_LAYOUT_KEY, next);
          }}
        />
      </div>

      {(counts.changed > 0 || counts.new > 0 || counts.unreadable > 0) && (
        <div className="job-restore-list__kinds" role="radiogroup" aria-label="Show">
          {(
            [
              ["all", "All", samples.length],
              ["changed", "Changed", counts.changed],
              ["new", "New", counts.new],
              ["unreadable", "Unreadable", counts.unreadable],
            ] as const
          )
            .filter(([key, , count]) => key === "all" || count > 0)
            .map(([key, label, count]) => (
              <button
                key={key}
                type="button"
                role="radio"
                aria-checked={effectiveFilter === key}
                className={classNames(
                  "job-restore-list__chip",
                  effectiveFilter === key && "job-restore-list__chip--active",
                )}
                onClick={() => setKindFilter(key)}
              >
                {label} <span>{formatCount(count)}</span>
              </button>
            ))}
        </div>
      )}

      <p className="job-sample-note">
        {filtered.length === samples.length
          ? `${formatCount(samples.length)} ${samples.length === 1 ? "caption differs" : "captions differ"} from the backup.`
          : `Showing ${formatCount(filtered.length)} of ${formatCount(samples.length)}.`}
      </p>

      {rowError && (
        <p className="field__hint field__hint--error" role="alert">
          {rowError}
        </p>
      )}

      <div className="job-diffs">
        {filtered.map((sample) => (
          <div key={sample.path} className="job-diff-row">
            <div className="job-diff-row__head">
              <b className="job-diff-row__name">{sample.name}</b>
              {canRestoreOne && !sample.error && (
                <Button
                  size="xs"
                  variant="text"
                  icon={iconArchiveRestore}
                  busy={restoringPath === sample.path}
                  disabled={restoringPath !== null}
                  onClick={() => void handleRestoreOne(sample)}
                >
                  Restore
                </Button>
              )}
            </div>
            {sample.error ? (
              <p className="field__hint field__hint--error">{sample.error}</p>
            ) : (
              <CaptionSampleDiff
                before={sample.current ?? ""}
                after={sample.backup}
                whole
                layout={layout}
              />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export const restoreCaptionsOperation = defineOperation({
  id: "restore_captions",
  description: `Brings captions back from ${CAPTION_BACKUP_DIR_NAME}/. Restore all of them, or single ones on the right.`,
  Form: RestoreCaptionsForm,
  Sample: RestoreCaptionsSample,

  toDraft: () => ({}),
  fromRun: () => ({}),
  problem: () => null,
  toSettings: () => ({}),
  toStep: () => ({}),
});
