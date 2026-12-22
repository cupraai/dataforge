import { useEffect, useMemo, useRef, useState } from "react";
import { useAnvilBuddyAnimation } from "@/app/hooks/useAnvilBuddyAnimation";
import { foldersMatch } from "@/features/folder/lib/folderPath";
import { useJobs, type ActivityTab } from "@/features/jobs/context/JobsContext";
import { useJobHistory } from "@/features/jobs/hooks/useJobHistory";
import { useUndoJob } from "@/features/jobs/hooks/useJobUndoNotifications";
import {
  EXTERNAL_TRAINER_LABELS,
  externalJobKey,
  groupByTrainer,
} from "@/features/jobs/lib/externalJobs";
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
import {
  jobReviewFollowUps,
  type CurrentJobActions,
  type JobFollowUp,
} from "@/features/jobs/lib/jobFollowUps";
import { groupJobsForDrawer } from "@/features/jobs/lib/jobInsights";
import { isUnseenJob } from "@/features/jobs/lib/jobSeen";
import { jobDialogSettings } from "@/features/jobs/lib/jobSettings";
import { isActiveJobStatus, queuedFolderJobs, queueSpot } from "@/features/jobs/lib/jobs";
import { stoppedWorkflowSteps } from "@/features/jobs/lib/workflowResume";
import type { SettingsPageTarget } from "@/features/settings/lib/settingsSections";
import { getScrollLockDepth } from "@/shared/hooks/scrollLockManager";
import { useTabList } from "@/shared/hooks/useTabList";
import { useTicker } from "@/shared/hooks/useTicker";
import { iconFilterX, iconFolder, iconPlay, iconX } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { useNotificationHistory } from "@/shared/notifications/notifications";
import { NotificationsPanel } from "@/shared/notifications/NotificationsPanel";
import { useUiSettings, useUpdateUiSettings } from "@/shared/preferences/uiPreferences";
import type { ExternalJob, Job } from "@/shared/types";
import { AnvilBuddy } from "@/shared/ui/AnvilBuddy";
import { Button } from "@/shared/ui/Button";
import { EmptyState } from "@/shared/ui/EmptyState";
import { IconButton } from "@/shared/ui/IconButton";
import { SegmentedControl } from "@/shared/ui/SegmentedControl";
import { TabList } from "@/shared/ui/TabList";
import { CancelJobDialog } from "./CancelJobDialog";
import { ExternalJobCard } from "./ExternalJobCard";
import { JobCard } from "./JobCard";
import { JobsSectionTitle } from "./JobsSectionTitle";
import { JobTypeFilterMenu } from "./JobTypeFilterMenu";
import { StopExternalJobDialog } from "./StopExternalJobDialog";
import { VideoExportCard } from "./VideoExportCard";

const RETICK_MS = 30_000;
/** How long a card Show job brought into view stays marked. */
const MARK_MS = 2400;
const ACTIVITY_TABS: readonly ActivityTab[] = ["jobs", "training", "notifications"];

const TAB_LABELS: Record<ActivityTab, string> = {
  jobs: "Jobs",
  training: "Training",
  notifications: "Notifications",
};

interface ActivityPanelProps {
  currentActions?: Partial<CurrentJobActions>;
  currentFolder?: string;
  onOpenFolder: (folderPath: string) => void;
  onOpenSettingsPage?: (target: SettingsPageTarget) => void;
  /** Whether the inspector is currently docked beside the work area. */
  inspectorOpen?: boolean;
  /** Float over the work area instead of claiming a column (narrow windows or Review). */
  overlay?: boolean;
}

function IdleAnvilBuddy() {
  const { animation, bonk, perk, done } = useAnvilBuddyAnimation();
  return (
    <div className="activity-panel__idle">
      <AnvilBuddy
        animation={animation}
        onDone={done}
        onPointerDown={bonk}
        onPointerEnter={perk}
        className="activity-panel__idle-buddy"
      />
      <p>Nothing is running.</p>
    </div>
  );
}

/**
 * Right-side Activity panel unifying Jobs, external Training runs, and Notifications. Can stand
 * beside the inspector on wide screens, or float over the view on narrower screens.
 */
