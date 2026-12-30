import { fireEvent, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";
import { emptyAutomationSettings } from "@/entities/operation/automationPreferences";
import { useJobsActions } from "@/entities/operation/jobsActions";
import { JobSheet, type JobSheetProps } from "@/features/operations/sheet/JobSheet";
import { useStepCounts } from "@/features/operations/workflows/useStepCounts";
import { WorkflowRunDialog } from "@/features/operations/workflows/WorkflowRunDialog";
import { ServerEventsProvider } from "@/shared/events/ServerEventsProvider";
import { NotificationsProvider } from "@/shared/notifications/NotificationsProvider";
import { HOME_PATH, homeFolder, mediaItem } from "@/test/fixtures";
import { installMockBackend } from "@/test/mockBackend";
import { queryWrapper, renderWithQueryClient } from "@/test/queryClient";
import type { ComfyPresetSummary, GalleryItem, OperationId, Workflow } from "@/shared/types";

const FOLDER = HOME_PATH;
const ITEMS = homeFolder.items;
const SUNSET = ITEMS[0];

const UPSCALE_PRESET: ComfyPresetSummary = {
  name: "Upscale",
  source_kind: "image",
  generates: false,
  accepts_prompt: true,
  accepts_seed: true,
  accepts_generation_seed: true,
  accepts_loras: true,
  inputs: [],
  references: [],
};

const PORTRAIT_PRESET: ComfyPresetSummary = {
  name: "Portrait",
  source_kind: null,
  generates: true,
  accepts_prompt: true,
  accepts_seed: true,
  accepts_generation_seed: true,
  accepts_loras: true,
  inputs: [],
  references: [],
};

/** Reference-to-video: every loader is titled, so each takes a file of its own. */
const REFERENCE_PRESET: ComfyPresetSummary = {
  ...PORTRAIT_PRESET,
  name: "References",
  references: [
    { name: "Image 1", kind: "image" },
    { name: "Image 2", kind: "image" },
    { name: "Image 3", kind: "image" },
    { name: "Video 1", kind: "video" },
    { name: "Audio 1", kind: "audio" },
  ],
};

function renderNativeSheet(initialJob: OperationId, overrides: Partial<JobSheetProps> = {}) {
  const onClose = vi.fn<() => void>();
  function StartHarness() {
    const { startJob } = useJobsActions();
    return (
      <JobSheet
        folderPath={FOLDER}
        folderLabel="Photos"
        folderItems={ITEMS}
        viewItems={ITEMS}
        selectedItems={[]}
        initialJob={initialJob}
        settings={emptyAutomationSettings(FOLDER)}
        syspromptApplies
        hasCaptionBackup
        startingJobType={null}
        estimate={() => null}
        onStartJob={async (jobType, body, paths) => {
          const started = await startJob(jobType, FOLDER, body, paths);
          return Boolean(started);
        }}
        onClose={onClose}
        {...overrides}
      />
    );
  }
  const view = renderWithQueryClient(
    <ServerEventsProvider>
      <NotificationsProvider>
        <StartHarness />
      </NotificationsProvider>
    </ServerEventsProvider>,
  );
  return { ...view, onClose };
}

describe("ported native review, editing, and generation forms", () => {
  it("plans find_duplicates and strip_metadata on the server and starts generically", async () => {
    const user = userEvent.setup();
    const { requestsTo } = installMockBackend();
    const dupStartUrl = `/api/operations/find_duplicates/start?path=${encodeURIComponent(FOLDER)}`;
    const stripStartUrl = `/api/operations/strip_metadata/start?path=${encodeURIComponent(FOLDER)}`;

    const dup = renderNativeSheet("find_duplicates");
    const dupDialog = screen.getByRole("dialog", { name: "Find duplicates" });
    await user.click(within(dupDialog).getByRole("radio", { name: /Exact/ }));
    const dupRun = await within(dupDialog).findByRole("button", { name: "Run on 3 files" });
    await user.click(dupRun);
    await waitFor(() => expect(requestsTo(dupStartUrl, "POST")).toHaveLength(1));
    expect(JSON.parse(String(requestsTo(dupStartUrl, "POST")[0][1]?.body))).toEqual({
      settings: { threshold: "exact" },
    });
    dup.unmount();

    renderNativeSheet("strip_metadata");
    const stripDialog = screen.getByRole("dialog", { name: "Strip metadata" });
    const stripRun = await within(stripDialog).findByRole("button", { name: "Run on 3 files" });
    expect(stripRun).toHaveClass("button--danger-solid");
    await user.click(stripRun);
    await waitFor(() => expect(requestsTo(stripStartUrl, "POST")).toHaveLength(1));
  });

  it("blocks invalid check_quality bounds locally before /plan and starts valid runs generically", async () => {
    const user = userEvent.setup();
    const { requestsTo } = installMockBackend();
    const planUrl = `/api/operations/check_quality/plan?path=${encodeURIComponent(FOLDER)}`;
    const startUrl = `/api/operations/check_quality/start?path=${encodeURIComponent(FOLDER)}`;

    const invalid = renderNativeSheet("check_quality", {
      initialSettings: { min_seconds: 12, max_seconds: 4 },
    });
    expect(screen.getByText("The shortest clip is longer than the longest.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run on 0 files" })).toBeDisabled();
    expect(requestsTo(planUrl, "POST")).toHaveLength(0);
    invalid.unmount();

    renderNativeSheet("check_quality");
    const dialog = screen.getByRole("dialog", { name: "Check quality" });
    const runBtn = await within(dialog).findByRole("button", { name: "Run on 3 files" });
    await user.click(runBtn);
    await waitFor(() => expect(requestsTo(startUrl, "POST")).toHaveLength(1));
  });

  it("plans auto_adjust via /plan, toggles AutoAdjustSample on reset, and starts generically", async () => {
    const user = userEvent.setup();
    const { requestsTo } = installMockBackend();
    const startUrl = `/api/operations/auto_adjust/start?path=${encodeURIComponent(FOLDER)}`;

    renderNativeSheet("auto_adjust");
    const dialog = screen.getByRole("dialog", { name: "Auto-adjust" });
    expect(await within(dialog).findByRole("button", { name: "Run on 3 files" })).toBeEnabled();
    expect(within(dialog).getByText("Left as it is, right adjusted.")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("checkbox", { name: /Reset all color adjustments/ }));
    expect(within(dialog).queryByText("Left as it is, right adjusted.")).toBeNull();
    await user.click(within(dialog).getByRole("checkbox", { name: /Reset all color adjustments/ }));

    const runBtn = await within(dialog).findByRole("button", { name: "Run on 3 files" });
    await user.click(runBtn);
    await waitFor(() => expect(requestsTo(startUrl, "POST")).toHaveLength(1));
  });

  it("plans resize via /plan + /sample, blocks invalid bounds locally, and starts generically", async () => {
    const user = userEvent.setup();
    const { requestsTo } = installMockBackend({
      resizeSources: { [SUNSET.file.path]: { width: 3840, height: 2160, fit: null, scale: 0.25 } },
    });
    const planUrl = `/api/operations/resize/plan?path=${encodeURIComponent(FOLDER)}`;
    const sampleUrl = `/api/operations/resize/sample?path=${encodeURIComponent(FOLDER)}`;
    const startUrl = `/api/operations/resize/start?path=${encodeURIComponent(FOLDER)}`;

    const invalid = renderNativeSheet("resize", {
      initialSettings: { megapixels: 0, reset_size: false },
    });
    expect(screen.getByText(/Megapixels must be above 0/)).toBeInTheDocument();
    expect(requestsTo(planUrl, "POST")).toHaveLength(0);
    invalid.unmount();

    const editedSunset: GalleryItem = {
      ...SUNSET,
      file: { ...SUNSET.file, width: 960, height: 544 },
      edit: { ...SUNSET.edit, has_backup: true },
    };
    const uneditedOnly = renderNativeSheet("resize", {
      folderItems: [editedSunset, ITEMS[1]],
      viewItems: [editedSunset, ITEMS[1]],
      selectedItems: [ITEMS[1]],
    });
    const uneditedDialog = screen.getByRole("dialog", { name: "Resize" });
    expect(
      await within(uneditedDialog).findByRole("button", { name: "Run on 1 file" }),
    ).toBeEnabled();
    expect(requestsTo(sampleUrl, "POST")).toHaveLength(0);
    uneditedOnly.unmount();

    renderNativeSheet("resize", {
      folderItems: [editedSunset],
      viewItems: [editedSunset],
      selectedItems: [editedSunset],
    });
    const dialog = screen.getByRole("dialog", { name: "Resize" });
    const runBtn = await within(dialog).findByRole("button", { name: "Run on 1 file" });
    expect(runBtn).toBeEnabled();
    expect(await within(dialog).findByText("3840 × 2160, original")).toBeInTheDocument();
    expect(requestsTo(sampleUrl, "POST")).toHaveLength(1);

    await user.click(runBtn);
    await waitFor(() => expect(requestsTo(startUrl, "POST")).toHaveLength(1));
  });

  it("blocks invalid split_video ranges locally, reports clips/ server refusal, and starts generically", async () => {
    const user = userEvent.setup();
    const clipsFolder = `${FOLDER}\\clips`;
    const { requestsTo } = installMockBackend({
      folderByPath: { [clipsFolder]: { ...homeFolder, path: clipsFolder } },
    });
    const planUrl = `/api/operations/split_video/plan?path=${encodeURIComponent(FOLDER)}`;
    const startUrl = `/api/operations/split_video/start?path=${encodeURIComponent(FOLDER)}`;

    const invalid = renderNativeSheet("split_video", {
      initialSettings: { mode: "scenes", longest_seconds: 2, shortest_seconds: 5 },
    });
    expect(
      screen.getByText("The shortest clip is longer than the clip length."),
    ).toBeInTheDocument();
    expect(requestsTo(planUrl, "POST")).toHaveLength(0);
    invalid.unmount();

    const inClips = renderNativeSheet("split_video", {
      folderPath: clipsFolder,
      folderLabel: "clips",
    });
    expect(
      await screen.findByText("Cannot split videos inside a clips folder."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run on 1 file" })).toBeDisabled();
    expect(
      requestsTo(
        `/api/operations/split_video/plan?path=${encodeURIComponent(clipsFolder)}`,
        "POST",
      ),
    ).toHaveLength(1);
    inClips.unmount();

    renderNativeSheet("split_video");
    const dialog = screen.getByRole("dialog", { name: "Split into clips" });
    const runBtn = await within(dialog).findByRole("button", { name: "Run on 1 file" });
    await user.click(runBtn);
    await waitFor(() => expect(requestsTo(startUrl, "POST")).toHaveLength(1));
  });

  it("suppresses missing watermark PNG error once a local PNG is picked and uploads before /start", async () => {
    const user = userEvent.setup();
    const { requestsTo } = installMockBackend({ watermarkImageAvailable: false });
    const uploadUrl = "/api/automation/watermark/image";
    const startUrl = `/api/operations/watermark/start?path=${encodeURIComponent(FOLDER)}`;

    const createObjectUrlSpy = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:picked-png");
    const revokeObjectUrlSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const originalImage = globalThis.Image;
    class InstantImage {
      naturalWidth = 128;
      naturalHeight = 64;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal("Image", InstantImage);

    try {
      renderNativeSheet("watermark", {
        initialSettings: { text_enabled: false, image_enabled: true },
      });
      const dialog = screen.getByRole("dialog", { name: "Watermark" });
      expect(within(dialog).getByRole("checkbox", { name: "Text" })).not.toBeChecked();
      expect(within(dialog).getByRole("checkbox", { name: "Image" })).toBeChecked();
      expect(
        within(dialog).getByRole("checkbox", { name: "Strip metadata from the copies" }),
      ).not.toBeChecked();

      // Without a stored or picked PNG, the server reports the missing PNG problem.
      expect(
        await within(dialog).findByText("Choose a PNG for the watermark."),
      ).toBeInTheDocument();
      expect(await within(dialog).findByRole("button", { name: "Run on 3 files" })).toBeDisabled();

      // Picking a local PNG clears the problem locally even though the server still has no PNG.
      const fileInput = dialog.querySelector('input[type="file"]') as HTMLInputElement;
      const pngFile = new File([new Uint8Array([137, 80, 78, 71])], "logo.png", {
        type: "image/png",
      });
      fireEvent.change(fileInput, { target: { files: [pngFile] } });

      const runBtn = await within(dialog).findByRole("button", { name: "Run on 3 files" });
      await waitFor(() => expect(runBtn).toBeEnabled());
      expect(within(dialog).queryByText("Choose a PNG for the watermark.")).toBeNull();

      // Submitting uploads the picked PNG first, then starts via POST /api/operations/watermark/start.
      await user.click(runBtn);
      await waitFor(() => expect(requestsTo(uploadUrl, "PUT")).toHaveLength(1));
      await waitFor(() => expect(requestsTo(startUrl, "POST")).toHaveLength(1));
    } finally {
      createObjectUrlSpy.mockRestore();
      revokeObjectUrlSpy.mockRestore();
      vi.stubGlobal("Image", originalImage);
    }
  });

  it("refreshes comfy_run /plan once ComfyUI presets settle from checking to ready and starts generically", async () => {
    const user = userEvent.setup();
    let resolvePresets!: (response: Response) => void;
    let comfySettled = false;
    let planCalls = 0;
    const { fetchMock, requestsTo } = installMockBackend({ comfyPresets: [UPSCALE_PRESET] });
    const startUrl = `/api/operations/comfy_run/start?path=${encodeURIComponent(FOLDER)}`;

    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async (input, init) => {
        const rawUrl =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        const url = new URL(rawUrl, "http://localhost");
        if (url.pathname === "/api/automation/comfy-process/presets") {
          return new Promise<Response>((resolve) => {
            resolvePresets = (response) => {
              comfySettled = true;
              resolve(response);
            };
          });
        }
        if (url.pathname === "/api/operations/comfy_run/plan") {
          planCalls += 1;
          const base = await fetchMock(input, init);
          const payload = (await base.json()) as Record<string, unknown>;
          return new Response(
            JSON.stringify({
              ...payload,
              problem: comfySettled ? null : "ComfyUI is not reachable.",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return fetchMock(input, init);
      }),
    );

    const settings = emptyAutomationSettings(FOLDER);
    settings.comfy_run = { ...settings.comfy_run, preset: "Upscale" };
    renderNativeSheet("comfy_run", { settings });
    const dialog = screen.getByRole("dialog", { name: "Run ComfyUI workflow" });

    expect(await within(dialog).findByText("ComfyUI is not reachable.")).toBeInTheDocument();
    expect(await within(dialog).findByRole("button", { name: "Run on 2 files" })).toBeDisabled();
    expect(planCalls).toBe(1);

    resolvePresets(
      new Response(
        JSON.stringify({
          presets: [UPSCALE_PRESET],
          available: true,
          base_url: "http://comfy.test",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const runBtn = await within(dialog).findByRole("button", { name: "Run on 2 files" });
    await waitFor(() => expect(runBtn).toBeEnabled());
    expect(planCalls).toBe(2);

    await user.click(runBtn);
    await waitFor(() => expect(requestsTo(startUrl, "POST")).toHaveLength(1));
  });

  it("gives every reference a slot that keeps its place and sends the filled ones", async () => {
    const user = userEvent.setup();
    const { requestsTo } = installMockBackend({ comfyPresets: [REFERENCE_PRESET] });
    const startUrl = `/api/operations/comfy_run/start?path=${encodeURIComponent(FOLDER)}`;
    const [anna, ben, walk, voice] = ["anna.png", "ben.png", "walk.mp4", "voice.wav"].map((name) =>
      mediaItem(name, FOLDER),
    );
    const settings = emptyAutomationSettings(FOLDER);
    settings.comfy_run = {
      ...settings.comfy_run,
      preset: "References",
      by_preset: {
        References: {
          mode: "generate",
          prompt_text: "",
          inputs: {},
          references: {
            "Image 1": anna.file.path,
            "Image 3": ben.file.path,
            "Video 1": "C:\\elsewhere\\run.mp4",
          },
        },
      },
    };
    renderNativeSheet("comfy_run", { settings, folderItems: [anna, ben, walk, voice] });
    const dialog = screen.getByRole("dialog", { name: "Run ComfyUI workflow" });
    const slots = await within(dialog).findByRole("group", { name: "References, optional" });
    const slotNames = () =>
      within(slots)
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label"))
        .filter((label) => !label?.startsWith("Remove"));

    // A remembered file of another folder is dropped, as a start file is.
    expect(slotNames()).toEqual([
      "Image 1: anna.png",
      "Image 2: none",
      "Image 3: ben.png",
      "Video 1: none",
      "Audio 1: none",
    ]);

    await user.click(within(slots).getByRole("button", { name: "Remove Image 1" }));
    await user.click(within(slots).getByRole("button", { name: "Audio 1: none" }));
    await user.click(await screen.findByRole("option", { name: "voice.wav" }));
    expect(slotNames()).toEqual([
      "Image 1: none",
      "Image 2: none",
      "Image 3: ben.png",
      "Video 1: none",
      "Audio 1: voice.wav",
    ]);

    const make = await within(dialog).findByRole("button", { name: "Make 1 file" });
    await waitFor(() => expect(make).toBeEnabled());
    await user.click(make);
    await waitFor(() => expect(requestsTo(startUrl, "POST")).toHaveLength(1));
    const { settings: sent } = JSON.parse(String(requestsTo(startUrl, "POST")[0][1]?.body));
    expect(sent.references).toEqual({ "Image 3": ben.file.path, "Audio 1": voice.file.path });
  });

  it("plans comfy_showcase via /plan and starts generically", async () => {
    const user = userEvent.setup();
    const { requestsTo } = installMockBackend({ comfyPresets: [PORTRAIT_PRESET] });
    const startUrl = `/api/operations/comfy_showcase/start?path=${encodeURIComponent(FOLDER)}`;
    const settings = emptyAutomationSettings(FOLDER);
    settings.comfy_showcase = {
      ...settings.comfy_showcase,
      preset: "Portrait",
      subject_loras: ["subject_000001000.safetensors", "subject_000001500.safetensors"],
      items: [
        {
          label: "Lake",
          prompt_text: "a sunlit mountain lake",
          subject_strength: 1,
          seed: null,
          source_path: null,
          loras: [],
          inputs: {},
          enabled: true,
        },
      ],
    };

    renderNativeSheet("comfy_showcase", { settings });
    const dialog = screen.getByRole("dialog", { name: "LoRA showcase" });
    const makeBtn = await within(dialog).findByRole("button", { name: "Make 2 files" });
    await waitFor(() => expect(makeBtn).toBeEnabled());
    expect(within(dialog).getAllByText("Lake").length).toBeGreaterThanOrEqual(1);

    await user.click(makeBtn);
    await waitFor(() => expect(requestsTo(startUrl, "POST")).toHaveLength(1));
  });

  it("counts and summarizes review, editing, and ComfyUI workflow steps through server /plan and registry", async () => {
    const edited = mediaItem("sunset.png", FOLDER, {
      file: { width: 1920, height: 1080 },
      edit: { has_backup: true },
    });
    const { requestsTo } = installMockBackend({ comfyPresets: [UPSCALE_PRESET] });
    const workflow: Workflow = {
      name: "Media prep",
      steps: [
        {
          on_failed_files: "stop",
          job_type: "find_duplicates",
          settings: { threshold: "near" },
        },
        {
          on_failed_files: "stop",
          job_type: "resize",
          settings: {
            megapixels: 1,
            multiple: 16,
            mode: "larger",
            frame_rate: 24,
            reset_size: false,
          },
        },
        {
          on_failed_files: "stop",
          job_type: "watermark",
          settings: {
            text_enabled: true,
            text: "Studio",
            size: "medium",
            opacity: 50,
            position: "tiled",
            image_enabled: false,
            image_size: "medium",
            image_opacity: 100,
            image_position: "top_right",
            strip_metadata: true,
          },
        },
        {
          on_failed_files: "stop",
          job_type: "comfy_run",
          settings: {
            preset: "Upscale",
            seed: 42,
            prompt_text: "",
            inputs: {},
            overwrite_candidates: false,
          },
        },
      ],
    };

    renderWithQueryClient(
      <WorkflowRunDialog
        workflow={workflow}
        scope={{ kind: "folder", folderLabel: "Photos", itemCount: 3 }}
        stepCounts={[3, 3, 3, 2]}
        onEdit={() => {}}
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );

    expect(screen.getByText("Near matches")).toBeInTheDocument();
    expect(screen.getByText("1 MP · multiple of 16 · only larger · 24 fps")).toBeInTheDocument();
    expect(screen.getByText('Tiled "Studio" · strips metadata')).toBeInTheDocument();
    expect(screen.getByText('"Upscale" · seed 42')).toBeInTheDocument();

    const { wrapper } = queryWrapper();
    const { result } = renderHook(
      () => useStepCounts(FOLDER, { steps: workflow.steps, items: [edited], paths: null }),
      { wrapper },
    );

    await waitFor(() => expect(result.current).toEqual([3, 3, 3, 2]));
    expect(
      requestsTo(`/api/operations/find_duplicates/plan?path=${encodeURIComponent(FOLDER)}`, "POST"),
    ).toHaveLength(1);
    expect(
      requestsTo(`/api/operations/resize/plan?path=${encodeURIComponent(FOLDER)}`, "POST"),
    ).toHaveLength(1);
    expect(
      requestsTo(`/api/operations/watermark/plan?path=${encodeURIComponent(FOLDER)}`, "POST"),
    ).toHaveLength(1);
    expect(
      requestsTo(`/api/operations/comfy_run/plan?path=${encodeURIComponent(FOLDER)}`, "POST"),
    ).toHaveLength(1);
  });
});
