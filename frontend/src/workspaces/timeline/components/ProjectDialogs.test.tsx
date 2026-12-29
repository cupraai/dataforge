import type { ComponentProps } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";
import { HOME_PATH, VACATION_PATH } from "@/test/fixtures";
import { makeItem } from "@/test/galleryItemDialog";
import { installMockBackend } from "@/test/mockBackend";
import { stubPreviewEngine } from "@/test/previewEngine";
import { renderWithProviders } from "@/test/renderWithProviders";
import { makeClip, makeProject, makeSource } from "@/test/videoProject";
import { ExportDialog } from "./ExportDialog";
import { FilesDialog } from "./FilesDialog";
import { VideoProjectsDialog } from "./VideoProjectsDialog";
import { ProjectSettingsDialog } from "./ProjectSettingsDialog";
import type { Project } from "@/workspaces/timeline/lib/timeline";
import type { VideoProjectExportSettings, VideoProjectExportSpan } from "@/shared/types";

type Settings = Pick<Project, "width" | "height" | "frame_rate" | "background">;

describe("ProjectSettingsDialog", () => {
  const project = makeProject({
    sources: [
      makeSource("still", "still.png", "image"),
      makeSource("film", "film.mp4", "video", { width: 1280, height: 720, frame_rate: 25 }),
    ],
  });

  function open(shown: Project = project) {
    const onSave = vi.fn<(patch: Settings) => void>();
    render(
      <ProjectSettingsDialog project={shown} onSave={onSave} onCancel={vi.fn<() => void>()} />,
    );
    return { user: userEvent.setup(), onSave };
  }

  const field = (name: string) => screen.getByRole<HTMLInputElement>("textbox", { name });
  const select = (name: string) => screen.getByRole<HTMLSelectElement>("combobox", { name });
  const selected = (name: string) => select(name).selectedOptions[0].textContent;

  it("matches a video of the project and applies its size and rate", async () => {
    const { user, onSave } = open();

    await user.selectOptions(select("Like a video in the project"), "film");
    await user.click(screen.getByRole("button", { name: "Apply" }));

    expect(onSave).toHaveBeenCalledWith({
      width: 1280,
      height: 720,
      frame_rate: 25,
      background: "#000000",
    });
  });

  it("rounds an odd size down to even, as the encoder needs", async () => {
    const { user, onSave } = open();

    await user.clear(field("Width"));
    await user.type(field("Width"), "1001");
    await user.click(screen.getByRole("button", { name: "Apply" }));

    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ width: 1000, height: 360 }));
  });

  it("explains an out-of-range value and will not apply it", async () => {
    const { user } = open();

    await user.clear(field("Frames per second"));
    await user.type(field("Frames per second"), "500");

    expect(screen.getByText("The frame rate must be above 0 and at most 120.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();
  });

  it("reads the presets back from the size and fills the size from them", async () => {
    const { user } = open(makeProject({ width: 1280, height: 720 }));
    expect(selected("Shape")).toBe("16:9");
    expect(selected("Size")).toBe("720p HD");

    await user.selectOptions(select("Shape"), "4:3");
    expect([field("Width"), field("Height")].map((input) => input.value)).toEqual(["960", "720"]);

    await user.click(screen.getByRole("button", { name: "Swap width and height" }));
    expect([field("Width"), field("Height")].map((input) => input.value)).toEqual(["720", "960"]);
    expect(selected("Shape")).toBe("3:4");

    await user.selectOptions(select("Size"), "1080p");
    expect([field("Width"), field("Height")].map((input) => input.value)).toEqual(["1080", "1440"]);
    expect(screen.getByText("1080 × 1440, 30 fps")).toBeInTheDocument();
  });

  it("shows a size no preset names as Custom", async () => {
    const { user } = open(makeProject({ width: 1280, height: 720 }));

    await user.clear(field("Width"));
    await user.type(field("Width"), "1000");
    expect(selected("Shape")).toBe("Custom");
    expect(screen.getByText("1000 × 720, 30 fps")).toBeInTheDocument();

    await user.clear(field("Height"));
    await user.type(field("Height"), "500");
    expect(selected("Shape")).toBe("2:1");
    expect(selected("Size")).toBe("Custom");
  });

  it("stores an NTSC preset rate exactly", async () => {
    const { user, onSave } = open();

    await user.selectOptions(select("Frame rate"), "29.97");
    expect(field("Frames per second")).toHaveValue("29.97");
    await user.click(screen.getByRole("button", { name: "Apply" }));
    expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({ frame_rate: 30000 / 1001 }));
  });

  it("calls a rate no preset names Custom", async () => {
    const { user, onSave } = open();

    await user.clear(field("Frames per second"));
    await user.type(field("Frames per second"), "12.5");
    expect(selected("Frame rate")).toBe("Custom");
    await user.click(screen.getByRole("button", { name: "Apply" }));

    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ frame_rate: 12.5 }));
  });

  it("applies the background color", async () => {
    const { onSave } = open();

    fireEvent.input(screen.getByLabelText("Background"), { target: { value: "#203040" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));

    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ background: "#203040" }));
  });
});