export function ActivityPanel({
  currentFolder,
  onOpenFolder,
  onOpenSettingsPage,
  currentActions,
  inspectorOpen = false,
  overlay = false,
}: ActivityPanelProps) {
  const {
    jobs,
    externalJobs,
    videoExports,
    cancelVideoExport,
    drawerOpen,
    activityTab,
    setActivityTab,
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
  const {
    history: notificationHistory,
    unreadCount,
    setPanelOpen,
    markAllRead,
    clearHistory,
    refreshHistory,
    actionFor,
  } = useNotificationHistory();

  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<Job | null>(null);
  const [stopExternalTarget, setStopExternalTarget] = useState<ExternalJob | null>(null);
  const { jobsDrawerFilters: filters } = useUiSettings();
  const updateUiSettings = useUpdateUiSettings();
  const asideRef = useRef<HTMLElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  const tabs = useTabList(ACTIVITY_TABS, activityTab, setActivityTab);

  // Flush notification read state on leaving the Notifications tab or closing Activity.
  const viewingNotifications = drawerOpen && activityTab === "notifications";
  useEffect(() => {
    setPanelOpen(viewingNotifications);
    if (!viewingNotifications) return;

    refreshHistory();
    return () => {
      setPanelOpen(false);
      markAllRead();
    };
  }, [viewingNotifications, setPanelOpen, markAllRead, refreshHistory]);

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
  const historyQuery = useMemo(
    () => jobsQueryFor(filters, currentFolder),
    [filters, currentFolder],
  );
  const history = useJobHistory(historyQuery, {
    enabled: drawerOpen && activityTab === "jobs",
    refreshKey,
  });

  // Escape closes Activity after dialogs, menus, selection, and an unfocused inspector.
  const childModalOpen = lightboxOpen || cancelTarget !== null || stopExternalTarget !== null;
  useEffect(() => {
    if (!drawerOpen || childModalOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (getScrollLockDepth() > 0) return;
      if (document.querySelector('[role="menu"]')) return;
      const focusInside = Boolean(asideRef.current?.contains(document.activeElement));
      if (inspectorOpen && !focusInside) return;
      event.preventDefault();
      closeDrawer();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [childModalOpen, closeDrawer, drawerOpen, inspectorOpen]);

  // Show job: switch to Jobs, clear any filter hiding the card, scroll into view and mark it.
  const [markedJobId, setMarkedJobId] = useState<string | null>(null);
  useEffect(() => {
    if (!focusedJobId) return;
    if (!drawerOpen) {
      clearFocusedJob();
      return;
    }
    if (activityTab !== "jobs") {
      setActivityTab("jobs");
      return;
    }
    const target = jobs.find((job) => job.id === focusedJobId);
    if (target && !matchesJobFilters(target, filters, currentFolder)) {
      updateUiSettings({ jobsDrawerFilters: DEFAULT_JOB_FILTERS });
      return;
    }
    const card = contentRef.current?.querySelector(`[data-job-id="${focusedJobId}"]`);
    if (!card) return;
    card.scrollIntoView?.({ block: "nearest" });
    setMarkedJobId(focusedJobId);
    clearFocusedJob();
  }, [
    activityTab,
    clearFocusedJob,
    currentFolder,
    drawerOpen,
    filters,
    focusedJobId,
    history.jobs,
    jobs,
    setActivityTab,
    updateUiSettings,
  ]);
  useEffect(() => {
    if (!markedJobId) return;
    const timer = window.setTimeout(() => setMarkedJobId(null), MARK_MS);
    return () => window.clearTimeout(timer);
  }, [markedJobId]);

  if (!drawerOpen) return null;

  const filtering = !isDefaultJobFilters(filters);
  const matches = (job: Job) => matchesJobFilters(job, filters, currentFolder);
  const localJobs = mergeJobLists(jobs.filter(matches), history.jobs).filter(matches);
  const sections = groupJobsForDrawer(localJobs, seenAtMs, nowMs);
  const activeLocalJobs = jobs.filter((job) => isActiveJobStatus(job.status));
  const activeJobCount = activeLocalJobs.length + videoExports.length;
  const hasLocalJobs = localJobs.length > 0;
  const hasExports = videoExports.length > 0;
  const hasHistory = jobs.length > 0 || history.total > 0 || filtering;
  const changeFilters = (next: JobFilters) => updateUiSettings({ jobsDrawerFilters: next });
  const updateFilter = (patch: Partial<JobFilters>) => changeFilters({ ...filters, ...patch });
  const folderFilterOn = Boolean(currentFolder) && filters.folder === "current";

  const closeIfOverlay = () => {
    if (overlay) closeDrawer();
  };

  const openFolder = (folderPath: string) => {
    onOpenFolder(folderPath);
    closeIfOverlay();
  };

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
                if (actions.onOpenItem?.(path) === "opened") closeIfOverlay();
              }
            : undefined
        }
        onRetryFailed={
          actions?.onRetryFailed && !job.generates
            ? (paths) => {
                closeIfOverlay();
                actions.onRetryFailed?.(job, paths);
              }
            : undefined
        }
        onRunAgain={
          actions?.onRunAgain && jobDialogSettings(job) !== undefined
            ? () => {
                closeIfOverlay();
                actions.onRunAgain?.(job);
              }
            : undefined
        }
        followUps={[
          ...jobReviewFollowUps(job, actions).map((followUp) => ({
            ...followUp,
            onClick: () => {
              closeIfOverlay();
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
      <aside
        ref={asideRef}
        id="activity-panel"
        className={classNames("activity-panel", overlay && "activity-panel--overlay")}
        aria-label="Activity"
        inert={childModalOpen || undefined}
        aria-hidden={childModalOpen || undefined}
      >
        <header className="activity-panel__header">
          <TabList
            tabs={tabs}
            label="Activity"
            className="activity-panel__tabs"
            item={(id) => ({
              label: TAB_LABELS[id],
              count:
                id === "jobs"
                  ? activeJobCount
                  : id === "training"
                    ? externalJobs.length
                    : unreadCount,
            })}
          />
          <IconButton
            icon={iconX}
            label="Close"
            variant="ghost"
            tooltip={false}
            onClick={closeDrawer}
          />
        </header>

        <div {...tabs.panelProps("jobs")} className="activity-panel__body">
          {hasHistory && (
            <div className="activity-panel__filters" role="group" aria-label="Filter jobs">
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

              <div className="activity-panel__refine">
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

          <div className="activity-panel__scroll" ref={contentRef}>
            {history.error && (
              <p className="activity-jobs__error" role="alert">
                Could not load job history. {history.error}
              </p>
            )}

            {activeJobCount === 0 && !filtering && <IdleAnvilBuddy />}

            {hasExports && (
              <section className="activity-jobs__section" aria-label="Video exports">
                <JobsSectionTitle>Video exports</JobsSectionTitle>
                <div className="activity-jobs__list">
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

            {!hasLocalJobs && filtering ? (
              filteredEmpty
            ) : hasLocalJobs ? (
              <div className="activity-jobs__local" role="region" aria-label="DataForge jobs">
                {sections.map((section) => (
                  <section
                    key={section.id}
                    className={classNames(
                      "activity-jobs__section",
                      `activity-jobs__section--${section.id}`,
                    )}
                    aria-labelledby={`activity-jobs-section-${section.id}`}
                  >
                    <JobsSectionTitle id={`activity-jobs-section-${section.id}`}>
                      {section.label}
                      <span className="activity-jobs__section-count">{section.jobs.length}</span>
                    </JobsSectionTitle>
                    <div className="activity-jobs__list">{section.jobs.map(renderJobCard)}</div>
                  </section>
                ))}
                {history.hasMore && (
                  <div className="activity-jobs__more">
                    <span className="activity-jobs__more-count">
                      Showing {history.jobs.length} of {history.total}
                    </span>
                    <Button
                      className="activity-jobs__load-more"
                      onClick={history.loadMore}
                      disabled={history.loading}
                      size="sm"
                    >
                      {history.loading ? "Loading..." : "Load more"}
                    </Button>
                  </div>
                )}
              </div>
            ) : history.loading ? (
              <p className="activity-panel__loading">Loading job history...</p>
            ) : null}
          </div>
        </div>

        <div {...tabs.panelProps("training")} className="activity-panel__body">
          <div className="activity-panel__scroll">
            {externalJobs.length === 0 ? (
              <EmptyState
                size="sm"
                variant="muted"
                buddy
                title="No training runs"
                description="Active runs from AI-Toolkit and Fizgig appear here."
                action={
                  onOpenSettingsPage ? (
                    <Button
                      size="sm"
                      onClick={() => {
                        closeIfOverlay();
                        onOpenSettingsPage({ section: "integrations", page: "integrations" });
                      }}
                    >
                      Configure integrations
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              groupByTrainer(externalJobs).map(([trainer, trainerJobs]) => (
                <section
                  key={trainer}
                  className="activity-jobs__section"
                  aria-label={`${EXTERNAL_TRAINER_LABELS[trainer]} jobs`}
                >
                  <JobsSectionTitle>{EXTERNAL_TRAINER_LABELS[trainer]}</JobsSectionTitle>
                  <div className="activity-jobs__list">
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
              ))
            )}
          </div>
        </div>

        <div {...tabs.panelProps("notifications")} className="activity-panel__body">
          {activityTab === "notifications" && (
            <div className="activity-panel__scroll activity-panel__notifications">
              <NotificationsPanel
                embedded
                history={notificationHistory}
                actionFor={actionFor}
                onClear={clearHistory}
                onActionDone={(label) => {
                  // Show job switches directly to Jobs; Undo acts in place without dismissing.
                  if (label !== "Show job" && label !== "Undo") closeIfOverlay();
                }}
              />
            </div>
          )}
        </div>
      </aside>

      {cancelTarget && (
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

      {stopExternalTarget && (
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
