import { EmptyState } from "@/shared/ui/EmptyState";
import { SegmentedControl } from "@/shared/ui/SegmentedControl";
import { Button } from "@/shared/ui/Button";
import { IconButton } from "@/shared/ui/IconButton";
import { useEffect, useMemo, useRef, useState } from "react";
import { useJobs } from "@/features/jobs/context/JobsContext";
import { useUndoJob } from "@/features/jobs/hooks/useJobUndoNotifications";
import { useJobHistory } from "@/features/jobs/hooks/useJobHistory";
import { JobTypeFilterMenu } from "@/features/jobs/components/JobTypeFilterMenu";
import {
  DEFAULT_JOB_FILTERS,
  isDefaultJobFilters,
  JOB_STATUS_FILTER_OPTIONS,
  jobHistoryStatusOf,
  jobsQueryFor,
  matchesJobFilters,
  mergeJobLists,
  type JobFilters,
} from "@/features/jobs/lib/jobFilters";
import { groupJobsForDrawer } from "@/features/jobs/lib/jobInsights";
import { isUnseenJob } from "@/features/jobs/lib/jobSeen";
import { jobDialogSettings } from "@/features/jobs/lib/jobSettings";
import { stoppedWorkflowSteps } from "@/features/jobs/lib/workflowResume";
import {
  jobReviewFollowUps,
  type CurrentJobActions,
  type JobFollowUp,
} from "@/features/jobs/lib/jobFollowUps";
import { DialogShell } from "@/shared/ui/DialogShell";
import { iconAnvilBuddy, iconFilterX, iconFolder, iconPlay, iconX } from "@/shared/icons";
import { foldersMatch } from "@/features/folder/lib/folderPath";
import { useTicker } from "@/shared/hooks/useTicker";
import { useUiSettings, useUpdateUiSettings } from "@/shared/preferences/uiPreferences";
import { classNames } from "@/shared/lib/classNames";
import { queuedFolderJobs, queueSpot, runningJobCount } from "@/features/jobs/lib/jobs";
import {
  EXTERNAL_TRAINER_LABELS,
  externalJobKey,
  groupByTrainer,
} from "@/features/jobs/lib/externalJobs";
import { ExternalJobCard } from "./ExternalJobCard";
import { VideoExportCard } from "./VideoExportCard";
import { Icon } from "@/shared/ui/Icon";
import { CancelJobDialog } from "./CancelJobDialog";
import { JobCard } from "./JobCard";
import { JobsSectionTitle } from "./JobsSectionTitle";
import { StopExternalJobDialog } from "./StopExternalJobDialog";
import type { ExternalJob, Job } from "@/shared/types";

const RETICK_MS = 30_000;
/** How long a card Show job brought into view stays marked. */
const MARK_MS = 2400;

interface JobsDialogProps {
  currentActions?: Partial<CurrentJobActions>;
  currentFolder?: string;
  onOpenFolder: (folderPath: string) => void;
}

