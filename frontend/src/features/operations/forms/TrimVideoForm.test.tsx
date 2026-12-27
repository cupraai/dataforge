import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";
import { emptyAutomationSettings } from "@/entities/operation/automationPreferences";
import { JobsProvider, useJobs } from "@/entities/operation/JobsContext";
import { JobSheet, type JobSheetProps } from "@/features/operations/sheet/JobSheet";
import { WorkflowEditorDialog } from "@/features/operations/workflows/WorkflowEditorDialog";
import { ServerEventsProvider } from "@/shared/events/ServerEventsProvider";
import { NotificationsProvider } from "@/shared/notifications/NotificationsProvider";
import { HOME_PATH, mediaItem } from "@/test/fixtures";
import { installMockBackend } from "@/test/mockBackend";
import { renderWithQueryClient } from "@/test/queryClient";
import type {
  Job,
  OperationCatalogResponse,
  OperationPlan,
  OperationRequest,
  Workflow,
} from "@/shared/types";

const FOLDER = HOME_PATH;

const LONG_CLIP = mediaItem("river.mp4", FOLDER, {
  media_type: "video",
  width: 1280,
  height: 720,
  duration: 12,
  has_backup: true,
});
const MID_CLIP = mediaItem("breeze.mov", FOLDER, {
  media_type: "video",
  width: 1280,
  height: 720,
  duration: 4,
});
const PHOTO = mediaItem("still.png", FOLDER, {
  media_type: "image",
  width: 1920,
  height: 1080,
});
const AUDIO = mediaItem("rain.wav", FOLDER, {
  media_type: "audio",
  duration: 10,
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeTrimPlan(maxSeconds: number, resetTrim = false): OperationPlan {
  if (resetTrim) {
    return {
      problem: null,
      files: [
        { name: LONG_CLIP.name, effect: "write", text: null },
        { name: MID_CLIP.name, effect: "keep", text: null },
        { name: PHOTO.name, effect: "skip", text: null },
        { name: AUDIO.name, effect: "audio", text: null },
      ],
      legend: [
        { key: "write", tone: "run", label: "Clear trim", count: 1, active: true },
        { key: "keep", tone: "dim", label: "Not trimmed", count: 1, active: false },
        { key: "skip", tone: "dim", label: "Not a video", count: 1, active: false },
        { key: "audio", tone: "dim", label: "Skip, audio", count: 1, active: false },
      ],
      action_count: 1,
      makes: 0,
      generates: false,
      verb: null,
      note: null,
    };
  }
  const activeCount = [LONG_CLIP, MID_CLIP].filter(
    (clip) => (clip.duration ?? 0) > maxSeconds,
  ).length;
  const shortEnough = 2 - activeCount;
  return {
    problem: null,
    files: [
      {
        name: LONG_CLIP.name,
        effect: (LONG_CLIP.duration ?? 0) > maxSeconds ? "write" : "keep",
        text: null,
      },
      {
        name: MID_CLIP.name,
        effect: (MID_CLIP.duration ?? 0) > maxSeconds ? "write" : "keep",
        text: null,
      },
      { name: PHOTO.name, effect: "skip", text: null },
      { name: AUDIO.name, effect: "audio", text: null },
    ],
    legend: [
      { key: "write", tone: "run", label: "Shorten", count: activeCount, active: true },
      { key: "keep", tone: "dim", label: "Short enough", count: shortEnough, active: false },
      { key: "skip", tone: "dim", label: "Not a video", count: 1, active: false },
      { key: "audio", tone: "dim", label: "Skip, audio", count: 1, active: false },
    ],
    action_count: activeCount,
    makes: 0,
    generates: false,
    verb: null,
    note: null,
  };
}

const DEFAULT_CATALOG: OperationCatalogResponse = {
  operations: [
    {
      id: "trim_video",
      label: "Trim to length",
      undo_kind: "originals",
      undo_note: "Originals are kept",
      needs: null,
      step_eligible: true,
      step_last: false,
      has_sample: false,
      sample_mode: "none",
    },
  ],
};

function installOperationRoutes(options: {
  catalog?: OperationCatalogResponse;
  onPlan?: (body: OperationRequest, url: URL) => Promise<Response> | Response;
  onStart?: (body: OperationRequest, url: URL) => Promise<Response> | Response;
}) {
  const { fetchMock } = installMockBackend();
  const baseFetch = fetchMock.getMockImplementation();
  const planRequests: Array<{ url: string; body: OperationRequest }> = [];
  const startRequests: Array<{ url: string; body: OperationRequest }> = [];

  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      const rawUrl =
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const url = new URL(rawUrl, "http://localhost");
      if (url.pathname === "/api/operations/catalog") {
        return jsonResponse(options.catalog ?? DEFAULT_CATALOG);
      }
      if (url.pathname === "/api/operations/trim_video/plan") {
        const body = init?.body ? (JSON.parse(String(init.body)) as OperationRequest) : {};
        planRequests.push({ url: rawUrl, body });
        if (options.onPlan) return options.onPlan(body, url);
        const settings = (body.settings ?? {}) as { max_seconds?: number; reset_trim?: boolean };
        return jsonResponse(makeTrimPlan(settings.max_seconds ?? 5, Boolean(settings.reset_trim)));
      }
      if (url.pathname === "/api/operations/trim_video/start") {
        const body = init?.body ? (JSON.parse(String(init.body)) as OperationRequest) : {};
        startRequests.push({ url: rawUrl, body });
        if (options.onStart) return options.onStart(body, url);
        const started: Job = {
          id: "job-trim-1",
          folder: FOLDER,
          folder_name: "Photos",
          job_type: "trim_video",
          status: "queued",
          effective_status: "queued",
          total: 0,
          processed: 0,
          stats: {},
          created_at: new Date().toISOString(),
          revision: 1,
          undoable: false,
          finished_cleanly: false,
          generates: false,
        };
        return jsonResponse(started);
      }
      return baseFetch ? baseFetch(input, init) : new Response("Not found", { status: 404 });
    }),
  );

  return { planRequests, startRequests };
}

