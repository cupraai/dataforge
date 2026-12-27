import { useQuery } from "@tanstack/react-query";
import { fetchJobs } from "@/entities/operation/api/jobs";
import { useDeleteAllJobs } from "@/entities/operation/useDeleteAllJobs";
import { jobKeys } from "@/entities/operation/jobQueries";
import { formatCount } from "@/shared/lib/format";
import { Button } from "@/shared/ui/Button";
import { ConfirmDialog } from "@/shared/ui/ConfirmDialog";
import { SettingsLine } from "./SettingsGroup";

interface DeleteAllJobsRowProps {
  /** Owned by the settings dialog, which goes inert while the confirmation is up. */
  confirming: boolean;
  onConfirmingChange: (confirming: boolean) => void;
}

const records = (count: number) => `${formatCount(count)} ${count === 1 ? "record" : "records"}`;

/** The only way to clear the job history; Activity deliberately offers none. */
export function DeleteAllJobsRow({ confirming, onConfirmingChange }: DeleteAllJobsRowProps) {
  const { deleting, deleteAll } = useDeleteAllJobs();
  const countQuery = useQuery({
    queryKey: jobKeys.total,
    queryFn: ({ signal }) => fetchJobs({ limit: 1, signal }),
  });
  const counts = countQuery.data ?? null;

  const runDeleteAll = async () => {
    if (await deleteAll()) onConfirmingChange(false);
  };

  return (
    <SettingsLine label="Jobs" detail={counts ? records(counts.total) : "Counting..."}>
      <Button
        size="xs"
        variant="danger"
        aria-label="Delete all jobs"
        busy={deleting}
        disabled={!counts || counts.total === 0}
        onClick={() => onConfirmingChange(true)}
      >
        Delete all
      </Button>

      {confirming && counts && (
        <ConfirmDialog
          title="Delete all job records?"
          description={`This permanently removes all ${formatCount(counts.total)} job ${
            counts.total === 1 ? "record" : "records"
          } from history.${
            counts.active_count > 0 ? " Running jobs will be cancelled first." : ""
          }`}
          confirmLabel={deleting ? "Deleting..." : "Delete all"}
          confirmVariant="danger"
          busy={deleting}
          onConfirm={() => void runDeleteAll()}
          onCancel={() => {
            if (!deleting) onConfirmingChange(false);
          }}
        />
      )}
    </SettingsLine>
  );
}
