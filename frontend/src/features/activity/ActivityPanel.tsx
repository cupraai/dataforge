import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { foldersMatch } from "@/shared/lib/folderPath";
import {
  useActivityOpen,
  useActivityPanelStore,
  useActivityTab,
  useFocusedJobId,
  type ActivityTab,
} from "@/entities/operation/activityPanelStore";
import {
  useCancellingJobId,
  useResumingJobId,
  useStoppingExternalJobKey,
} from "@/entities/operation/jobPendingStore";
import { useJobsActions } from "@/entities/operation/jobsActions";
import { useLiveActivity } from "@/features/activity/useLiveActivity";
import { useJobHistory } from "@/features/activity/useJobHistory";
import { useUndoJob } from "@/features/activity/useJobUndoNotifications";
import {
  EXTERNAL_TRAINER_LABELS,
  externalJobKey,
  formatExternalTrainerNames,
  summarizeExternalTrainers,
} from "@/entities/operation/externalJobs";
import {
  isDefaultJobFilters,
  jobHistoryStatusOf,
  jobsQueryFor,
  matchesJobFilters,
  mergeJobLists,
} from "@/entities/operation/jobFilters";
import {
  DEFAULT_JOB_FILTERS,
  JOB_STATUS_FILTER_OPTIONS,
  type JobFilters,
} from "@/entities/preferences/jobFilterPreferences";
import {
  jobReviewFollowUps,
  type CurrentJobActions,
  type JobFollowUp,
} from "@/features/activity/jobFollowUps";
import { groupJobsForDrawer } from "@/entities/operation/jobInsights";
import { jobDialogSettings } from "@/entities/operation/jobSettings";
import { isActiveJobStatus, queuedFolderJobs, queueSpot } from "@/entities/operation/jobs";
import { stoppedWorkflowSteps } from "@/entities/operation/workflowResume";
import type { SettingsPageTarget } from "@/entities/preferences/settingsPage";
import { ANVIL_BUDDY_SCENES, NAPS, type AnvilBuddyScene } from "@/shared/anvilBuddy/scenes";
import { pickOne, useAnvilBuddyAnimation } from "@/shared/anvilBuddy/useAnvilBuddyAnimation";
import { getScrollLockDepth } from "@/shared/hooks/scrollLockManager";
import { useTabList } from "@/shared/hooks/useTabList";
import { useTicker } from "@/shared/hooks/useTicker";
import { iconBookImage, iconFilterX, iconPlay, iconUnplug, iconX } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { useNotificationHistory } from "@/shared/notifications/notifications";
import { NotificationsPanel } from "@/shared/notifications/NotificationsPanel";
import { useUiSettings, useUpdateUiSettings } from "@/entities/preferences/uiPreferences";
import type { ExternalJob, Job } from "@/shared/types";
import { AnvilBuddy } from "@/shared/ui/AnvilBuddy";
import { Button } from "@/shared/ui/Button";
import { EmptyState } from "@/shared/ui/EmptyState";
import { IconButton } from "@/shared/ui/IconButton";
import { Select } from "@/shared/ui/Select";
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
  /** Opens the story a finished render belongs to; not offered inside Studio itself. */
  onOpenStudioProject?: (projectPath: string) => void;
  onOpenSettingsPage?: (target: SettingsPageTarget) => void;
  /** Whether the inspector is currently docked beside the work area. */
  inspectorOpen?: boolean;
  /** Float over the work area instead of claiming a column (narrow windows or Review). */
  overlay?: boolean;
  /** How many dialogs the panel is in itself: 1 in the video editor. */
  dialogDepth?: number;
}

