import { memo } from "react";
import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { FOLDER_INSTRUCTIONS_KEY } from "@/entities/caption/useFolderInstructions";
import { useActivityPanelStore } from "@/entities/operation/activityPanelStore";
import { fetchExternalJobs, stopExternalJob } from "@/entities/operation/api/externalJobs";
import {
  cancelJob,
  deleteAllJobs,
  deleteJob,
  fetchJobs,
  type fetchLatestFolderJob,
} from "@/entities/operation/api/jobs";
import type * as OperationsApi from "@/entities/operation/api/operations";
import { startOperation } from "@/entities/operation/api/operations";
import { useCancellingJobId } from "@/entities/operation/jobPendingStore";
import {
  CONNECTED_ACTIVE_POLL_MS,
  DISCONNECTED_ACTIVE_POLL_MS,
} from "@/entities/operation/jobQueries";
import { useJobsActions, type JobsActions } from "@/entities/operation/jobsActions";
import { JOBS_SEEN_AT_KEY } from "@/entities/operation/jobSeen";
import { useDeleteAllJobs } from "@/entities/operation/useDeleteAllJobs";
import { ActivitySync } from "@/features/activity/ActivitySync";
import { useLiveActivity, type LiveActivitySnapshot } from "@/features/activity/useLiveActivity";
import { ServerEventsProvider } from "@/shared/events/ServerEventsProvider";
import { NotificationsProvider } from "@/shared/notifications/NotificationsProvider";
import type {
  ExternalJobsResponse,
  Job,
  JobsResponse,
  RunProgressEvent,
  VideoProjectExportState,
} from "@/shared/types";
import { installFakeEventSource, type FakeStream } from "@/test/fakeEventSource";
import { externalJob, externalJobsListing, job } from "@/test/fixtures";
import { installMockBackend } from "@/test/mockBackend";
import { queryWrapper } from "@/test/queryClient";

vi.mock("@/entities/operation/api/jobs", () => ({
  fetchJobs: vi.fn<typeof fetchJobs>(),
  fetchLatestFolderJob: vi.fn<typeof fetchLatestFolderJob>(),
  cancelJob: vi.fn<typeof cancelJob>(),
  deleteJob: vi.fn<typeof deleteJob>(),
  deleteAllJobs: vi.fn<typeof deleteAllJobs>(),
}));

vi.mock("@/entities/operation/api/operations", async (importOriginal) => {
  const actual = await importOriginal<typeof OperationsApi>();
  return {
    ...actual,
    startOperation: vi.fn<typeof startOperation>(),
  };
});

vi.mock("@/entities/operation/api/externalJobs", () => ({
  fetchExternalJobs: vi.fn<typeof fetchExternalJobs>(),
  stopExternalJob: vi.fn<typeof stopExternalJob>(),
}));

const listJobs = vi.mocked(fetchJobs);
const deleteJobMock = vi.mocked(deleteJob);
const deleteAllJobsMock = vi.mocked(deleteAllJobs);
const listExternalJobs = vi.mocked(fetchExternalJobs);
const startOperationMock = vi.mocked(startOperation);
const cancelJobMock = vi.mocked(cancelJob);
const stopExternalMock = vi.mocked(stopExternalJob);

const runningJob = job({ id: "job-1", status: "running", total: 10, processed: 3, revision: 5 });

function jobEvent(entry: Job): RunProgressEvent {
  return {
    type: "run_progress",
    kind: "job",
    id: entry.id,
    operation: entry.job_type,
    revision: entry.revision,
    status: entry.status,
    folder: entry.folder,
    job: entry,
  };
}

function exportEvent(entry: VideoProjectExportState): RunProgressEvent {
  return {
    type: "run_progress",
    kind: "export",
    id: entry.id,
    operation: "timeline_export",
    revision: 1,
    status: "running",
    folder: entry.folder,
    progress: entry.progress,
    export: entry,
  };
}

function listing(jobs = [runningJob], revision = 10): JobsResponse {
  return { jobs, active_count: jobs.length, total: jobs.length, revision };
}

function externalSnapshot(revision: number, available = true): ExternalJobsResponse {
  return externalJobsListing([], { available: available ? ["ai_toolkit"] : [], revision });
}