export function JobsDialog({ currentFolder, onOpenFolder, currentActions }: JobsDialogProps) {
  const {
    jobs,
    externalJobs,
    videoExports,
    cancelVideoExport,
    drawerOpen,
    closeDrawer,
    cancelJob,
    cancellingJobId,
    stoppingExternalJobKey,
    stopExternalJob,
    deleteJob,
    resumeWorkflow,
    resumingJobId,
    focusedJobId,
    clearFocusedJob,
    seenAtMs,
    setShownJobFilter,
  } = useJobs();
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<Job | null>(null);
  const [stopExternalTarget, setStopExternalTarget] = useState<ExternalJob | null>(null);
  const { jobsDrawerFilters: filters } = useUiSettings();
  const updateUiSettings = useUpdateUiSettings();

  useEffect(() => {
    setShownJobFilter(
      isDefaultJobFilters(filters) ? null : (job) => matchesJobFilters(job, filters, currentFolder),
    );
    return () => setShownJobFilter(null);
  }, [filters, currentFolder, setShownJobFilter]);

  const nowMs = useTicker(RETICK_MS);
  const undoJobCaptions = useUndoJob();

  // Starting, finishing or deleting a job changes which stored page is right; progress does not.
  const refreshKey = useMemo(
    () => jobs.map((job) => `${job.id}:${jobHistoryStatusOf(job.status)}`).join(","),
    [jobs],
  );
  // Memoized so the type list keeps its identity, and with it the history query key.
  const historyQuery = useMemo(
    () => jobsQueryFor(filters, currentFolder),
    [filters, currentFolder],
  );
  const history = useJobHistory(historyQuery, {
    enabled: drawerOpen,
    refreshKey,
  });

  const [closing, setClosing] = useState(false);
  const [renderedOpen, setRenderedOpen] = useState(drawerOpen);
  if (renderedOpen !== drawerOpen) {
    setRenderedOpen(drawerOpen);
    setClosing(renderedOpen && !drawerOpen);
  }

  const overlayAbove =
    !closing && (lightboxOpen || cancelTarget !== null || stopExternalTarget !== null);

  // Show job: a filter hiding the card gives way, then the card scrolls into view and is marked.
  const contentRef = useRef<HTMLDivElement>(null);
  const [markedJobId, setMarkedJobId] = useState<string | null>(null);
  useEffect(() => {
    if (!focusedJobId) return;
    if (!drawerOpen) {
      clearFocusedJob();
      return;
    }
    const target = jobs.find((job) => job.id === focusedJobId);
    if (target && !matchesJobFilters(target, filters, currentFolder)) {
      updateUiSettings({ jobsDrawerFilters: DEFAULT_JOB_FILTERS });
      return;
    }
    const card = contentRef.current?.querySelector(`[data-job-id="${focusedJobId}"]`);
    // A job only in history waits for its page to load, which re-runs this with `history.jobs`.
    if (!card) return;
    card.scrollIntoView?.({ block: "nearest" });
    setMarkedJobId(focusedJobId);
    clearFocusedJob();
  }, [
    clearFocusedJob,
    currentFolder,
    drawerOpen,
    filters,
    focusedJobId,
    history.jobs,
    jobs,
    updateUiSettings,
  ]);
  useEffect(() => {
    if (!markedJobId) return;
    const timer = window.setTimeout(() => setMarkedJobId(null), MARK_MS);
    return () => window.clearTimeout(timer);
  }, [markedJobId]);

  if (!drawerOpen && !closing) return null;

  const filtering = !isDefaultJobFilters(filters);
  const matches = (job: (typeof jobs)[number]) => matchesJobFilters(job, filters, currentFolder);
  // The live copy wins so progress keeps moving; re-filtering drops a job whose status moved on.
  const localJobs = mergeJobLists(jobs.filter(matches), history.jobs).filter(matches);
  const sections = groupJobsForDrawer(localJobs, seenAtMs, nowMs);
  const hasLocalJobs = localJobs.length > 0;
  const hasExternalJobs = externalJobs.length > 0;
  const hasExports = videoExports.length > 0;
  const hasAnyJobs = hasLocalJobs || hasExternalJobs || hasExports;
  const hasHistory = jobs.length > 0 || history.total > 0 || filtering;
  const queuedCount = jobs.filter((job) => job.status === "queued").length;
  const runningCount = runningJobCount(jobs, externalJobs) + videoExports.length - queuedCount;
  const newCount = jobs.filter((job) => isUnseenJob(job, seenAtMs)).length;
  const summary = [
    runningCount > 0 && `${runningCount} running`,
    queuedCount > 0 && `${queuedCount} queued`,
    newCount > 0 && `${newCount} new`,
  ].filter(Boolean);
  const changeFilters = (next: JobFilters) => updateUiSettings({ jobsDrawerFilters: next });
  const updateFilter = (patch: Partial<JobFilters>) => changeFilters({ ...filters, ...patch });
  const folderFilterOn = Boolean(currentFolder) && filters.folder === "current";

  const filteredEmpty = (
    <EmptyState
      size="sm"
      variant="muted"
      icon={iconFilterX}
      title={history.loading ? "Loading job history..." : "No jobs match these filters."}
      action={
        <Button onClick={() => changeFilters(DEFAULT_JOB_FILTERS)} size="sm">
          Clear filters
        </Button>
      }
    />
  );

  const openFolder = (folderPath: string) => {
    onOpenFolder(folderPath);
    closeDrawer();
  };

  const resumeFollowUp = (job: Job): JobFollowUp[] => {
    const skipped = resumingJobId === job.id ? null : stoppedWorkflowSteps(job, jobs);
    const step = job.workflow_run?.step;
    if (!skipped || step === undefined) return [];
    return [
      {
        label: `Resume from step ${step}`,
        icon: iconPlay,
        onClick: () =>
          void resumeWorkflow(
            job.id,
            skipped.map(({ id }) => id),
          ),
      },
    ];
  };

  const renderJobCard = (job: Job) => {
    const inCurrentFolder = foldersMatch(job.folder, currentFolder);
    const actions = inCurrentFolder ? currentActions : undefined;

    return (
      <JobCard
        key={job.id}
        job={job}
        isNew={isUnseenJob(job, seenAtMs)}
        marked={markedJobId === job.id}
        nowMs={nowMs}
        isCurrentFolder={inCurrentFolder}
        queueSpot={queueSpot(job, jobs)}
        onOpenFolder={openFolder}
        onOpenItem={
          actions?.onOpenItem
            ? (path) => {
                // A miss keeps the drawer open, so another file can be picked from it.
                if (actions.onOpenItem?.(path) === "opened") closeDrawer();
              }
            : undefined
        }
        onRetryFailed={
          // A failed generation has no file to retry on; starting the job again is the retry.
          actions?.onRetryFailed && !job.generates
            ? (paths) => {
                closeDrawer();
                actions.onRetryFailed?.(job, paths);
              }
            : undefined
        }
        onRunAgain={
          actions?.onRunAgain && jobDialogSettings(job) !== undefined
            ? () => {
                closeDrawer();
                actions.onRunAgain?.(job);
              }
            : undefined
        }
        followUps={[
          ...jobReviewFollowUps(job, actions).map((followUp) => ({
            ...followUp,
            onClick: () => {
              closeDrawer();
              followUp.onClick();
            },
          })),
          ...resumeFollowUp(job),
        ]}
        cancelling={cancellingJobId === job.id}
        onCancel={() => setCancelTarget(job)}
        onDelete={(jobId) => {
          void deleteJob(jobId).finally(() => history.reload());
        }}
        onUndo={(jobId) => undoJobCaptions(jobId).finally(() => history.reload())}
      />
    );
  };

  return (
    <>
      <DialogShell
        block="jobs-dialog"
        panelId="jobs-dialog-panel"
        labelledById="jobs-dialog-title"
        onClose={closeDrawer}
        suspended={overlayAbove}
        scrollLock="jobs-dialog-open"
        backdropLabel="Close jobs panel"
        enterAnimation="none"
        closing={closing}
        onExited={() => setClosing(false)}
      >
        <header className="jobs-dialog__header">
          <div className="jobs-dialog__title">
            <Icon icon={iconAnvilBuddy} className="jobs-dialog__title-icon" />
            <div className="jobs-dialog__title-text">
              <h2 id="jobs-dialog-title">Automation jobs</h2>
              {/* Always present, so filtering down to nothing does not shift the header. */}
              <p className="jobs-dialog__summary">
                {summary.length > 0
                  ? summary.join(" · ")
                  : hasHistory || hasAnyJobs
                    ? "Nothing running"
                    : "No jobs yet"}
              </p>
            </div>
          </div>

          <div className="jobs-dialog__header-actions">
            <IconButton icon={iconX} label="Close" onClick={closeDrawer} tooltip={false} />
          </div>
        </header>

        {hasHistory && (
          <div className="jobs-dialog__filters" role="group" aria-label="Filter jobs">
            <SegmentedControl
              label="Status"
              value={filters.status}
              options={JOB_STATUS_FILTER_OPTIONS.map((option) => ({
                value: option.value,
                label: option.value === "all" ? "All" : option.title,
              }))}
              stretch
              onChange={(status) => updateFilter({ status })}
            />

            <div className="jobs-dialog__refine">
              <JobTypeFilterMenu
                value={filters.jobTypes}
                onChange={(jobTypes) => updateFilter({ jobTypes })}
              />
              <Button
                icon={iconFolder}
                size="sm"
                pressed={folderFilterOn}
                disabled={!currentFolder}
                onClick={() => updateFilter({ folder: folderFilterOn ? "all" : "current" })}
              >
                This folder
              </Button>
            </div>
          </div>
        )}

        <div className="jobs-dialog__content" ref={contentRef} data-scroll-lock-allow>
          {history.error && (
            <p className="jobs-dialog__error" role="alert">
              Could not load job history. {history.error}
            </p>
          )}
          {!hasAnyJobs && filtering ? (
            filteredEmpty
          ) : !hasAnyJobs ? (
            <EmptyState
              size="sm"
              variant="muted"
              icon={iconAnvilBuddy}
              title={history.loading ? "Loading job history..." : "No automation jobs yet."}
              description={
                history.loading
                  ? undefined
                  : "Start one from a folder with media files using the Tools menu."
              }
            />
          ) : (
            <>
              {hasExports && (
                <section className="jobs-dialog__section" aria-label="Video exports">
                  <JobsSectionTitle>Video exports</JobsSectionTitle>
                  <div className="jobs-dialog__list">
                    {videoExports.map((item) => (
                      <VideoExportCard
                        key={`export-${item.id}`}
                        item={item}
                        isCurrentFolder={foldersMatch(currentFolder, item.folder)}
                        onOpenFolder={openFolder}
                        onCancel={cancelVideoExport}
                      />
                    ))}
                  </div>
                </section>
              )}
              {groupByTrainer(externalJobs).map(([trainer, trainerJobs]) => (
                <section
                  key={trainer}
                  className="jobs-dialog__section"
                  aria-label={`${EXTERNAL_TRAINER_LABELS[trainer]} jobs`}
                >
                  <JobsSectionTitle>{EXTERNAL_TRAINER_LABELS[trainer]}</JobsSectionTitle>
                  <div className="jobs-dialog__list">
                    {trainerJobs.map((job) => (
                      <ExternalJobCard
                        key={externalJobKey(job)}
                        job={job}
                        isCurrentFolder={foldersMatch(currentFolder, job.dataset_folder)}
                        onOpenFolder={openFolder}
                        stopping={stoppingExternalJobKey === externalJobKey(job)}
                        onStop={(stopped) => setStopExternalTarget(stopped)}
                        onLightboxOpenChange={setLightboxOpen}
                      />
                    ))}
                  </div>
                </section>
              ))}
              {(hasLocalJobs || filtering) && (
                <div className="jobs-dialog__local" role="region" aria-label="DataForge jobs">
                  {!hasLocalJobs ? (
                    filteredEmpty
                  ) : (
                    <>
                      {sections.map((section) => (
                        <section
                          key={section.id}
                          className={classNames(
                            "jobs-dialog__section",
                            `jobs-dialog__section--${section.id}`,
                          )}
                          aria-labelledby={`jobs-dialog-section-${section.id}`}
                        >
                          <JobsSectionTitle id={`jobs-dialog-section-${section.id}`}>
                            {section.label}
                            <span className="jobs-dialog__section-count">
                              {section.jobs.length}
                            </span>
                          </JobsSectionTitle>
                          <div className="jobs-dialog__list">{section.jobs.map(renderJobCard)}</div>
                        </section>
                      ))}
                      {history.hasMore && (
                        <div className="jobs-dialog__more">
                          <span className="jobs-dialog__more-count">
                            Showing {history.jobs.length} of {history.total}
                          </span>
                          <Button
                            className="jobs-dialog__load-more"
                            onClick={history.loadMore}
                            disabled={history.loading}
                            size="sm"
                          >
                            {history.loading ? "Loading..." : "Load more"}
                          </Button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </DialogShell>

      {cancelTarget && !closing && (
        <CancelJobDialog
          job={cancelTarget}
          queuedCount={queuedFolderJobs(jobs, cancelTarget.folder).length}
          onConfirm={() => {
            setCancelTarget(null);
            cancelJob(cancelTarget.id).catch(() => {});
          }}
          onCancel={() => setCancelTarget(null)}
        />
      )}

      {stopExternalTarget && !closing && (
        <StopExternalJobDialog
          job={stopExternalTarget}
          onConfirm={() => {
            const target = stopExternalTarget;
            setStopExternalTarget(null);
            stopExternalJob(target).catch(() => {});
          }}
          onCancel={() => setStopExternalTarget(null)}
        />
      )}
    </>
  );
}