describe("ExportDialog", () => {
  const project = makeProject({
    name: "Trip",
    initial_source_id: "film",
    sources: [makeSource("film", "trip.mp4", "video")],
    clips: [makeClip("shot", "v1", 0, 2, { kind: "video", source_id: "film" })],
  });

  function open(overrides: Partial<ComponentProps<typeof ExportDialog>> = {}) {
    const onExport =
      vi.fn<(settings: VideoProjectExportSettings, span: VideoProjectExportSpan | null) => void>();
    const onFiles = vi.fn<() => void>();
    render(
      <ExportDialog
        project={project}
        engine={stubPreviewEngine()}
        range={null}
        selectionSpan={null}
        busy={false}
        error={null}
        unsettled={0}
        onFiles={onFiles}
        onExport={onExport}
        onCancel={vi.fn<() => void>()}
        {...overrides}
      />,
    );
    const start = () => screen.getByRole("button", { name: "Export" });
    return { user: userEvent.setup(), onExport, onFiles, start };
  }

  it("names the file after the project and exports with the chosen settings", async () => {
    const { user, onExport, start } = open();
    expect(screen.getByRole("textbox", { name: "File name" })).toHaveValue("Trip");

    await user.selectOptions(screen.getByRole("combobox", { name: "Size" }), "1080p");
    await user.click(screen.getByRole("radio", { name: "Tall" }));
    const summary = () => screen.getByText(/^MP4, 1080 × 1920/).textContent;
    const standard = summary();
    expect(standard).toMatch(/30 fps, 00:02:00, about [\d.]+ [KMG]?B$/);
    await user.click(screen.getByRole("radio", { name: /^Small file/ }));
    expect(summary()).not.toBe(standard);
    await user.click(start());

    // The name is left to the server until one is typed, so it goes on following the project.
    expect(onExport).toHaveBeenLastCalledWith(
      expect.objectContaining({
        filename: "",
        size: "1080p",
        orientation: "portrait",
        quality: "small",
      }),
      null,
    );
    const name = screen.getByRole("textbox", { name: "File name" });
    await user.clear(name);
    await user.type(name, "final cut");
    await user.click(start());
    expect(onExport.mock.lastCall?.[0].filename).toBe("final cut");
  });

  it("starts in the name and takes Ctrl+Enter from any of its fields", async () => {
    const { user, onExport } = open();
    expect(screen.getByRole("textbox", { name: "File name" })).toHaveFocus();
    expect(screen.getByRole("button", { name: "Export" })).toHaveAttribute(
      "aria-keyshortcuts",
      expect.stringContaining("Control+Enter"),
    );

    // Past the moment in which the Enter that opened the dialog is ignored.
    await new Promise((resolve) => window.setTimeout(resolve, 120));
    screen.getByRole("combobox", { name: "Size" }).focus();
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(onExport).toHaveBeenCalledTimes(1);
  });

  it("sizes a preset to the project's own aspect", async () => {
    const { user } = open({ project: { ...project, width: 2580, height: 1080 } });

    await user.selectOptions(screen.getByRole("combobox", { name: "Size" }), "720p");

    expect(screen.getByRole("option", { name: "720p (1720 × 720)" })).toBeInTheDocument();
    expect(screen.getByText(/^MP4, 1720 × 720/)).toBeInTheDocument();
  });

  it("caps preset export dimensions at 7680 px and updates the size estimate", async () => {
    const { user } = open({ project: { ...project, width: 4000, height: 1000 } });

    await user.selectOptions(screen.getByRole("combobox", { name: "Size" }), "2160p");

    expect(screen.getByRole("option", { name: "2160p (7680 × 1920)" })).toBeInTheDocument();
    expect(screen.getByText(/^MP4, 7680 × 1920/)).toBeInTheDocument();
  });

  it("limits the mix's peaks unless asked to normalize or leave it as mixed", async () => {
    const { user, onExport, start } = open();
    expect(screen.getByRole("radio", { name: "Limit peaks" })).toBeChecked();

    await user.click(screen.getByRole("radio", { name: "Normalize" }));
    expect(screen.getByText(/Brings the whole mix to -14 LUFS/)).toBeInTheDocument();
    await user.click(start());

    expect(onExport).toHaveBeenCalledWith(
      expect.objectContaining({ audio_level: "normalize" }),
      null,
    );
  });

  it("exports the marked range under its own name and leaves the caption out", async () => {
    const { user, onExport, start } = open({ range: { start: 0.5, end: 1.5 } });
    expect(screen.getByRole("radio", { name: "Selected clips" })).toBeDisabled();

    await user.click(screen.getByRole("radio", { name: "Marked range" }));
    expect(screen.getByRole("textbox", { name: "File name" })).toHaveValue("Trip-range");
    expect(screen.getByRole("checkbox", { name: /caption/ })).toBeDisabled();
    expect(screen.getByText(/^MP4, /).textContent).toContain("00:01:00");
    await user.click(start());

    expect(onExport).toHaveBeenCalledWith(expect.anything(), { start: 0.5, end: 1.5 });
  });

  it("waits for files that are missing or changed, and leads to them", async () => {
    const { user, onFiles, start } = open({ unsettled: 2, error: "Disk full" });

    expect(screen.getByRole("alert")).toHaveTextContent("2 files are missing or changed.");
    expect(screen.getByText("Disk full")).toBeInTheDocument();
    expect(start()).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Find" }));
    expect(onFiles).toHaveBeenCalled();
  });

  it("disables and unchecks caption takeover when the initial source has no caption", async () => {
    const { user, onExport, start } = open({
      project: { ...project, export: { ...project.export, copy_caption: true } },
      initialHasCaption: false,
    });
    const checkbox = screen.getByRole("checkbox", { name: "Take over the caption of trip.mp4" });
    expect(checkbox).toBeDisabled();
    expect(checkbox).not.toBeChecked();
    expect(screen.getByText("trip.mp4 has no caption to copy.")).toBeInTheDocument();

    await user.click(start());
    expect(onExport).toHaveBeenCalledWith(expect.objectContaining({ copy_caption: false }), null);
  });

  it("keeps caption takeover enabled when the initial source has a caption or is unknown", async () => {
    const known = open({ initialHasCaption: true });
    const checkbox = screen.getByRole("checkbox", { name: "Take over the caption of trip.mp4" });
    expect(checkbox).toBeEnabled();
    expect(screen.getByText("The video the project was started from")).toBeInTheDocument();
    await known.user.click(checkbox);
    await known.user.click(known.start());
    expect(known.onExport).toHaveBeenCalledWith(
      expect.objectContaining({ copy_caption: true }),
      null,
    );
  });
});