/** A promise the test settles by hand, to hold a request in flight. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

interface CombinedActivityState extends LiveActivitySnapshot, JobsActions {
  cancellingJobId: string | null;
  toggleDrawer: () => void;
  closeDrawer: () => void;
  setShownJobFilter: (isShown: ((job: Job) => boolean) | null) => void;
}

const deleteAllRef = { current: null as (() => Promise<boolean>) | null };

function Probe({
  onRender,
  onDeleteAll,
}: {
  onRender: (value: CombinedActivityState) => void;
  onDeleteAll: (deleteAll: () => Promise<boolean>) => void;
}) {
  const live = useLiveActivity();
  const actions = useJobsActions();
  const cancellingJobId = useCancellingJobId(live.jobs);
  const toggleDrawer = useActivityPanelStore((state) => state.toggleDrawer);
  const closeDrawer = useActivityPanelStore((state) => state.closeDrawer);
  const setShownJobFilter = useActivityPanelStore((state) => state.setShownJobFilter);

  onRender({
    ...live,
    ...actions,
    cancellingJobId,
    toggleDrawer,
    closeDrawer,
    setShownJobFilter,
  });
  onDeleteAll(useDeleteAllJobs().deleteAll);
  return null;
}

function renderActivity({ wrapper } = queryWrapper()) {
  const latest = { current: null as CombinedActivityState | null };

  render(
    <NotificationsProvider>
      <ServerEventsProvider>
        <ActivitySync />
        <Probe
          onRender={(value) => {
            latest.current = value;
          }}
          onDeleteAll={(deleteAll) => {
            deleteAllRef.current = deleteAll;
          }}
        />
      </ServerEventsProvider>
    </NotificationsProvider>,
    { wrapper },
  );

  return latest;
}

async function connect(stream: FakeStream) {
  await waitFor(() => expect(() => stream.source()).not.toThrow());
  await act(async () => {
    stream.open();
  });
}

function becomeVisible() {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => "visible",
  });
  // Bubbles, as the browser's does: the query client listens on window.
  document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
}

beforeEach(() => {
  listJobs.mockResolvedValue(listing());
  listExternalJobs.mockResolvedValue(externalSnapshot(1, false));
  installMockBackend();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("ActivitySync and split activity hooks", () => {
  it("polls on a timer while there is no push stream", async () => {
    vi.useFakeTimers();

    renderActivity();

    await vi.waitFor(() => expect(listJobs).toHaveBeenCalledTimes(1));

    // An active job keeps the fallback on its fast cadence.
    await vi.advanceTimersByTimeAsync(DISCONNECTED_ACTIVE_POLL_MS);
    expect(listJobs).toHaveBeenCalledTimes(2);
  });

  it("takes push updates while connected and only safety-polls on a slow cadence", async () => {
    vi.useFakeTimers();
    const stream = installFakeEventSource();
    renderActivity();
    await vi.waitFor(() => expect(listJobs).toHaveBeenCalled());

    await act(async () => {
      stream.open();
    });
    // Connecting re-reads once, because the stream carries no history.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    const callsAfterConnect = listJobs.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(DISCONNECTED_ACTIVE_POLL_MS);
    });
    expect(listJobs).toHaveBeenCalledTimes(callsAfterConnect);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(CONNECTED_ACTIVE_POLL_MS);
    });
    expect(listJobs.mock.calls.length).toBeGreaterThan(callsAfterConnect);
  });

  it("ignores a frame type it does not recognise", async () => {
    const stream = installFakeEventSource();
    const latest = renderActivity();
    await connect(stream);
    await waitFor(() => expect(latest.current?.jobs).toHaveLength(1));

    await act(async () => {
      stream.push({ type: "heartbeat" });
    });

    expect(latest.current?.externalJobs).toEqual([]);
    expect(latest.current?.activeCount).toBe(1);
    expect(latest.current?.jobs).toHaveLength(1);
  });

  it("resumes polling when the stream drops", async () => {
    const stream = installFakeEventSource();
    renderActivity();
    await connect(stream);
    await waitFor(() => expect(listJobs).toHaveBeenCalled());

    act(() => stream.source().onerror?.());

    const callsBefore = listJobs.mock.calls.length;
    await waitFor(() => expect(listJobs.mock.calls.length).toBeGreaterThan(callsBefore));
  });

  it("applies a pushed job snapshot without refetching", async () => {
    const stream = installFakeEventSource();
    const latest = renderActivity();
    await connect(stream);
    await waitFor(() => expect(latest.current?.jobs).toHaveLength(1));

    // Hang later polls so a safety fetch cannot supply the assertion from the static mock.
    listJobs.mockReturnValue(new Promise(() => {}));
    const callsBeforePush = listJobs.mock.calls.length;

    act(() => {
      stream.push(jobEvent({ ...runningJob, processed: 9, status: "completed", revision: 20 }));
    });

    await waitFor(() => expect(latest.current?.jobs[0].processed).toBe(9));
    expect(latest.current?.activeCount).toBe(0);
    expect(listJobs).toHaveBeenCalledTimes(callsBeforePush);
  });

  it("re-reads folder instructions when a job that locks them finishes", async () => {
    const stream = installFakeEventSource();
    const query = queryWrapper();
    const latest = renderActivity(query);
    await connect(stream);
    await waitFor(() => expect(latest.current?.jobs).toHaveLength(1));

    const key = [...FOLDER_INSTRUCTIONS_KEY, "folder"];
    query.client.setQueryData(key, {});
    act(() => {
      stream.push(jobEvent({ ...runningJob, status: "completed", revision: 20 }));
    });

    await waitFor(() => expect(query.client.getQueryState(key)?.isInvalidated).toBe(true));
  });

  it("keeps a job pushed mid-request when the response predates the push", async () => {
    // Applying a stale in-flight listing as is would roll the job back to running.
    const held = deferred<JobsResponse>();
    listJobs.mockReturnValueOnce(held.promise);
    listJobs.mockReturnValue(new Promise(() => {}));

    const stream = installFakeEventSource();
    const latest = renderActivity();
    await waitFor(() => expect(listJobs).toHaveBeenCalled());

    act(() => {
      stream.push(jobEvent({ ...runningJob, processed: 9, status: "completed", revision: 20 }));
    });
    await waitFor(() => expect(latest.current?.jobs[0]?.processed).toBe(9));

    await act(async () => {
      held.resolve(listing([runningJob], 10));
    });
    await waitFor(() => expect(listJobs).toHaveBeenCalledTimes(1));

    expect(latest.current?.jobs[0]).toMatchObject({ processed: 9, status: "completed" });
  });

  it("drops a job deleted in another tab without waiting for a poll", async () => {
    const stream = installFakeEventSource();
    const latest = renderActivity();
    await connect(stream);
    await waitFor(() => expect(latest.current?.jobs).toHaveLength(1));
    listJobs.mockReturnValue(new Promise(() => {}));

    act(() => {
      stream.push({ type: "jobs_removed", ids: ["job-1"], revision: 30 });
    });

    await waitFor(() => expect(latest.current?.jobs).toEqual([]));
  });

  it("does not let a listing read before a deletion bring the job back", async () => {
    const stream = installFakeEventSource();
    const latest = renderActivity();
    await connect(stream);
    await waitFor(() => expect(latest.current?.jobs).toHaveLength(1));

    const held = deferred<JobsResponse>();
    listJobs.mockReturnValueOnce(held.promise).mockReturnValue(new Promise(() => {}));
    act(() => latest.current!.toggleDrawer());
    await waitFor(() => expect(listJobs).toHaveBeenCalledTimes(3));

    act(() => {
      stream.push({ type: "jobs_removed", ids: ["job-1"], revision: 30 });
    });
    await waitFor(() => expect(latest.current?.jobs).toEqual([]));
    await act(async () => {
      held.resolve(listing([runningJob], 25));
    });

    // Give the stale listing every chance to land before checking it did not.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(latest.current?.jobs).toEqual([]);
  });

  it("refetches when the jobs drawer opens", async () => {
    const latest = renderActivity();
    await waitFor(() => expect(listJobs).toHaveBeenCalled());

    const callsBeforeOpen = listJobs.mock.calls.length;
    act(() => latest.current!.toggleDrawer());

    await waitFor(() => expect(listJobs.mock.calls.length).toBeGreaterThan(callsBeforeOpen));
  });

  it("refetches when the tab becomes visible again", async () => {
    renderActivity();
    await waitFor(() => expect(listJobs).toHaveBeenCalled());

    const callsBeforeVisible = listJobs.mock.calls.length;
    act(() => becomeVisible());

    await waitFor(() => expect(listJobs.mock.calls.length).toBeGreaterThan(callsBeforeVisible));
  });

  it("removes a deleted job at once, before the server answers", async () => {
    const answer = deferred<{ deleted_count: number }>();
    deleteJobMock.mockReturnValue(answer.promise);
    const latest = renderActivity();
    await waitFor(() => expect(latest.current?.jobs).toHaveLength(1));

    act(() => {
      void latest.current!.deleteJob("job-1");
    });

    await waitFor(() => expect(latest.current?.jobs).toEqual([]));
    listJobs.mockResolvedValue(listing([], 60));
    await act(async () => {
      answer.resolve({ deleted_count: 1 });
    });
    expect(latest.current?.jobs).toEqual([]);
  });

  it("puts the job back and tells the user when a single delete fails", async () => {
    deleteJobMock.mockRejectedValue(new Error("Job not found"));
    const latest = renderActivity();
    await waitFor(() => expect(latest.current?.jobs).toHaveLength(1));

    let deleted: boolean | undefined;
    await act(async () => {
      deleted = await latest.current!.deleteJob("job-1");
    });

    expect(deleted).toBe(false);
    expect(latest.current?.jobs.map((entry) => entry.id)).toEqual(["job-1"]);
    expect(await screen.findByText("Could not delete job: Job not found")).toBeInTheDocument();
  });

  it("tells the user when clearing every job fails", async () => {
    deleteAllJobsMock.mockRejectedValue(new Error("Database is locked"));
    const latest = renderActivity();
    await waitFor(() => expect(latest.current?.jobs).toHaveLength(1));

    await act(async () => {
      await deleteAllRef.current!();
    });

    expect(latest.current?.jobs).toHaveLength(1);
    expect(
      await screen.findByText("Could not delete jobs: Database is locked"),
    ).toBeInTheDocument();
  });

  it("reports success once every job is cleared", async () => {
    deleteAllJobsMock.mockResolvedValue({ deleted_count: 1 });
    const latest = renderActivity();
    await waitFor(() => expect(latest.current?.jobs).toHaveLength(1));

    let cleared: boolean | undefined;
    await act(async () => {
      cleared = await deleteAllRef.current!();
    });

    expect(cleared).toBe(true);
    expect(await screen.findByText("Deleted 1 job record.")).toBeInTheDocument();
  });

  it.each([
    [
      "start",
      () => startOperationMock,
      (state: CombinedActivityState) => state.startJob("auto_caption", "C:/data"),
    ],
    ["cancel", () => cancelJobMock, (state: CombinedActivityState) => state.cancelJob("job-1")],
    [
      "stop",
      () => stopExternalMock,
      (state: CombinedActivityState) => state.stopExternalJob(externalJob()),
    ],
  ] as const)("tells the user when a %s request fails", async (_action, mock, run) => {
    mock().mockRejectedValue(new Error("Backend unreachable"));
    const latest = renderActivity();
    await waitFor(() => expect(latest.current?.jobs).toHaveLength(1));

    await act(async () => {
      await run(latest.current!);
    });

    expect(await screen.findByText("Backend unreachable")).toBeInTheDocument();
  });

  it("refetches the external runs after a stop", async () => {
    stopExternalMock.mockResolvedValue(undefined as never);
    const latest = renderActivity();
    await waitFor(() => expect(listExternalJobs).toHaveBeenCalled());
    const reads = listExternalJobs.mock.calls.length;

    let stopped: boolean | undefined;
    await act(async () => {
      stopped = await latest.current!.stopExternalJob(externalJob());
    });

    expect(stopped).toBe(true);
    await waitFor(() => expect(listExternalJobs.mock.calls.length).toBeGreaterThan(reads));
  });

  it("marks a job as cancelling until it leaves the active states", async () => {
    vi.mocked(cancelJob).mockResolvedValue(runningJob);
    const stream = installFakeEventSource();
    const latest = renderActivity();
    await connect(stream);
    await waitFor(() => expect(latest.current?.jobs).toHaveLength(1));

    await act(async () => {
      await latest.current!.cancelJob("job-1");
    });
    await waitFor(() => expect(latest.current?.cancellingJobId).toBe("job-1"));

    act(() => {
      stream.push(jobEvent({ ...runningJob, status: "cancelled", revision: 90 }));
    });
    await waitFor(() => expect(latest.current?.cancellingJobId).toBeNull());
  });

  describe("unseen jobs", () => {
    const seenAt = Date.parse("2026-03-10T10:00:00.000Z");
    const finishedJob = (id: string, status: "completed" | "failed", finishedAt: string) =>
      job({ id, status, finished_at: finishedAt, revision: 5 });

    beforeEach(() => {
      localStorage.setItem(JOBS_SEEN_AT_KEY, String(seenAt));
      listJobs.mockResolvedValue(
        listing([
          finishedJob("old", "completed", "2026-03-10T09:00:00.000Z"),
          finishedJob("new-ok", "completed", "2026-03-10T11:00:00.000Z"),
          finishedJob("new-failed", "failed", "2026-03-10T11:30:00.000Z"),
        ]),
      );
    });

    it("counts jobs that finished after the drawer was last closed", async () => {
      const latest = renderActivity();

      await waitFor(() => expect(latest.current?.unseenCount).toBe(2));
      expect(latest.current?.unseenFailed).toBe(true);
      expect(latest.current?.unseenWarning).toBe(false);
    });

    it("flags unseen jobs that finished with warnings", async () => {
      listJobs.mockResolvedValue(
        listing([
          job({
            id: "new-warned",
            status: "completed",
            warning: "1 file was skipped.",
            finished_at: "2026-03-10T11:00:00.000Z",
            revision: 5,
          }),
        ]),
      );
      const latest = renderActivity();

      await waitFor(() => expect(latest.current?.unseenCount).toBe(1));
      expect(latest.current?.unseenWarning).toBe(true);
      expect(latest.current?.unseenFailed).toBe(false);
    });

    it("keeps them unseen while the drawer is open and marks them seen on close", async () => {
      const latest = renderActivity();
      await waitFor(() => expect(latest.current?.unseenCount).toBe(2));

      act(() => latest.current!.toggleDrawer());
      expect(latest.current?.unseenCount).toBe(2);
      expect(latest.current?.seenAtMs).toBe(seenAt);

      act(() => latest.current!.closeDrawer());
      expect(latest.current?.unseenCount).toBe(0);
      expect(Number(localStorage.getItem(JOBS_SEEN_AT_KEY))).toBeGreaterThanOrEqual(
        Date.parse("2026-03-10T11:30:00.000Z"),
      );
    });

    it("keeps a job the drawer's filter hid unseen on close", async () => {
      const latest = renderActivity();
      await waitFor(() => expect(latest.current?.unseenCount).toBe(2));

      act(() => latest.current!.toggleDrawer());
      latest.current!.setShownJobFilter((entry) => entry.status === "completed");
      act(() => latest.current!.closeDrawer());

      expect(latest.current?.unseenCount).toBe(1);
      expect(latest.current?.seenAtMs).toBe(Date.parse("2026-03-10T11:30:00.000Z") - 1);
    });

    it("follows another tab marking the same jobs seen", async () => {
      const latest = renderActivity();
      await waitFor(() => expect(latest.current?.unseenCount).toBe(2));

      const later = String(Date.parse("2026-03-10T12:00:00.000Z"));
      act(() => {
        window.dispatchEvent(
          new StorageEvent("storage", { key: JOBS_SEEN_AT_KEY, newValue: later }),
        );
      });

      expect(latest.current?.unseenCount).toBe(0);
    });
  });

  it("does not re-render useJobsActions consumers on SSE job progress ticks", async () => {
    const stream = installFakeEventSource();
    const onRender = vi.fn<(actions: ReturnType<typeof useJobsActions>) => void>();

    const ActionConsumer = memo(function ActionConsumer({
      recordRender,
    }: {
      recordRender: (actions: ReturnType<typeof useJobsActions>) => void;
    }) {
      recordRender(useJobsActions());
      return null;
    });

    const { wrapper } = queryWrapper();
    render(
      <NotificationsProvider>
        <ServerEventsProvider>
          <ActivitySync />
          <ActionConsumer recordRender={onRender} />
        </ServerEventsProvider>
      </NotificationsProvider>,
      { wrapper },
    );

    await connect(stream);
    const getLatestActions = () => onRender.mock.calls.at(-1)?.[0];
    await waitFor(() => expect(getLatestActions()?.getJobs()).toHaveLength(1));
    const rendersBeforeTicks = onRender.mock.calls.length;

    act(() => {
      stream.push(jobEvent({ ...runningJob, processed: 6, revision: 20 }));
      stream.push(jobEvent({ ...runningJob, processed: 8, revision: 21 }));
    });

    await waitFor(() => expect(getLatestActions()?.getJobs()[0]?.processed).toBe(8));
    expect(onRender).toHaveBeenCalledTimes(rendersBeforeTicks);
  });

  it("updates videoExports in useLiveActivity via ActivitySync without duplicate listeners", async () => {
    const stream = installFakeEventSource();
    const latest = renderActivity();
    await connect(stream);
    await waitFor(() => expect(latest.current?.jobs).toHaveLength(1));

    act(() => {
      stream.push(
        exportEvent({
          id: "exp-9",
          folder: "C:/data",
          status: "running",
          progress: 0.5,
          output_path: "C:/data/out.mp4",
          output_name: "out.mp4",
          project_name: "Cut",
          started_at: "2026-03-10T12:00:00.000Z",
          finished_at: null,
        }),
      );
    });

    await waitFor(() => expect(latest.current?.videoExports).toHaveLength(1));
    expect(latest.current?.videoExports[0]?.progress).toBe(0.5);
    expect(latest.current?.activeCount).toBe(2);
  });
});