function renderTrimSheet(overrides: Partial<JobSheetProps> = {}) {
  const onStartJob = vi.fn<JobSheetProps["onStartJob"]>().mockResolvedValue(true);
  const onClose = vi.fn<() => void>();
  const settings = emptyAutomationSettings(FOLDER);
  const items = [LONG_CLIP, MID_CLIP, PHOTO, AUDIO];
  const props: JobSheetProps = {
    folderPath: FOLDER,
    folderLabel: "Photos",
    folderItems: items,
    viewItems: items,
    selectedItems: [],
    initialJob: "trim_video",
    settings,
    syspromptApplies: true,
    hasCaptionBackup: true,
    startingJobType: null,
    estimate: () => null,
    onStartJob,
    onClose,
    ...overrides,
  };
  const view = renderWithQueryClient(<JobSheet {...props} />);
  return { ...view, onStartJob, onClose };
}

describe("trim_video pilot in JobSheet and catalog integration", () => {
  it("loads catalog metadata from GET /api/operations/catalog and renders the server plan", async () => {
    const user = userEvent.setup();
    const { planRequests } = installOperationRoutes({
      catalog: {
        operations: [
          {
            id: "trim_video",
            label: "Trim clips (server)",
            undo_kind: "originals",
            undo_note: "Server keeps every original",
            needs: null,
            step_eligible: true,
            step_last: false,
            has_sample: false,
            sample_mode: "none",
          },
        ],
      },
    });
    const { onStartJob } = renderTrimSheet();

    const dialog = await screen.findByRole("dialog", { name: "Trim clips (server)" });
    expect(await within(dialog).findByRole("button", { name: "Run on 1 file" })).toBeEnabled();
    expect(within(dialog).getByText("Server keeps every original")).toBeInTheDocument();
    expect(within(dialog).getByText("Shorten")).toBeInTheDocument();
    expect(within(dialog).getByText("Skip, audio")).toBeInTheDocument();
    // Live sample shows the overlong clip from the server plan's active subset.
    expect(within(dialog).getByText("river.mp4")).toBeInTheDocument();
    expect(planRequests).toHaveLength(1);
    expect(planRequests[0].body).toEqual({
      settings: { max_seconds: 5, keep: "start", reset_trim: false },
    });

    await user.click(within(dialog).getByRole("button", { name: "Run on 1 file" }));
    await waitFor(() =>
      expect(onStartJob).toHaveBeenCalledExactlyOnceWith(
        "trim_video",
        { max_seconds: 5, keep: "start", reset_trim: false },
        undefined,
      ),
    );
  });

  it("checks number ranges locally without requesting /plan, then allows Clear the trim", async () => {
    const user = userEvent.setup();
    const { planRequests } = installOperationRoutes({});
    const settings = emptyAutomationSettings(FOLDER);
    settings.trim_video = { max_seconds: 6, keep: "end" };

    renderTrimSheet({
      settings,
      initialSettings: { max_seconds: 0.25, keep: "start", reset_trim: false },
    });

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Longest length must be 0.5 to 3600 s.")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Run on 0 files" })).toBeDisabled();
    expect(planRequests).toHaveLength(0);

    // Clearing the trim ignores the out-of-range length and sends remembered settings to /plan.
    await user.click(within(dialog).getByRole("checkbox", { name: /Clear the trim/ }));
    expect(await within(dialog).findByRole("button", { name: "Run on 1 file" })).toBeEnabled();
    expect(within(dialog).getByText("Clear trim")).toBeInTheDocument();
    expect(planRequests).toHaveLength(1);
    expect(planRequests[0].body).toEqual({
      settings: { max_seconds: 6, keep: "end", reset_trim: true },
    });
  });

  it("keeps the last server plan on screen while a new plan is loading", async () => {
    let resolveSecond!: (response: Response) => void;
    let callCount = 0;
    installOperationRoutes({
      onPlan: (body) => {
        callCount += 1;
        const settings = (body.settings ?? {}) as { max_seconds?: number };
        if (callCount === 1) {
          return jsonResponse(makeTrimPlan(settings.max_seconds ?? 5, false));
        }
        return new Promise<Response>((resolve) => {
          resolveSecond = resolve;
        });
      },
    });

    renderTrimSheet();
    const dialog = screen.getByRole("dialog");

    // First server plan arrives: 1 file over 5 s.
    expect(await within(dialog).findByRole("button", { name: "Run on 1 file" })).toBeEnabled();
    expect(within(dialog).getByText("Ready for 1 file")).toBeInTheDocument();

    // Change Longest length to 3 s: second request stays pending.
    const lengthInput = within(dialog).getByLabelText("Longest length");
    fireEvent.change(lengthInput, { target: { value: "3" } });
    fireEvent.blur(lengthInput);

    await waitFor(() => expect(callCount).toBe(2));
    // Previous answer remains on screen while the new plan loads (no blanking or reset to 0).
    expect(within(dialog).getByRole("button", { name: "Run on 1 file" })).toBeInTheDocument();
    expect(within(dialog).getByText("Ready for 1 file")).toBeInTheDocument();
    expect(within(dialog).queryByText("Checking files...")).toBeNull();
    expect(within(dialog).queryByText("Nothing to do for these files.")).toBeNull();

    // Resolving the second request updates smoothly to 2 files over 3 s.
    resolveSecond(jsonResponse(makeTrimPlan(3, false)));
    expect(await within(dialog).findByRole("button", { name: "Run on 2 files" })).toBeEnabled();
    expect(within(dialog).getByText("Ready for 2 files")).toBeInTheDocument();
  });

  it("displays a server-reported problem from OperationPlan and disables Run", async () => {
    installOperationRoutes({
      onPlan: () =>
        jsonResponse({
          ...makeTrimPlan(5, false),
          problem: "FFmpeg is not available.",
        }),
    });

    renderTrimSheet();
    const dialog = screen.getByRole("dialog");

    expect(await within(dialog).findByText("FFmpeg is not available.")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Run on 1 file" })).toBeDisabled();
  });

  it("skips /plan when pinnedPaths is empty so an empty selection is never sent", () => {
    const { planRequests } = installOperationRoutes({});

    renderTrimSheet({ pinnedPaths: [] });

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Nothing to do for these files.")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Run on 0 files" })).toBeDisabled();
    expect(planRequests).toHaveLength(0);
  });

  it("starts trim_video through POST /api/operations/trim_video/start via JobsProvider", async () => {
    const user = userEvent.setup();
    const { startRequests } = installOperationRoutes({});

    function TrimStartHarness() {
      const { startJob } = useJobs();
      return (
        <JobSheet
          folderPath={FOLDER}
          folderLabel="Photos"
          folderItems={[LONG_CLIP, MID_CLIP, PHOTO, AUDIO]}
          viewItems={[LONG_CLIP, MID_CLIP, PHOTO, AUDIO]}
          selectedItems={[]}
          initialJob="trim_video"
          settings={emptyAutomationSettings(FOLDER)}
          syspromptApplies
          hasCaptionBackup
          startingJobType={null}
          onStartJob={async (jobType, body, paths) => {
            const started = await startJob(jobType, FOLDER, body, paths);
            return Boolean(started);
          }}
          onClose={() => {}}
        />
      );
    }

    renderWithQueryClient(
      <ServerEventsProvider>
        <NotificationsProvider>
          <JobsProvider>
            <TrimStartHarness />
          </JobsProvider>
        </NotificationsProvider>
      </ServerEventsProvider>,
    );

    const dialog = screen.getByRole("dialog");
    const runBtn = await within(dialog).findByRole("button", { name: "Run on 1 file" });
    await user.click(runBtn);

    await waitFor(() => expect(startRequests).toHaveLength(1));
    expect(startRequests[0].url).toBe(
      `/api/operations/trim_video/start?path=${encodeURIComponent(FOLDER)}`,
    );
    expect(startRequests[0].body).toEqual({
      settings: { max_seconds: 5, keep: "start", reset_trim: false },
    });
  });

  it("renders Trim to length in WorkflowEditorDialog through the operation registry", async () => {
    const user = userEvent.setup();
    const { requestsTo } = installMockBackend({ workflows: [] });

    renderWithQueryClient(
      <WorkflowEditorDialog
        workflows={[]}
        initialName={null}
        stepDialogs={{
          folderPath: FOLDER,
          folderLabel: "Photos",
          itemCount: 4,
          folderItemCount: 4,
          scopeKind: "folder",
          comfyEditPresetsAvailable: false,
        }}
        onClose={() => {}}
      />,
    );

    await user.type(screen.getByLabelText("Name"), "Trim clips");
    await user.click(screen.getByRole("option", { name: "Trim to length" }));

    const settingsRegion = screen.getByRole("region", { name: "Step settings" });
    const lengthInput = within(settingsRegion).getByLabelText("Longest length");
    fireEvent.change(lengthInput, { target: { value: "3" } });
    fireEvent.blur(lengthInput);
    await user.click(within(settingsRegion).getByRole("radio", { name: "Middle" }));

    const stepList = within(screen.getByRole("list", { name: "Steps" })).getAllByRole("listitem");
    expect(stepList[0]).toHaveTextContent("Up to 3 s, keeps the middle");

    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(requestsTo("/api/workflows", "PUT")).toHaveLength(1));
    const [[, init]] = requestsTo("/api/workflows", "PUT");
    const body = JSON.parse(init?.body as string) as { workflow: Workflow };
    expect(body.workflow.steps).toEqual([
      {
        on_failed_files: "stop",
        job_type: "trim_video",
        settings: { max_seconds: 3, keep: "middle", reset_trim: false },
      },
    ]);
  });
});