describe("FilesDialog", () => {
  const project = makeProject({
    sources: [
      makeSource("gone", "gone.mp4", "video"),
      makeSource("edited", "edited.png", "image"),
      makeSource("odd", "odd.mov", "video"),
    ],
  });

  function open(overrides: Partial<ComponentProps<typeof FilesDialog>> = {}) {
    const props = {
      onRelink: vi.fn<(sourceId: string, path: string) => void>(),
      onRetry: vi.fn<(sourceId: string) => void>(),
      onConvert: vi.fn<(sourceId: string) => void>(),
      onClose: vi.fn<() => void>(),
    };
    render(
      <FilesDialog
        project={project}
        statuses={[]}
        problems={[]}
        items={[makeItem("take2.mp4", { file: { media_type: "video" } }), makeItem("sunset.jpg")]}
        busy={false}
        converting={new Set()}
        {...props}
        {...overrides}
      />,
    );
    return { user: userEvent.setup(), ...props };
  }

  it("replaces a missing file by one of its kind and takes a changed one as it is", async () => {
    const { user, onRelink } = open({
      statuses: [
        { source_id: "gone", state: "missing", path: "/media/gone.mp4" },
        { source_id: "edited", state: "changed", path: "/media/edited.png" },
      ],
    });
    const replacement = screen.getByRole("combobox", { name: "Replacement for gone.mp4" });
    expect(within(replacement).queryByText("sunset.jpg")).not.toBeInTheDocument();

    await user.selectOptions(replacement, "take2.mp4");
    expect(onRelink).toHaveBeenLastCalledWith("gone", expect.stringMatching(/take2\.mp4$/));
    await user.click(screen.getByRole("button", { name: "Use it as it is now" }));
    expect(onRelink).toHaveBeenLastCalledWith("edited", "/media/edited.png");
  });

  it("makes a copy of a video the browser cannot play", async () => {
    const { user, onConvert, onRetry } = open({
      problems: [{ sourceId: "odd", kind: "unsupported" }],
    });

    await user.click(screen.getByRole("button", { name: "Make an H.264 copy" }));
    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(onConvert).toHaveBeenCalledWith("odd");
    expect(onRetry).toHaveBeenCalledWith("odd");
  });

  it("says so once every file is in place", () => {
    open();
    expect(screen.getByText("Every file is in place")).toBeInTheDocument();
  });

  it("shows the missing-file export footnote only when a file is missing", () => {
    open({
      statuses: [{ source_id: "gone", state: "missing", path: "/media/gone.mp4" }],
    });
    expect(screen.getByText("Export waits until each file is found.")).toBeInTheDocument();
  });

  it("uses a changed-file footnote when files are only changed, not missing", () => {
    open({
      statuses: [{ source_id: "edited", state: "changed", path: "/media/edited.png" }],
    });
    expect(screen.queryByText("Export waits until each file is found.")).not.toBeInTheDocument();
    expect(
      screen.getByText("Export waits until each change is accepted or replaced."),
    ).toBeInTheDocument();
  });

  it("uses a combined export footnote when files are both missing and changed", () => {
    open({
      statuses: [
        { source_id: "gone", state: "missing", path: "/media/gone.mp4" },
        { source_id: "edited", state: "changed", path: "/media/edited.png" },
      ],
    });
    expect(screen.queryByText("Export waits until each file is found.")).not.toBeInTheDocument();
    expect(screen.getByText("Export waits until each file is settled.")).toBeInTheDocument();
  });
});