/** The buddy naps while nothing runs, and works out in Training; pointing at it wakes it. */
function IdleAnvilBuddy({
  children,
  action,
  training = false,
}: {
  children: ReactNode;
  action?: ReactNode;
  training?: boolean;
}) {
  const [nap] = useState<AnvilBuddyScene>(() => ({ rest: pickOne(NAPS) }));
  const buddy = useAnvilBuddyAnimation(training ? ANVIL_BUDDY_SCENES.training : nap);
  return (
    <div className="activity-panel__idle">
      <AnvilBuddy {...buddy} fade className="activity-panel__idle-buddy" />
      <p>{children}</p>
      {action}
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
  onOpenStudioProject,
  onOpenSettingsPage,
  currentActions,
  inspectorOpen = false,
  overlay = false,
  dialogDepth = 0,
}: ActivityPanelProps) {
  const { jobs, externalJobs, externalTrainers, videoExports, cancelVideoExport, seenAtMs } =
    useLiveActivity();
  const { cancelJob, stopExternalJob, deleteJob, resumeWorkflow } = useJobsActions();
  const drawerOpen = useActivityOpen();
  const activityTab = useActivityTab();
  const focusedJobId = useFocusedJobId();
  const setActivityTab = useActivityPanelStore((state) => state.setTab);
  const closeDrawer = useActivityPanelStore((state) => state.closeDrawer);
  const clearFocusedJob = useActivityPanelStore((state) => state.clearFocusedJob);
  const setShownJobFilter = useActivityPanelStore((state) => state.setShownJobFilter);
  const cancellingJobId = useCancellingJobId(jobs);
  const stoppingExternalJobKey = useStoppingExternalJobKey();
  const resumingJobId = useResumingJobId();
  const {
    history: notificationHistory,
    unreadResults,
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
      if (getScrollLockDepth() > dialogDepth) return;
      if (document.querySelector('[role="menu"]')) return;
      const focusInside = Boolean(asideRef.current?.contains(document.activeElement));
      if (inspectorOpen && !focusInside) return;
      event.preventDefault();
      closeDrawer();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [childModalOpen, closeDrawer, dialogDepth, drawerOpen, inspectorOpen]);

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
  const trainerSummary = summarizeExternalTrainers(externalTrainers);
  const unreachableTrainerNames = formatExternalTrainerNames(trainerSummary.unreachable);

  const closeIfOverlay = () => {
    if (overlay) closeDrawer();
  };

  const configureTrainersButton = onOpenSettingsPage ? (
    <Button
      size="sm"
      onClick={() => {
        closeIfOverlay();
        onOpenSettingsPage({ section: "integrations", page: "trainers" });
      }}
    >
      Configure integrations
    </Button>
  ) : undefined;

  const renderUnreachableTrainersNote = (withAction: boolean) =>
    trainerSummary.unreachable.length > 0 ? (
      <div className="activity-panel__trainer-note" role="status">
        <span
          className="activity-panel__trainer-dot activity-panel__trainer-dot--offline"
          aria-hidden="true"
        />
        <span className="activity-panel__trainer-note-text">
          Could not reach {unreachableTrainerNames}.
        </span>
        {withAction && configureTrainersButton}
      </div>
    ) : null;

  const renderTrainingBody = () => {
    if (externalJobs.length > 0) {
      return (
        <>
          <div className="activity-jobs__list">
            {externalJobs.map((job) => (
              <ExternalJobCard
                key={externalJobKey(job)}
                job={job}
                onOpenFolder={openFolder}
                stopping={stoppingExternalJobKey === externalJobKey(job)}
                onStop={(stopped) => setStopExternalTarget(stopped)}
                onLightboxOpenChange={setLightboxOpen}
              />
            ))}
          </div>
          {renderUnreachableTrainersNote(true)}
        </>
      );
    }

    if (activityTab !== "training") return null;

    if (trainerSummary.connectivity === "all-unreachable") {
      const single = trainerSummary.unreachable.length === 1;
      return (
        <EmptyState
          size="sm"
          variant="muted"
          role="status"
          className="activity-panel__trainers-offline"
          icon={iconUnplug}
          title={
            single ? `Could not reach ${unreachableTrainerNames}.` : "Could not reach any trainers."
          }
          description={
            single
              ? `Start ${unreachableTrainerNames} or check its URL in Settings.`
              : "Start a trainer or check its URL in Settings."
          }
          action={configureTrainersButton}
        >
          <ul className="activity-panel__trainer-list" aria-label="Trainer status">
            {externalTrainers.map((trainer) => (
              <li key={trainer.provider} className="activity-panel__trainer-pill">
                <span
                  className="activity-panel__trainer-dot activity-panel__trainer-dot--offline"
                  aria-hidden="true"
                />
                <span>{EXTERNAL_TRAINER_LABELS[trainer.provider]}</span>
                <span className="activity-panel__trainer-state">Offline</span>
              </li>
            ))}
          </ul>
        </EmptyState>
      );
    }

    return (
      <>
        <IdleAnvilBuddy training action={configureTrainersButton}>
          No training is running.
        </IdleAnvilBuddy>
        {renderUnreachableTrainersNote(false)}
      </>
    );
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

  const studioFollowUp = (job: Job): JobFollowUp[] => {
    const projectPath = job.settings?.project_path;
    if (job.job_type !== "studio_render" || typeof projectPath !== "string") return [];
    if (!onOpenStudioProject) return [];
    return [
      {
        label: "Open in Studio",
        icon: iconBookImage,
        onClick: () => {
          closeIfOverlay();
          onOpenStudioProject(projectPath);
        },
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
        marked={markedJobId === job.id}
        nowMs={nowMs}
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
          ...studioFollowUp(job),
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
                    : unreadResults.length,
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
              <Select
                size="sm"
                aria-label="Status"
                className={classNames(
                  "activity-jobs__status",
                  filters.status !== "all" && "activity-jobs__filter--on",
                )}
                value={filters.status}
                onChange={(event) =>
                  updateFilter({ status: event.target.value as JobFilters["status"] })
                }
              >
                {JOB_STATUS_FILTER_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.title}
                  </option>
                ))}
              </Select>
              <JobTypeFilterMenu
                value={filters.jobTypes}
                onChange={(jobTypes) => updateFilter({ jobTypes })}
              />
              <Button
                size="sm"
                pressed={folderFilterOn}
                disabled={!currentFolder}
                onClick={() => updateFilter({ folder: folderFilterOn ? "all" : "current" })}
              >
                This folder
              </Button>
            </div>
          )}

          <div className="activity-panel__scroll" ref={contentRef}>
            {history.error && (
              <p className="activity-jobs__error" role="alert">
                Could not load job history. {history.error}
              </p>
            )}

            {/* Mounted with its tab, so it starts when the tab opens and stops when it closes. */}
            {activityTab === "jobs" && activeJobCount === 0 && !filtering && (
              <IdleAnvilBuddy>Nothing is running.</IdleAnvilBuddy>
            )}

            {hasExports && (
              <section className="activity-jobs__section" aria-label="Video exports">
                <JobsSectionTitle>Video exports</JobsSectionTitle>
                <div className="activity-jobs__list">
                  {videoExports.map((item) => (
                    <VideoExportCard
                      key={`export-${item.id}`}
                      item={item}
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
          <div className="activity-panel__scroll">{renderTrainingBody()}</div>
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
