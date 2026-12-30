import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";
import jobSheetCss from "@/styles/components/_job-sheet.scss?inline";
import * as automationQueries from "@/entities/service/automationQueries";
import { VISION_MODEL_QUERY_KEY, type VisionLlmInfo } from "@/entities/service/visionLlm";
import { AutoCaptionSample } from "@/features/operations/forms/AutoCaptionForm";
import type { OperationFormContext } from "@/features/operations/defineOperation";
import { emptyOutcomePlan } from "@/features/operations/operationPlan";
import { JobSheet, type JobSheetProps } from "@/features/operations/sheet/JobSheet";
import { emptyAutomationSettings } from "@/entities/operation/automationPreferences";
import { HOME_PATH, mediaItem } from "@/test/fixtures";
import { installMockBackend } from "@/test/mockBackend";
import { createTestQueryClient, queryWrapper, renderWithQueryClient } from "@/test/queryClient";
import type { GalleryItem } from "@/shared/types";

const FOLDER = HOME_PATH;

const SUNSET = mediaItem("sunset.png", FOLDER, {
  file: { width: 1920, height: 1080, modified_at: "2026-01-01T10:00:00Z" },
  caption: {
    has_description: true,
    has_caption_file: true,
    description: "Golden hour over the lake",
  },
});
const BEACH = mediaItem("beach.jpg", FOLDER, {
  file: { width: 2400, height: 1600, modified_at: "2026-01-02T10:00:00Z" },
  caption: { has_description: false, has_caption_file: false, description: "" },
});
const WAVES = mediaItem("waves.mp4", FOLDER, {
  file: {
    media_type: "video",
    width: 1280,
    height: 720,
    duration: 8.5,
    modified_at: "2026-01-03T10:00:00Z",
  },
  caption: { has_description: false, has_caption_file: false, description: "" },
});

function renderSheet(overrides: Partial<JobSheetProps> = {}) {
  const onStartJob = vi.fn<JobSheetProps["onStartJob"]>().mockResolvedValue(true);
  const onClose = vi.fn<() => void>();
  const settings = emptyAutomationSettings(FOLDER);
  const props: JobSheetProps = {
    folderPath: FOLDER,
    folderLabel: "Photos",
    folderItems: [SUNSET, BEACH, WAVES],
    viewItems: [SUNSET, BEACH],
    selectedItems: [SUNSET],
    initialJob: null,
    settings,
    syspromptApplies: true,
    hasCaptionBackup: true,
    queuedAfter: undefined,
    startingJobType: null,
    estimate: () => null,
    onStartJob,
    onClose,
    ...overrides,
  };
  const view = renderWithQueryClient(<JobSheet {...props} />);
  return { ...view, onStartJob, onClose };
}