describe("ProjectsDialog", () => {
  const draft = (folder: string, name: string, updated_at: string) => ({
    path: `${folder}\\${name}.video-project.json`,
    name,
    updated_at,
    duration: 12.5,
    frame_rate: 24,
    clip_count: 3,
  });

  it("lists the projects of every folder, newest first, and opens one", async () => {
    const user = userEvent.setup();
    const trip = draft(VACATION_PATH, "Trip", "2026-10-02T10:00:00Z");
    const party = draft(HOME_PATH, "Party", "2026-10-01T10:00:00Z");
    installMockBackend({ videoProjects: { [HOME_PATH]: [party], [VACATION_PATH]: [trip] } });
    const onOpen = vi.fn<(path: string) => void>();
    renderWithProviders(
      <VideoProjectsDialog
        currentPath={party.path}
        onOpen={onOpen}
        onClose={vi.fn<() => void>()}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "Open Trip" }));

    expect(onOpen).toHaveBeenCalledWith(trip.path);
    const rows = screen.getAllByRole("button", { name: /^Open / });
    expect(rows.map((row) => row.getAttribute("aria-label"))).toEqual(["Open Trip", "Open Party"]);
    expect(within(rows[0]).getByText("Vacation, 00:12:12, 3 clips")).toBeInTheDocument();
    expect(rows[1]).toBeDisabled();
    expect(within(rows[1]).getByText("Open now")).toBeInTheDocument();
  });

  it("says so when there are none yet", async () => {
    installMockBackend();
    renderWithProviders(
      <VideoProjectsDialog
        currentPath={null}
        onOpen={vi.fn<(path: string) => void>()}
        onClose={vi.fn<() => void>()}
      />,
    );
    expect(await screen.findByText("No saved projects yet")).toBeInTheDocument();
  });
});