describe("JobSheet", () => {
  it("opens in picker mode with searchable keyboard-navigable job list", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderSheet({ initialJob: null });

    const dialog = screen.getByRole("dialog", { name: "Run a job" });
    const search = within(dialog).getByRole("searchbox", { name: "Find a job" });

    expect(search).toHaveFocus();

    await user.type(search, "watermark");
    expect(within(dialog).getByRole("option", { name: "Watermark" })).toBeInTheDocument();
    expect(within(dialog).queryByRole("option", { name: "Resize" })).toBeNull();

    await user.clear(search);
    await user.type(search, "zzz-nothing");
    expect(within(dialog).getByText(/No job matches/)).toBeInTheDocument();

    await user.clear(search);
    await user.click(within(dialog).getByRole("option", { name: "Rename" }));
    expect(within(dialog).getByRole("heading", { level: 3, name: "Rename" })).toBeInTheDocument();
  });

  it("opens on the job that ran last", async () => {
    const user = userEvent.setup();
    installMockBackend();
    const first = renderSheet({ initialJob: "strip_metadata" });
    const runBtn = await screen.findByRole("button", { name: /^Run on 1 file$/ });
    await user.click(runBtn);
    await waitFor(() => expect(first.onStartJob).toHaveBeenCalledOnce());
    first.unmount();

    renderSheet({ initialJob: null });
    expect(screen.getByRole("option", { name: "Strip metadata" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("never empties captions without being told to", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderSheet({ initialJob: "set_captions" });

    expect(screen.getByText("Enter the caption text.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Run on/ })).toBeDisabled();

    await user.click(screen.getByRole("checkbox", { name: /Overwrite existing captions/ }));
    expect(await screen.findByRole("button", { name: "Clear 1 caption" })).toBeEnabled();
  });

  it("counts audio, shows it as skipped and never sends it", async () => {
    const user = userEvent.setup();
    installMockBackend();
    const voice = mediaItem("voice.wav", FOLDER, { file: { media_type: "audio" } });
    const { onStartJob } = renderSheet({
      initialJob: "batch_rename",
      folderItems: [SUNSET, BEACH, WAVES, voice],
      viewItems: [SUNSET, voice],
      selectedItems: [],
    });

    expect(screen.getByRole("radio", { name: /Whole folder/ })).toHaveAccessibleName(/4/);
    await user.click(screen.getByRole("radio", { name: /In view/ }));
    expect(await screen.findByText("Skip, audio")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Name stem"), "ridge");
    const runButton = await screen.findByRole("button", { name: /^Run on|^Rename/ });
    await waitFor(() => expect(runButton).toBeEnabled());
    await user.click(runButton);
    await waitFor(() => expect(onStartJob).toHaveBeenCalledOnce());
    expect(onStartJob.mock.calls[0][2]).toEqual([SUNSET.file.path]);
  });

  it("sends ComfyUI only the files the preset can load, as the preview says", async () => {
    const user = userEvent.setup();
    installMockBackend();
    const queryOptions = automationQueries.comfyPresetsQueryOptions();
    vi.spyOn(automationQueries, "comfyPresetsQueryOptions").mockReturnValue({
      ...queryOptions,
      queryFn: async () => ({
        base_url: "http://comfy.test",
        presets: [
          { name: "Upscale", inputs: [], references: [], source_kind: "image", generates: false },
        ],
        available: true,
        error: null,
      }),
    });
    const settings = emptyAutomationSettings(FOLDER);
    settings.comfy_run = { ...settings.comfy_run, preset: "Upscale" };
    const { onStartJob } = renderSheet({
      initialJob: "comfy_run",
      selectedItems: [],
      viewItems: [SUNSET, BEACH, WAVES],
      settings,
    });

    await user.click(await screen.findByRole("button", { name: "Run on 2 files" }));

    await waitFor(() => expect(onStartJob).toHaveBeenCalledOnce());
    expect(onStartJob.mock.calls[0][2]).toEqual([SUNSET.file.path, BEACH.file.path]);
  });

  it("leaves skipped audio out of the example names", () => {
    installMockBackend();
    const voice = mediaItem("voice.wav", FOLDER, { file: { media_type: "audio" } });
    const items = [SUNSET, BEACH, WAVES, voice];
    renderSheet({
      initialJob: "batch_rename",
      folderItems: items,
      viewItems: items,
      selectedItems: [],
    });

    expect(screen.getByText(/^Example:/)).toHaveTextContent("mountain_001.png to mountain_003.mp4");
  });

  it("derives Rename example extensions from scoped media and falls back to .png", async () => {
    const user = userEvent.setup();
    installMockBackend();
    const firstJpg = mediaItem("alpha.jpg", FOLDER, {
      file: { modified_at: "2026-01-01T10:00:00Z" },
    });
    const secondJpg = mediaItem("beta.JPG", FOLDER, {
      file: { modified_at: "2026-01-02T10:00:00Z" },
    });

    const jpgView = renderSheet({
      initialJob: "batch_rename",
      folderItems: [firstJpg, secondJpg],
      viewItems: [firstJpg, secondJpg],
      selectedItems: [],
    });
    expect(screen.getByText(/^Example:/)).toHaveTextContent("mountain_001.jpg to mountain_002.jpg");
    await user.type(screen.getByLabelText("Name stem"), "sample");
    expect(screen.getByText(/^Example:/)).toHaveTextContent("sample_001.jpg to sample_002.jpg");
    jpgView.unmount();

    const noExt = mediaItem("untitled", FOLDER);
    const fallbackView = renderSheet({
      initialJob: "batch_rename",
      folderItems: [noExt],
      viewItems: [noExt],
      selectedItems: [],
    });
    expect(screen.getByText(/^Example:/)).toHaveTextContent("mountain_001.png");
    fallbackView.unmount();

    renderSheet({
      initialJob: "batch_rename",
      folderItems: [],
      viewItems: [],
      selectedItems: [],
    });
    expect(screen.getByText(/^Example:/)).toHaveTextContent("mountain_001.png");
  });

  it("warns in the footer without disabling Run when the vision server answers with an HTTP error", async () => {
    installMockBackend({
      visionLoaded: false,
      visionServedModel: null,
      visionDetail: "The server answered HTTP 503",
    });
    const warningView = renderSheet({
      initialJob: "auto_caption",
      folderItems: [SUNSET, BEACH, WAVES],
      viewItems: [SUNSET, BEACH, WAVES],
      selectedItems: [],
    });

    const dialog = screen.getByRole("dialog", { name: "Auto-caption" });
    expect(await within(dialog).findByRole("status")).toHaveTextContent(
      "The server answered HTTP 503",
    );
    expect(await within(dialog).findByRole("button", { name: "Run on 3 files" })).toBeEnabled();
    const footer = dialog.querySelector(".job-sheet__est");
    expect(footer).not.toHaveTextContent("Ready for 3 files");
    expect(footer).toHaveTextContent("3 files · check server status above");
    expect(footer).toHaveTextContent("Can be undone from Activity");
    expect(dialog.querySelector(".job-sheet__est-main")).toHaveClass("job-sheet__est-main--warn");
    warningView.unmount();

    // Healthy vision status keeps the standard ready footer without warning styling.
    installMockBackend({
      visionServedModel: "huihui-ai/Huihui-Muse-Glimmer-1.5-30B-abliterated-GGUF",
    });
    renderSheet({
      initialJob: "auto_caption",
      folderItems: [SUNSET, BEACH, WAVES],
      viewItems: [SUNSET, BEACH, WAVES],
      selectedItems: [],
    });
    const readyDialog = screen.getByRole("dialog", { name: "Auto-caption" });
    expect(await within(readyDialog).findByRole("status")).toHaveTextContent(
      "Huihui-Muse-Glimmer-1.5-30B-abliterated is ready",
    );
    expect(readyDialog.querySelector(".job-form__model-name")).toHaveTextContent(
      "Huihui-Muse-Glimmer-1.5-30B-abliterated",
    );
    expect(within(readyDialog).queryByText(/huihui-ai\//)).toBeNull();
    expect(within(readyDialog).queryByText(/-GGUF/)).toBeNull();
    expect(readyDialog.querySelector(".job-sheet__est")).toHaveTextContent("Ready for 3 files");
    expect(readyDialog.querySelector(".job-sheet__est-main")).not.toHaveClass(
      "job-sheet__est-main--warn",
    );
  });

  it("retries an offline vision server inline and re-enables Run and Dry run", async () => {
    const user = userEvent.setup();
    let online = false;
    const visionRequests: string[] = [];
    const { fetchMock } = installMockBackend();
    const baseFetch = fetchMock.getMockImplementation();

    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async (input, init) => {
        const rawUrl =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        const url = new URL(rawUrl, "http://localhost");
        if (url.pathname === "/api/system/vision-llm") {
          visionRequests.push(`${url.pathname}${url.search}`);
          return new Response(
            JSON.stringify({
              model: "qwen38",
              base_url: "http://127.0.0.1:8888/v1",
              served_model: online ? "Qwen4-35B.gguf" : null,
              thinking_choices: online ? ["off", "low", "xhigh"] : null,
              detail: online ? null : "The server did not answer",
              reachable: online,
              loaded: online,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.pathname === "/api/operations/edit_captions/plan") {
          const base = baseFetch
            ? await baseFetch(input, init)
            : new Response("Not found", { status: 404 });
          const payload = (await base.json()) as Record<string, unknown>;
          return new Response(
            JSON.stringify({
              ...payload,
              problem: online ? null : "Vision server is not reachable.",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return baseFetch ? baseFetch(input, init) : new Response("Not found", { status: 404 });
      }),
    );

    const settings = emptyAutomationSettings(FOLDER);
    settings.edit_captions = { ...settings.edit_captions, instruction: "Make it concise." };
    renderSheet({ initialJob: "edit_captions", settings });

    const dialog = screen.getByRole("dialog", { name: "Edit captions" });
    expect(await within(dialog).findByRole("status")).toHaveTextContent(
      "The server did not answer",
    );
    const retryBtn = within(dialog).getByRole("button", { name: "Retry" });
    expect(within(dialog).getByRole("button", { name: "Dry run" })).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: "Run on 1 file" })).toBeDisabled();

    online = true;
    await user.click(retryBtn);

    await waitFor(() => {
      expect(within(dialog).getByRole("status")).toHaveTextContent("Qwen4-35B is ready");
      expect(within(dialog).getByRole("button", { name: "Dry run" })).toBeEnabled();
      expect(within(dialog).getByRole("button", { name: "Run on 1 file" })).toBeEnabled();
    });
    expect(within(dialog).queryByRole("button", { name: "Retry" })).toBeNull();
    expect(visionRequests).toContain("/api/system/vision-llm?refresh=true");
  });

  it("auto-rechecks with refresh=true when opened with a cached offline vision status", async () => {
    const visionRequests: string[] = [];
    const { fetchMock } = installMockBackend();
    const baseFetch = fetchMock.getMockImplementation();

    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async (input, init) => {
        const rawUrl =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        const url = new URL(rawUrl, "http://localhost");
        if (url.pathname === "/api/system/vision-llm") {
          visionRequests.push(`${url.pathname}${url.search}`);
        }
        return baseFetch ? baseFetch(input, init) : new Response("Not found", { status: 404 });
      }),
    );

    const client = createTestQueryClient();
    client.setQueryData<VisionLlmInfo>(VISION_MODEL_QUERY_KEY, {
      model: "qwen38",
      baseUrl: "http://127.0.0.1:8888/v1",
      servedModel: null,
      thinkingChoices: null,
      detail: "The server did not answer",
      reachable: false,
      loaded: false,
    });
    const { wrapper } = queryWrapper(client);
    const settings = emptyAutomationSettings(FOLDER);
    settings.edit_captions = { ...settings.edit_captions, instruction: "Make it concise." };

    render(
      <JobSheet
        folderPath={FOLDER}
        folderLabel="Photos"
        folderItems={[SUNSET, BEACH, WAVES]}
        viewItems={[SUNSET, BEACH]}
        selectedItems={[SUNSET]}
        initialJob="edit_captions"
        settings={settings}
        syspromptApplies
        hasCaptionBackup
        startingJobType={null}
        estimate={() => null}
        onStartJob={vi.fn<JobSheetProps["onStartJob"]>().mockResolvedValue(true)}
        onClose={vi.fn<() => void>()}
      />,
      { wrapper },
    );

    const dialog = screen.getByRole("dialog", { name: "Edit captions" });
    await waitFor(() => {
      expect(within(dialog).getByRole("status")).toHaveTextContent("qwen38 is ready");
      expect(within(dialog).getByRole("button", { name: "Dry run" })).toBeEnabled();
      expect(within(dialog).getByRole("button", { name: "Run on 1 file" })).toBeEnabled();
    });
    expect(visionRequests).toEqual(["/api/system/vision-llm?refresh=true"]);
  });

  it("splits narrow picker layout into bounded scrollable main and outcome panes", () => {
    const tabletBlock = jobSheetCss.match(
      /@media\s*\(max-width:\s*979px\)\s*\{([\s\S]*?)@media\s*\(max-width:\s*719px\)/,
    )?.[1];
    expect(tabletBlock).toBeDefined();
    expect(tabletBlock).toMatch(
      /\.job-sheet--picking\s+\.job-sheet__body\s*\{[^}]*grid-template-rows:\s*minmax\(0,\s*3fr\)\s+minmax\(0,\s*2fr\)/,
    );
    expect(tabletBlock).not.toMatch(
      /\.job-sheet--picking\s+\.job-outcome[^{]*\{[^}]*overflow:\s*visible/,
    );
    expect(tabletBlock).not.toMatch(
      /\.job-sheet--picking\s+\.job-sheet__body[^{]*\{[^}]*overflow:\s*auto/,
    );
  });

  it("quotes the description of a JSON draft, not its JSON", () => {
    const description = JSON.stringify({ high_level_description: "A lake at dawn." });
    const draftItem: GalleryItem = {
      ...SUNSET,
      caption: { ...SUNSET.caption, has_description: true, description },
    };
    const sampleContext = {
      folderPath: FOLDER,
      folderItems: [draftItem],
      paths: undefined,
      scopeItemCount: 1,
      visionInfo: null,
      visionReady: true,
      visionUnreachable: false,
      syspromptReady: true,
      rulesReady: true,
      hasCaptionBackup: false,
      pickedPng: null,
      onPickPng: () => {},
      onClearPickedPng: () => {},
      comfyPresets: [],
      selectedComfyPreset: null,
      comfyPresetMissing: false,
      showcaseLoras: { options: [], loading: false, note: null, refresh: () => {} },
    } satisfies OperationFormContext;
    renderWithQueryClient(
      <AutoCaptionSample
        value={emptyAutomationSettings(FOLDER).auto_caption}
        activeItems={[draftItem]}
        context={sampleContext}
        plan={{ ...emptyOutcomePlan(false), actionCount: 1, activeItems: [draftItem] }}
      />,
    );

    expect(screen.getByText(/^Drafts are used/)).toHaveTextContent("“A lake at dawn.”");
  });

  it("names a sheet with one column in the singular before a LoRA is chosen", () => {
    installMockBackend();
    renderSheet({ initialJob: "comfy_showcase" });

    expect(screen.getByText(/with labels\.$/)).toHaveTextContent("1 column, 1 row, with labels.");
  });

  it("starts a LoRA showcase with its first item already counted", async () => {
    installMockBackend();
    const settings = emptyAutomationSettings(FOLDER);
    settings.comfy_showcase = {
      ...settings.comfy_showcase,
      preset: "Portrait",
      subject_loras: ["subject.safetensors"],
    };
    renderSheet({ initialJob: "comfy_showcase", settings });

    expect(await screen.findByRole("button", { name: "Make 1 file" })).toBeInTheDocument();
    expect(screen.queryByText("Turn on at least one item.")).not.toBeInTheDocument();
  });

  it("opens focused with All jobs button and destructive action for Rename", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderSheet({ initialJob: "batch_rename", selectedItems: [] });

    const dialog = screen.getByRole("dialog", { name: "Rename" });
    expect(within(dialog).queryByRole("listbox", { name: "Jobs" })).toBeNull();

    // Missing stem shows validation warning in footer and disables Run.
    expect(within(dialog).getByText("Enter a name stem.")).toBeInTheDocument();
    const runBtn = await within(dialog).findByRole("button", { name: "Run on 2 files" });
    expect(runBtn).toBeDisabled();
    expect(runBtn).toHaveClass("button--danger-solid");

    await user.type(within(dialog).getByLabelText("Name stem"), "alpine");
    expect(within(dialog).getAllByText("alpine_001.png")).toHaveLength(2);
    await waitFor(() => expect(runBtn).toBeEnabled());
    expect(within(dialog).getByText("Cannot be undone")).toBeInTheDocument();

    // Clicking All jobs reveals the picker column.
    await user.click(within(dialog).getByRole("button", { name: "All jobs" }));
    expect(within(dialog).getByRole("listbox", { name: "Jobs" })).toBeInTheDocument();
  });

  it("switches scope between Selected, In view, and Whole folder and submits matching paths", async () => {
    const user = userEvent.setup();
    installMockBackend();
    const { onStartJob, onClose } = renderSheet({ initialJob: "strip_metadata" });

    const dialog = screen.getByRole("dialog", { name: "Strip metadata" });
    const files = within(dialog).getByRole("radiogroup", { name: "Files" });
    expect(within(files).getByRole("radio", { name: /^Selected\s*1$/ })).toBeChecked();
    expect(
      await within(dialog).findByRole("button", { name: "Run on 1 file" }),
    ).toBeInTheDocument();

    await user.click(within(files).getByRole("radio", { name: /^In view\s*2$/ }));
    expect(
      await within(dialog).findByRole("button", { name: "Run on 2 files" }),
    ).toBeInTheDocument();

    await user.click(within(files).getByRole("radio", { name: /^Whole folder\s*3$/ }));
    const runThree = await within(dialog).findByRole("button", { name: "Run on 3 files" });
    expect(runThree).toBeEnabled();

    // Submitting Whole folder passes undefined paths (whole folder on backend).
    await user.click(runThree);
    await waitFor(() => {
      expect(onStartJob).toHaveBeenCalledExactlyOnceWith("strip_metadata", {}, undefined);
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("submits with Ctrl+Enter and sends scoped paths when In view is active", async () => {
    const user = userEvent.setup();
    installMockBackend();
    const { onStartJob } = renderSheet({
      initialJob: "strip_metadata",
      selectedItems: [],
    });

    const dialog = screen.getByRole("dialog", { name: "Strip metadata" });
    expect(await within(dialog).findByRole("button", { name: "Run on 2 files" })).toBeEnabled();

    await user.keyboard("{Control>}{Enter}{/Control}");
    await waitFor(() => {
      expect(onStartJob).toHaveBeenCalledExactlyOnceWith("strip_metadata", {}, [
        SUNSET.file.path,
        BEACH.file.path,
      ]);
    });
  });

  it("sends a number that is still being typed when Ctrl+Enter runs the job", async () => {
    const user = userEvent.setup();
    installMockBackend();
    const { onStartJob } = renderSheet({ initialJob: "batch_rename" });

    await user.type(screen.getByLabelText("Name stem"), "ridge");
    const start = screen.getByRole("textbox", { name: "Start number" });
    await waitFor(() => expect(screen.getByRole("button", { name: /^Run on/ })).toBeEnabled());
    await user.clear(start);
    await user.type(start, "7{Control>}{Enter}{/Control}");

    await waitFor(() => expect(onStartJob).toHaveBeenCalledOnce());
    expect(onStartJob.mock.calls[0][1]).toMatchObject({ start_number: 7 });
  });

  it("renders live Find & replace word diff and disables Search in Append mode", async () => {
    const user = userEvent.setup();
    installMockBackend();
    renderSheet({ initialJob: "replace_captions", selectedItems: [] });

    const dialog = screen.getByRole("dialog", { name: "Find & replace" });
    await user.type(within(dialog).getByLabelText("Search for"), "lake");
    await user.type(within(dialog).getByLabelText("Replace with"), "fjord");

    await waitFor(() => {
      expect(within(dialog).getByRole("button", { name: "Run on 1 file" })).toBeEnabled();
    });
    expect(within(dialog).getByText("sunset.png")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("radio", { name: "Add suffix" }));
    expect(within(dialog).queryByLabelText("Search for")).toBeNull();
    expect(within(dialog).getByLabelText("Text after each caption")).toBeInTheDocument();
  });

  it("previews an edited file from its original size", async () => {
    installMockBackend({
      resizeSources: { [SUNSET.file.path]: { width: 3840, height: 2160, fit: null, scale: 0.25 } },
    });
    const settings = emptyAutomationSettings(FOLDER);
    settings.resize = { megapixels: 1, multiple: 16, mode: "larger", frame_rate: null };
    renderSheet({
      initialJob: "resize",
      settings,
      // An earlier run left it small, so its listed size alone would need nothing.
      selectedItems: [
        {
          ...SUNSET,
          file: { ...SUNSET.file, width: 960, height: 544 },
          edit: { ...SUNSET.edit, has_backup: true },
        },
      ],
    });

    const dialog = screen.getByRole("dialog", { name: "Resize" });
    expect(await within(dialog).findByRole("button", { name: "Run on 1 file" })).toBeEnabled();
    expect(await within(dialog).findByText("3840 × 2160, original")).toBeInTheDocument();
    expect(within(dialog).getByRole("columnheader", { name: "From" })).toBeInTheDocument();
    expect(within(dialog).queryByText("Edited files may differ.")).not.toBeInTheDocument();
  });

  it("preserves remembered resize settings when Reset size to the original is checked", async () => {
    const user = userEvent.setup();
    installMockBackend({
      resizeSources: { [SUNSET.file.path]: { width: 3840, height: 2160, fit: null, scale: 0.5 } },
    });
    const settings = emptyAutomationSettings(FOLDER);
    settings.resize = { megapixels: 1.5, multiple: 16, mode: "both", frame_rate: 24 };
    const { onStartJob } = renderSheet({
      initialJob: "resize",
      settings,
      selectedItems: [],
      folderItems: [{ ...SUNSET, edit: { ...SUNSET.edit, has_backup: true } }, BEACH],
      viewItems: [{ ...SUNSET, edit: { ...SUNSET.edit, has_backup: true } }, BEACH],
    });

    const dialog = screen.getByRole("dialog", { name: "Resize" });
    fireEvent.change(within(dialog).getByLabelText("Megapixels"), { target: { value: "3" } });
    await user.click(within(dialog).getByRole("checkbox", { name: /Reset size to the original/ }));
    expect(within(dialog).getByLabelText("Megapixels")).toBeDisabled();

    const runBtn = await within(dialog).findByRole("button", { name: "Run on 1 file" });
    await waitFor(() => expect(runBtn).toBeEnabled());
    await user.click(runBtn);
    await waitFor(() => {
      expect(onStartJob).toHaveBeenCalledExactlyOnceWith(
        "resize",
        {
          megapixels: 1.5,
          multiple: 16,
          mode: "both",
          frame_rate: 24,
          reset_size: true,
        },
        undefined,
      );
    });
  });

  it("shows live watermark preview, queue wording, and generating showcase figure", async () => {
    const user = userEvent.setup();
    installMockBackend();
    const portrait = mediaItem("portrait.png", FOLDER, { file: { width: 1080, height: 1920 } });
    const { unmount } = renderSheet({
      initialJob: "watermark",
      selectedItems: [SUNSET, portrait],
      queuedAfter: "behind Auto-caption",
    });

    const wmDialog = screen.getByRole("dialog", { name: "Watermark" });
    await user.type(within(wmDialog).getByLabelText("Watermark text"), "Studio");
    await waitFor(() => expect(within(wmDialog).getAllByText("Studio")).toHaveLength(2));
    expect(await within(wmDialog).findByRole("button", { name: "Add to queue" })).toBeEnabled();
    expect(within(wmDialog).getByText("Queues behind Auto-caption")).toBeInTheDocument();
    unmount();

    const settings = emptyAutomationSettings(FOLDER);
    settings.comfy_showcase = {
      ...settings.comfy_showcase,
      preset: "Portrait",
      subject_loras: ["subject_000001000.safetensors", "subject_000001500.safetensors"],
      items: [
        {
          label: "Portrait",
          prompt_text: "a portrait",
          subject_strength: 1,
          seed: null,
          source_path: null,
          loras: [],
          inputs: {},
          enabled: true,
        },
      ],
    };
    renderSheet({ initialJob: "comfy_showcase", settings });
    const scDialog = screen.getByRole("dialog", { name: "LoRA showcase" });
    expect(await within(scDialog).findByText(/New files go into/)).toBeInTheDocument();
    expect(
      await within(scDialog).findByRole("button", { name: "Make 2 files" }),
    ).toBeInTheDocument();
  });
});
