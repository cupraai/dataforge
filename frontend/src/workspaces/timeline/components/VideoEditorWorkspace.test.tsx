import { act, createEvent, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import videoEditorCss from "@/styles/components/_video-editor.scss?inline";
import { RESTING_ADJUST } from "@/entities/edit/colorAdjust";
import * as api from "@/entities/project/api/videoProjects";
import type {
  cancelVideoProjectExport,
  deleteVideoProject,
  listVideoProjectExports,
  listAllVideoProjects,
  openVideoProject,
  probeVideoProjectSource,
  saveVideoProject,
  startVideoProject,
  startVideoProjectExport,
  suggestVideoProjectAdjust,
} from "@/entities/project/api/videoProjects";
import { SOURCE_DRAG_TYPE } from "@/workspaces/timeline/lib/sourceDrag";
import { ApiError } from "@/shared/api/http";
import type { VideoProjectDocument } from "@/shared/types";
import { installFakeEventSource } from "@/test/fakeEventSource";
import { makeItem } from "@/test/galleryItemDialog";
import { installMockBackend } from "@/test/mockBackend";
import { renderWithProviders } from "@/test/renderWithProviders";
import { chooseClip, clipsNamed, pressKey, seekTo, statusBar } from "@/test/videoEditor";
import { makeClip, makeProject, makeSource } from "@/test/videoProject";
import { VideoEditorWorkspace } from "./VideoEditorWorkspace";

vi.mock("@/entities/project/api/videoProjects", async (importOriginal) => {
  const actual = await importOriginal<typeof api>();
  return {
    ...actual,
    startVideoProject: vi.fn<typeof startVideoProject>(),
    saveVideoProject: vi.fn<typeof saveVideoProject>(),
    listVideoProjectExports: vi.fn<typeof listVideoProjectExports>(),
    listAllVideoProjects: vi.fn<typeof listAllVideoProjects>(),
    openVideoProject: vi.fn<typeof openVideoProject>(),
    deleteVideoProject: vi.fn<typeof deleteVideoProject>(),
    probeVideoProjectSource: vi.fn<typeof probeVideoProjectSource>(),
    suggestVideoProjectAdjust: vi.fn<typeof suggestVideoProjectAdjust>(),
    startVideoProjectExport: vi.fn<typeof startVideoProjectExport>(),
    cancelVideoProjectExport: vi.fn<typeof cancelVideoProjectExport>(),
  };
});

const startMock = vi.mocked(api.startVideoProject);
const saveMock = vi.mocked(api.saveVideoProject);

/** Four seconds of video on V1 with its own sound on A1. */
function startingDocument(): VideoProjectDocument {
  const shot = { source_id: "src", link_id: "link" };
  return {
    path: null,
    folder: "C:\\media",
    sources: [{ source_id: "src", state: "ok", path: "C:\\media\\clip.mp4" }],
    project: makeProject({
      name: "clip edit",
      initial_source_id: "src",
      sources: [makeSource("src", "clip.mp4", "video")],
      clips: [
        makeClip("video", "v1", 0, 4, { ...shot, kind: "video" }),
        makeClip("sound", "a1", 0, 4, { ...shot, kind: "audio" }),
      ],
    }),
  };
}

function renderEditor(overrides: Partial<ComponentProps<typeof VideoEditorWorkspace>> = {}) {
  const onExit = vi.fn<() => void>();
  const onOpenInGallery = vi.fn<(path: string) => void>();
  renderWithProviders(
    <VideoEditorWorkspace
      request={{ kind: "video", path: "C:\\media\\clip.mp4" }}
      items={[]}
      onExit={onExit}
      onOpenInGallery={onOpenInGallery}
      {...overrides}
    />,
  );
  return { onExit, onOpenInGallery };
}

const undoButton = () =>
  within(screen.getByRole("toolbar", { name: "Timeline tools" })).getByRole("button", {
    name: "Undo",
  });
const opened = () => screen.findByRole("button", { name: "Back to gallery" });
const clips = () => clipsNamed("clip.mp4, 00:00:00 to 00:04:00");

describe("VideoEditorWorkspace", () => {
  beforeEach(() => {
    installMockBackend();
    startMock.mockReset().mockResolvedValue(startingDocument());
    saveMock.mockReset().mockResolvedValue({
      path: "C:\\media\\clip-edit.video-project.json",
      revision: 1,
      updated_at: "",
    });
    vi.mocked(api.listVideoProjectExports).mockResolvedValue({ exports: [] });
    vi.mocked(api.listAllVideoProjects).mockResolvedValue({ projects: [] });
  });

  it("opens on the video at 00:00 with its sound linked on its own track", async () => {
    renderEditor();

    await opened();
    for (const name of ["V2", "V1", "A1", "A2"]) {
      expect(screen.getByRole("button", { name: `${name} options` })).toBeInTheDocument();
    }
    expect(clips()).toHaveLength(2);
    expect(screen.getByText(/Not saved yet/).closest("[role=status]")).not.toBeNull();
  });

  it("deletes a clip with its linked sound, not while typing, and undoes it", async () => {
    const user = userEvent.setup();
    renderEditor();
    await opened();

    chooseClip(clips()[0]);
    const name = screen.getByRole("textbox", { name: "Project name" });
    fireEvent.keyDown(name, { key: "Delete" });
    expect(clips()).toHaveLength(2);

    pressKey("Delete");
    await waitFor(() => expect(clips()).toHaveLength(0));

    await user.click(undoButton());
    expect(clips()).toHaveLength(2);
  });

  it("gives the keys back to the timeline when a clip is clicked while a field has focus", async () => {
    // jsdom has no pointer capture.
    Element.prototype.setPointerCapture = vi.fn<(pointerId: number) => void>();
    const user = userEvent.setup();
    renderEditor();
    await seekTo(30, "00:01:00");
    const time = screen.getByRole("textbox", { name: "Playhead time" });
    await user.clear(time);
    await user.type(time, "2s");

    await user.click(clips()[0]);

    expect(time).not.toHaveFocus();
    expect(time).toHaveValue("00:02:00");
    await user.keyboard("{Control>}b{/Control}");
    expect(
      screen.getAllByRole("button", { name: /^clip\.mp4, 00:00:00 to 00:02:00/ }),
    ).toHaveLength(2);
  });

  it("saves pending edits before going back to the gallery", async () => {
    const user = userEvent.setup();
    const { onExit } = renderEditor();
    await opened();

    const name = screen.getByRole("textbox", { name: "Project name" });
    await user.clear(name);
    await user.type(name, "Trip{Enter}");
    await user.click(screen.getByRole("button", { name: "Back to gallery" }));

    await waitFor(() => expect(onExit).toHaveBeenCalled());
    expect(saveMock).toHaveBeenCalledWith(
      "C:\\media",
      null,
      null,
      expect.objectContaining({ name: "Trip" }),
    );
  });

  it("lets the user stay, retry, or leave without saving when the last save fails", async () => {
    const user = userEvent.setup();
    saveMock.mockRejectedValue(new ApiError(500, "Disk full"));
    const { onExit } = renderEditor();
    await opened();

    const name = screen.getByRole("textbox", { name: "Project name" });
    await user.clear(name);
    await user.type(name, "Trip{Enter}");
    await user.click(screen.getByRole("button", { name: "Back to gallery" }));

    const dialog = await screen.findByRole("alertdialog", {
      name: "Your latest changes are not saved",
    });
    expect(dialog).toHaveTextContent("Disk full");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onExit).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Back to gallery" }));
    await user.click(await screen.findByRole("button", { name: "Retry save" }));
    expect(onExit).not.toHaveBeenCalled();

    await user.click(await screen.findByRole("button", { name: "Exit" }));
    expect(onExit).toHaveBeenCalled();
  });

  it("lets the playhead slider reach an end that falls between frames", async () => {
    const document = startingDocument();
    // 4.01 s is 120.3 frames at 30 fps.
    document.project.clips = document.project.clips.map((item) => ({ ...item, duration: 4.01 }));
    startMock.mockResolvedValue(document);
    renderEditor();
    const slider = await screen.findByRole<HTMLInputElement>("slider", { name: "Playhead" });

    // Browsers (unlike jsdom) snap a range to whole steps, so a max between steps is out of reach.
    const steps = (Number(slider.max) - Number(slider.min)) / Number(slider.step);
    expect(steps).toBeCloseTo(Math.round(steps), 6);
    fireEvent.change(slider, { target: { value: slider.max } });

    await waitFor(() => expect(slider.value).toBe(slider.max));
  });

  it("deletes the open project after confirmation and closes the editor", async () => {
    const user = userEvent.setup();
    const saved = { ...startingDocument(), path: "C:\\media\\clip-edit.video-project.json" };
    vi.mocked(api.openVideoProject).mockResolvedValue(saved);
    const remove = vi.mocked(api.deleteVideoProject).mockResolvedValue();
    const { onExit } = renderEditor({ request: { kind: "project", path: saved.path } });

    await user.click(await screen.findByRole("button", { name: "Project" }));
    await user.click(screen.getByRole("menuitem", { name: /^Delete project/ }));
    expect(remove).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Delete project" }));

    await waitFor(() => expect(onExit).toHaveBeenCalled());
    expect(remove).toHaveBeenCalledWith(saved.path);
  });

  it("snaps media dropped just right of 00:00 onto 00:00", async () => {
    vi.mocked(api.probeVideoProjectSource).mockResolvedValue({
      path: "/media/other.mp4",
      name: "other.mp4",
      kind: "video",
      size: 99,
      modified_us: 7,
      duration: 2,
      width: 640,
      height: 360,
      frame_rate: 30,
      has_audio: false,
    });
    renderEditor();
    await opened();
    const lanes = document.querySelector(".video-timeline__lanes") as HTMLElement;

    // jsdom has no DragEvent, so the pointer position is set on the event by hand.
    const drop = createEvent.drop(lanes, {
      dataTransfer: {
        getData: (type: string) =>
          type === SOURCE_DRAG_TYPE ? JSON.stringify(["/media/other.mp4"]) : "",
      },
    });
    Object.defineProperties(drop, { clientX: { value: 4 }, clientY: { value: 10 } });
    fireEvent(lanes, drop);

    const dropped = await screen.findByRole("button", { name: /^other\.mp4, / });
    expect(dropped.closest<HTMLElement>("[data-clip]")?.style.left).toBe("10px");
  });

  it("explains why an edit cannot be made", async () => {
    const user = userEvent.setup();
    renderEditor();
    await opened();

    await user.click(screen.getByRole("button", { name: "Title" }));
    await user.click(screen.getByRole("button", { name: "Title" }));

    // A refused edit warns politely; only failed requests interrupt as an alert.
    const refusal = within(statusBar()).getByText(
      "No video track is free at 00:00:00 for a title.",
    );
    expect(refusal.closest("[role=status]")).toHaveClass("editor-message--warning");
    expect(screen.getAllByRole("button", { name: /^Title, / })).toHaveLength(1);
  });
  it("marks a range with I and O, clears on Escape, and takes it out", async () => {
    const user = userEvent.setup();
    renderEditor();

    await seekTo(30, "00:01:00");
    pressKey("i");
    await seekTo(90, "00:03:00");
    pressKey("o");

    expect(await within(statusBar()).findByText("Range, 2.00 s")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Close gap" })).toBeEnabled();

    pressKey("Escape");
    await waitFor(() => expect(screen.queryByText(/^Range, /)).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Close gap" })).toBeDisabled();

    await seekTo(30, "00:01:00");
    pressKey("i");
    await seekTo(60, "00:02:00");
    pressKey("o");
    await user.click(screen.getByRole("button", { name: "Close gap" }));

    expect(
      screen.getAllByRole("button", { name: /^clip\.mp4, 00:00:00 to 00:01:00/ }),
    ).toHaveLength(2);
    expect(
      screen.getAllByRole("button", { name: /^clip\.mp4, 00:01:00 to 00:03:00/ }),
    ).toHaveLength(2);
  });

  it("switches tools with their letter keys", async () => {
    renderEditor();
    const blade = await screen.findByRole("radio", { name: "Blade" });

    pressKey("b");
    expect(blade).toBeChecked();

    pressKey("v");
    expect(screen.getByRole("radio", { name: "Select" })).toBeChecked();
  });

  it("turns edges to Ripple and Roll with T and N, and back with the same key", async () => {
    renderEditor();
    const edge = (name: string) => screen.getByRole("radio", { name });
    await opened();
    expect(edge("Trim")).toBeChecked();

    pressKey("b");
    pressKey("t");
    expect(edge("Ripple")).toBeChecked();
    // Edges are dragged with the pointer tool, so it comes back too.
    expect(edge("Select")).toBeChecked();
    pressKey("n");
    expect(edge("Roll")).toBeChecked();
    pressKey("n");
    expect(edge("Trim")).toBeChecked();
  });

  it("adds markers with M, steps between them and lists them in the inspector", async () => {
    const user = userEvent.setup();
    renderEditor();
    await seekTo(30, "00:01:00");
    pressKey("m");
    const playhead = await seekTo(60, "00:02:00");
    pressKey("m");

    await user.click(screen.getByRole("tab", { name: /^Markers/ }));
    expect(screen.getByRole("textbox", { name: "Name of Marker 2" })).toBeInTheDocument();
    pressKey("ArrowUp", { shiftKey: true });
    await waitFor(() => expect(playhead).toHaveAttribute("aria-valuetext", "00:01:00"));
    pressKey("ArrowDown", { shiftKey: true });
    await waitFor(() => expect(playhead).toHaveAttribute("aria-valuetext", "00:02:00"));
  });

  it("ripple trims the clip under the playhead with Shift+W and selects all with Ctrl+A", async () => {
    renderEditor();
    await seekTo(60, "00:02:00");

    pressKey("W", { shiftKey: true });
    expect(
      await screen.findAllByRole("button", { name: /^clip\.mp4, 00:00:00 to 00:02:00/ }),
    ).toHaveLength(2);

    pressKey("a", { ctrlKey: true });
    await waitFor(() =>
      expect(
        screen
          .getAllByRole("button", { name: /^clip\.mp4, / })
          .every((item) => item.getAttribute("aria-pressed") === "true"),
      ).toBe(true),
    );
  });

  it("jumps the playhead to the next and previous clip edge", async () => {
    renderEditor();
    const playhead = await seekTo(30, "00:01:00");

    pressKey("ArrowDown");
    await waitFor(() => expect(playhead).toHaveAttribute("aria-valuetext", "00:04:00"));

    pressKey("ArrowUp");
    await waitFor(() => expect(playhead).toHaveAttribute("aria-valuetext", "00:00:00"));
  });

  it("puts a slider back to its resting value on a double-click of its label", async () => {
    const document = startingDocument();
    document.project.clips = document.project.clips.map((item) => ({ ...item, fade_in: 1 }));
    startMock.mockResolvedValue(document);
    renderEditor();
    await opened();

    chooseClip(clips()[0]);
    const fadeIn = screen.getByRole<HTMLInputElement>("slider", { name: "Fade in" });
    expect(fadeIn.value).toBe("1");

    fireEvent.doubleClick(screen.getByText("In", { selector: "label" }));

    await waitFor(() => expect(fadeIn.value).toBe("0"));
    await userEvent.setup().click(undoButton());
    expect(screen.getByRole<HTMLInputElement>("slider", { name: "Fade in" }).value).toBe("1");
  });

  it("undoes and redoes with the keyboard while a slider still has focus", async () => {
    renderEditor();
    await opened();
    chooseClip(clips()[0]);
    const fadeIn = () => screen.getByRole<HTMLInputElement>("slider", { name: "Fade in" });
    fadeIn().focus();
    fireEvent.change(fadeIn(), { target: { value: "1" } });
    fireEvent.keyUp(fadeIn(), { key: "ArrowRight" });
    expect(fadeIn().value).toBe("1");

    fireEvent.keyDown(fadeIn(), { key: "z", ctrlKey: true });
    await waitFor(() => expect(fadeIn().value).toBe("0"));
    fireEvent.keyUp(fadeIn(), { key: "z" });

    fireEvent.keyDown(fadeIn(), { key: "Z", ctrlKey: true, shiftKey: true });
    await waitFor(() => expect(fadeIn().value).toBe("1"));
  });

  it("leaves Ctrl+Z to a text field being typed in", async () => {
    renderEditor();
    await opened();
    chooseClip(clips()[0]);
    pressKey("Delete");
    await waitFor(() => expect(clips()).toHaveLength(0));

    fireEvent.keyDown(screen.getByRole("textbox", { name: "Project name" }), {
      key: "z",
      ctrlKey: true,
    });
    expect(clips()).toHaveLength(0);
    pressKey("z", { ctrlKey: true });
    await waitFor(() => expect(clips()).toHaveLength(2));
  });
  it("lets Auto read the clip's take and adds its suggestion, then takes it back off", async () => {
    const user = userEvent.setup();
    const suggest = vi.mocked(api.suggestVideoProjectAdjust).mockResolvedValue({
      suggestion: { ...RESTING_ADJUST, exposure: 0.4 },
    });
    renderEditor();
    await opened();

    chooseClip(clips()[0]);
    await user.click(screen.getByRole("tab", { name: "Color" }));
    await user.click(screen.getByRole("button", { name: "Auto" }));

    expect(suggest).toHaveBeenCalledWith({
      path: "C:\\media\\clip.mp4",
      start: 0,
      end: 4,
      crop: null,
    });
    const exposure = await screen.findByRole<HTMLInputElement>("slider", { name: "Exposure" });
    await waitFor(() => expect(exposure.value).toBe("0.4"));
    expect(screen.getByRole("slider", { name: "Auto amount" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Auto" }));

    expect(screen.getByRole<HTMLInputElement>("slider", { name: "Exposure" }).value).toBe("0");
    expect(screen.queryByRole("slider", { name: "Auto amount" })).not.toBeInTheDocument();
  });

  it("sets a title in an installed font picked from a searchable list", async () => {
    const user = userEvent.setup();
    renderEditor();
    await opened();

    await user.click(screen.getByRole("button", { name: "Title" }));
    await user.click(screen.getByRole("button", { name: "Font: Default" }));
    await user.type(await screen.findByRole("searchbox", { name: "Search fonts" }), "sans");
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
      "Sample Sans3",
    ]);
    await user.keyboard("{Enter}");

    expect(await screen.findByRole("button", { name: "Font: Sample Sans" })).toBeInTheDocument();
    await user.selectOptions(screen.getByRole("combobox", { name: "Font style" }), "Bold");
    expect(screen.getByRole<HTMLSelectElement>("combobox", { name: "Font style" }).value).toBe(
      "Bold",
    );
  });
  it("exports from the dialog and follows the export in the status bar", async () => {
    const user = userEvent.setup();
    const running = {
      id: "job",
      folder: "C:\\media",
      status: "running" as const,
      progress: 0.4,
      output_path: "C:\\media\\clip edit.mp4",
      output_name: "clip edit.mp4",
      project_name: "clip edit",
      started_at: "",
    };
    vi.mocked(api.startVideoProjectExport).mockResolvedValue(running);
    const cancel = vi
      .mocked(api.cancelVideoProjectExport)
      .mockResolvedValue({ ...running, status: "cancelled" });
    renderEditor();

    await user.click(await screen.findByRole("button", { name: "Export" }));
    const dialog = await screen.findByRole("dialog", { name: "Export" });
    await user.click(within(dialog).getByRole("button", { name: "Export" }));

    const status = within(statusBar());
    expect(await status.findByText("Exporting clip edit.mp4")).toBeInTheDocument();
    expect(status.getByText("40%")).toBeInTheDocument();
    expect(api.startVideoProjectExport).toHaveBeenCalledWith(
      "C:\\media",
      null,
      expect.objectContaining({ name: "clip edit" }),
      null,
    );
    await user.click(status.getByRole("button", { name: "Stop" }));
    expect(cancel).toHaveBeenCalledWith("job");
  });

  it("changes the canvas from its size in the status bar", async () => {
    const user = userEvent.setup();
    renderEditor();

    await user.click(
      await screen.findByRole("button", { name: "Project settings: 640 × 360, 30 fps" }),
    );
    const width = screen.getByRole("textbox", { name: "Width" });
    await user.clear(width);
    await user.type(width, "1280");
    await user.click(screen.getByRole("button", { name: "Apply" }));

    expect(
      await screen.findByRole("button", { name: "Project settings: 1280 × 360, 30 fps" }),
    ).toBeInTheDocument();
  });

  it("splits at the playhead and duplicates from the toolbar", async () => {
    const user = userEvent.setup();
    renderEditor();
    await seekTo(60, "00:02:00");

    await user.click(screen.getByRole("button", { name: "Split" }));
    const halves = () =>
      screen.getAllByRole("button", { name: /^clip\.mp4, 00:00:00 to 00:02:00/ });
    expect(halves()).toHaveLength(2);

    // The copy lands right after the selection, so the later half is the one with room.
    chooseClip(clipsNamed("clip.mp4, 00:02:00 to 00:04:00")[0]);
    await user.click(screen.getByRole("button", { name: "Duplicate" }));
    expect(
      screen.getAllByRole("button", { name: /^clip\.mp4, 00:04:00 to 00:06:00/ }),
    ).toHaveLength(2);
  });

  it("lets go of chosen clips that an undo takes away", async () => {
    const user = userEvent.setup();
    renderEditor();
    await opened();
    chooseClip(clips()[0]);
    const everyClip = () => screen.getAllByRole("button", { name: /^clip\.mp4, / });
    await user.click(screen.getByRole("button", { name: "Duplicate" }));
    expect(everyClip()).toHaveLength(4);
    expect(screen.getByRole("button", { name: "Delete" })).toBeEnabled();

    pressKey("z", { ctrlKey: true });

    await waitFor(() => expect(everyClip()).toHaveLength(2));
    expect(screen.getByRole("button", { name: "Delete" })).toBeDisabled();
  });

  it("adds a file from the media browser at the playhead and marks it as used", async () => {
    const user = userEvent.setup();
    vi.mocked(api.probeVideoProjectSource).mockResolvedValue({
      path: "C:\\media\\sky.png",
      name: "sky.png",
      kind: "image",
      size: 5,
      modified_us: 2,
      duration: null,
      width: 640,
      height: 360,
      frame_rate: null,
      has_audio: false,
    });
    renderEditor({ items: [makeItem("sky.png", { file: { path: "C:\\media\\sky.png" } })] });
    await opened();

    await user.click(screen.getByRole("button", { name: "sky.png" }));
    expect(screen.getByRole("tab", { name: "Source sky.png" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await user.click(screen.getByRole("button", { name: "Add to timeline" }));

    expect(await screen.findByRole("button", { name: /^sky\.png, 00:00:00 to / })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: "sky.png, on the timeline" })).toBeInTheDocument();
    // The monitor is back on the timeline, after the new still, where the next file goes.
    expect(screen.getByRole("tab", { name: "Timeline" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("slider", { name: "Playhead" })).toHaveAttribute(
      "aria-valuetext",
      "00:05:00",
    );
  });

  it("hides and shows the side panels from the top bar", async () => {
    const user = userEvent.setup();
    renderEditor();

    await user.click(await screen.findByRole("button", { name: "Hide Media" }));
    await user.click(screen.getByRole("button", { name: "Hide the inspector" }));
    expect(screen.queryByRole("complementary", { name: "Media" })).toBeNull();
    expect(screen.queryByRole("complementary", { name: "Inspector" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Show Media" }));
    expect(screen.getByRole("complementary", { name: "Media" })).toBeInTheDocument();
  });

  it("opens another draft from the project menu", async () => {
    const user = userEvent.setup();
    const other = { ...startingDocument(), path: "C:\\media\\other.video-project.json" };
    other.project = { ...other.project, name: "Other cut" };
    vi.mocked(api.listAllVideoProjects).mockResolvedValue({
      projects: [
        {
          path: other.path,
          name: "Other cut",
          updated_at: "",
          duration: 4,
          frame_rate: 30,
          clip_count: 2,
        },
      ],
    });
    vi.mocked(api.openVideoProject).mockResolvedValue(other);
    renderEditor();

    await user.click(await screen.findByRole("button", { name: "Project" }));
    await user.click(screen.getByRole("menuitem", { name: "Open a project..." }));
    await user.click(await screen.findByRole("button", { name: "Open Other cut" }));

    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "Project name" })).toHaveValue("Other cut"),
    );
  });

  it("moves the app to a draft's other folder, then opens it in place", async () => {
    const user = userEvent.setup();
    const elsewhere = "C:\\trips\\beach-edit.video-project.json";
    vi.mocked(api.listAllVideoProjects).mockResolvedValue({
      projects: [
        {
          path: elsewhere,
          name: "Beach",
          updated_at: "",
          duration: 4,
          frame_rate: 30,
          clip_count: 2,
        },
      ],
    });
    const saved = saveMock.getMockImplementation();
    saveMock.mockRejectedValue(new ApiError(500, "The disk is full"));
    const beach = { ...startingDocument(), path: elsewhere, folder: "C:\\trips" };
    beach.project = { ...beach.project, name: "Beach" };
    vi.mocked(api.openVideoProject).mockResolvedValue(beach);
    const onOpenProject = vi.fn<(path: string) => Promise<void>>(async () => {});
    renderEditor({ onOpenProject });
    const name = await screen.findByRole("textbox", { name: "Project name" });
    await user.clear(name);
    await user.type(name, "Changed{Enter}");
    const openBeach = async () => {
      await user.click(screen.getByRole("button", { name: "Project" }));
      await user.click(screen.getByRole("menuitem", { name: "Open a project..." }));
      await user.click(await screen.findByRole("button", { name: "Open Beach" }));
    };

    await openBeach();
    expect(
      await screen.findByText("This project could not be saved, so no other one was opened."),
    ).toBeInTheDocument();
    expect(onOpenProject).not.toHaveBeenCalled();

    saveMock.mockImplementation(saved!);
    await openBeach();
    await waitFor(() => expect(name).toHaveValue("Beach"));
    expect(onOpenProject).toHaveBeenCalledWith(elsewhere);
    expect(api.openVideoProject).toHaveBeenCalledWith(elsewhere);
  });

  it("relinks a missing source to another file of the folder", async () => {
    const user = userEvent.setup();
    const document = startingDocument();
    document.sources = [{ source_id: "src", state: "missing", path: "C:\\media\\clip.mp4" }];
    startMock.mockResolvedValue(document);
    vi.mocked(api.probeVideoProjectSource).mockResolvedValue({
      path: "C:\\media\\take2.mp4",
      name: "take2.mp4",
      kind: "video",
      size: 11,
      modified_us: 3,
      duration: 4,
      width: 640,
      height: 360,
      frame_rate: 30,
      has_audio: true,
    });
    renderEditor({
      items: [
        makeItem("take2.mp4", { file: { path: "C:\\media\\take2.mp4", media_type: "video" } }),
      ],
    });

    await user.click(await screen.findByRole("button", { name: "1 file to settle" }));
    const choice = screen.getByRole("combobox", { name: "Replacement for clip.mp4" });
    await user.selectOptions(choice, "C:\\media\\take2.mp4");

    expect(await screen.findByText("Every file is in place")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("button", { name: /to settle$/ })).not.toBeInTheDocument();
    expect(clipsNamed("take2.mp4, 0")).toHaveLength(2);
  });

  it("zooms the timeline with the keyboard and fits it again", async () => {
    renderEditor();
    const zoom = await screen.findByRole<HTMLInputElement>("slider", {
      name: "Zoom of the timeline",
    });
    pressKey("Z", { shiftKey: true });
    const fitted = Number(zoom.value);

    pressKey("-");
    expect(Number(zoom.value)).toBeLessThan(fitted);
    pressKey("Z", { shiftKey: true });
    expect(Number(zoom.value)).toBeCloseTo(fitted);
  });
  it("reopens with the panels laid out as they were left", async () => {
    window.localStorage.setItem(
      "video-editor-layout",
      JSON.stringify({ browserOpen: false, inspectorOpen: true, timeline: 400, guides: true }),
    );
    renderEditor();

    await screen.findByRole("button", { name: "Show Media" });
    expect(screen.queryByRole("complementary", { name: "Media" })).toBeNull();
    expect(screen.getByRole("button", { name: "Safe areas" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    window.localStorage.removeItem("video-editor-layout");
  });

  it("resizes the timeline from its splitter and puts it back on a double-click", async () => {
    renderEditor();
    const splitter = await screen.findByRole("separator", { name: "Height of the timeline" });
    const frame = document.querySelector<HTMLElement>(".video-editor__frame")!;
    const height = () => frame.style.getPropertyValue("--timeline-height");
    const start = height();

    fireEvent.keyDown(splitter, { key: "ArrowUp", shiftKey: true });
    expect(height()).not.toBe(start);
    fireEvent.doubleClick(splitter);
    expect(height()).toBe(start);
  });

  it("hands the transport keys to the source monitor while it shows a file", async () => {
    const user = userEvent.setup();
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    renderEditor({
      items: [makeItem("take.mp4", { file: { path: "C:\\media\\take.mp4", media_type: "video" } })],
    });
    await opened();

    await user.click(screen.getByRole("button", { name: "take.mp4" }));
    expect(screen.getByRole("tab", { name: "Source take.mp4" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    pressKey(" ");
    expect(play).toHaveBeenCalled();

    pressKey("Escape");
    expect(screen.getByRole("tab", { name: "Timeline" })).toHaveAttribute("aria-selected", "true");
    pressKey("End");
    expect(screen.getByRole("slider", { name: "Playhead" })).toHaveAttribute(
      "aria-valuetext",
      "00:04:00",
    );
    play.mockRestore();
  });

  it("explains that there is nothing to delete yet", async () => {
    renderEditor();
    await opened();

    pressKey("Delete");
    const hint = await within(statusBar()).findByText(/^Select clips to delete/);
    expect(hint.closest("[role=status]")).toHaveClass("editor-message--info");
  });

  it("adds a cross-dissolve between two stills and removes it with Delete", async () => {
    const user = userEvent.setup();
    const document = startingDocument();
    document.project.clips = [
      makeClip("one", "v1", 0, 2, { source_id: "src" }),
      makeClip("two", "v1", 2, 2, { source_id: "src" }),
    ];
    startMock.mockResolvedValue(document);
    renderEditor();
    await opened();

    chooseClip(clipsNamed("clip.mp4, 00:00:00 to 00:02:00")[0]);
    await user.click(screen.getByRole("radio", { name: "Dissolve" }));
    const mark = await screen.findByRole("button", { name: /^Cross-dissolve, / });
    // The clip stays chosen, with the dissolve's length where the choice was made.
    expect(screen.getByRole("slider", { name: "Dissolve length" })).toBeInTheDocument();

    chooseClip(mark);
    pressKey("Delete");
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /^Cross-dissolve, / })).toBeNull(),
    );
  });

  it("opens a finished export in the gallery once the project is saved", async () => {
    const user = userEvent.setup();
    const saved = { ...startingDocument(), path: "C:\\media\\clip-edit.video-project.json" };
    vi.mocked(api.listVideoProjectExports).mockResolvedValue({
      exports: [
        {
          id: "done",
          folder: "C:\\media",
          status: "completed",
          progress: 1,
          output_path: "C:\\media\\clip edit.mp4",
          output_name: "clip edit.mp4",
          project_name: "clip edit",
          project_path: saved.path,
          started_at: "",
        },
      ],
    });
    vi.mocked(api.openVideoProject).mockResolvedValue(saved);
    const stream = installFakeEventSource();
    const { onOpenInGallery } = renderEditor({ request: { kind: "project", path: saved.path } });
    const name = await screen.findByRole("textbox", { name: "Project name" });
    await user.clear(name);
    await user.type(name, "Trip{Enter}");

    // The server says it is done as a notification every tab hears.
    act(() =>
      stream.push({
        type: "notification",
        notification: {
          id: "n",
          message: "Exported clip edit.mp4",
          variant: "success",
          source: "job",
          job_id: "done",
          count: 1,
          created_at: "",
          read_at: null,
        },
      }),
    );
    await user.click(await screen.findByRole("button", { name: "Open in gallery" }));

    await waitFor(() => expect(onOpenInGallery).toHaveBeenCalledWith("C:\\media\\clip edit.mp4"));
    expect(saveMock).toHaveBeenCalled();
  });

  describe("narrow overlay drawers (<= 1099px)", () => {
    function stubNarrowViewport(width = 900) {
      vi.stubGlobal("matchMedia", (query: string) => ({
        matches: width <= Number(/max-width:\s*(\d+)px/.exec(query)?.[1] ?? Infinity),
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }));
    }

    it("omits drawer close buttons and veil on wide desktop layout", async () => {
      renderEditor();
      await opened();

      expect(screen.getByRole("complementary", { name: "Media" })).toBeInTheDocument();
      expect(screen.getByRole("complementary", { name: "Inspector" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Close Media" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Close Inspector" })).toBeNull();
      expect(document.querySelector(".video-editor__veil")).toBeNull();
    });

    it("dims the backdrop and closes Media via its in-panel X button, veil, and Escape", async () => {
      stubNarrowViewport();
      const user = userEvent.setup();
      renderEditor();
      await opened();

      expect(screen.queryByRole("complementary", { name: "Media" })).toBeNull();
      expect(document.querySelector(".video-editor__veil")).toBeNull();

      // Open Media drawer -> dimmed veil + in-panel Close Media X button appear.
      await user.click(screen.getByRole("button", { name: "Show Media" }));
      const media = screen.getByRole("complementary", { name: "Media" });
      expect(document.querySelector(".video-editor__veil")).not.toBeNull();
      expect(videoEditorCss).toMatch(
        /\.video-editor__veil\s*\{[^}]*background:\s*var\(--dialog-backdrop\)/,
      );

      await user.click(within(media).getByRole("button", { name: "Close Media" }));
      expect(screen.queryByRole("complementary", { name: "Media" })).toBeNull();
      expect(document.querySelector(".video-editor__veil")).toBeNull();

      // Reopen and dismiss via dimmed backdrop click.
      await user.click(screen.getByRole("button", { name: "Show Media" }));
      await user.click(document.querySelector<HTMLButtonElement>(".video-editor__veil")!);
      expect(screen.queryByRole("complementary", { name: "Media" })).toBeNull();

      // Reopen and dismiss via Escape.
      await user.click(screen.getByRole("button", { name: "Show Media" }));
      expect(screen.getByRole("complementary", { name: "Media" })).toBeInTheDocument();
      pressKey("Escape");
      await waitFor(() =>
        expect(screen.queryByRole("complementary", { name: "Media" })).toBeNull(),
      );
    });

    it("dims the backdrop and closes Inspector via X button, veil, and Escape in Project and Clip views", async () => {
      stubNarrowViewport();
      const user = userEvent.setup();
      renderEditor();
      await opened();

      // Project view (no clip selected): open Inspector and close with X button.
      await user.click(screen.getByRole("button", { name: "Show the inspector" }));
      const projectInspector = screen.getByRole("complementary", { name: "Inspector" });
      expect(document.querySelector(".video-editor__veil")).not.toBeNull();
      await user.click(within(projectInspector).getByRole("button", { name: "Close Inspector" }));
      expect(screen.queryByRole("complementary", { name: "Inspector" })).toBeNull();

      // Clip view (clip selected): open Inspector and close via veil, then via Escape.
      chooseClip(clips()[0]);
      await user.click(screen.getByRole("button", { name: "Show the inspector" }));
      const clipInspector = screen.getByRole("complementary", { name: "Inspector" });
      expect(within(clipInspector).getByRole("button", { name: "Close Inspector" })).toBeVisible();
      await user.click(document.querySelector<HTMLButtonElement>(".video-editor__veil")!);
      expect(screen.queryByRole("complementary", { name: "Inspector" })).toBeNull();

      await user.click(screen.getByRole("button", { name: "Show the inspector" }));
      expect(screen.getByRole("complementary", { name: "Inspector" })).toBeInTheDocument();
      pressKey("Escape");
      await waitFor(() =>
        expect(screen.queryByRole("complementary", { name: "Inspector" })).toBeNull(),
      );
    });
  });

  it("shows a source hint in the status bar when Source is active with no file picked", async () => {
    const user = userEvent.setup();
    renderEditor();
    await opened();

    chooseClip(clips()[0]);
    expect(within(statusBar()).getByText(/Alt\+drag/)).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Source" }));
    expect(screen.getByText("No file picked")).toBeInTheDocument();
    expect(
      within(statusBar()).getByText(
        "Click a file in Media to preview it here. Esc returns to the timeline.",
      ),
    ).toBeInTheDocument();
    expect(within(statusBar()).queryByText(/Alt\+drag/)).toBeNull();
  });

  it("omits the Alt+drag slip hint when a title or still-image clip is selected", async () => {
    const user = userEvent.setup();
    const document = startingDocument();
    document.sources.push({ source_id: "still", state: "ok", path: "C:\\media\\still.png" });
    document.project.sources.push(makeSource("still", "still.png", "image"));
    document.project.clips.push(
      makeClip("photo", "v1", 4, 3, { kind: "image", source_id: "still" }),
    );
    startMock.mockResolvedValue(document);
    renderEditor();
    await opened();

    // Video and audio clips support slipping with Alt+drag.
    chooseClip(clips()[0]);
    expect(
      within(statusBar()).getByText(
        "Drag to move, Alt+drag to show another part of the file. Right-click for more.",
      ),
    ).toBeInTheDocument();
    chooseClip(clips()[1]);
    expect(
      within(statusBar()).getByText(
        "Drag to move, Alt+drag to show another part of the file. Right-click for more.",
      ),
    ).toBeInTheDocument();

    // Still-image clips do not support slipping.
    chooseClip(clipsNamed("still.png, 00:04:00 to 00:07:00")[0]);
    expect(
      within(statusBar()).getByText("Drag to move. Right-click for more."),
    ).toBeInTheDocument();
    expect(within(statusBar()).queryByText(/Alt\+drag/)).toBeNull();

    // Title clips do not support slipping.
    await user.click(screen.getByRole("button", { name: "Title" }));
    expect(
      within(statusBar()).getByText("Drag to move. Right-click for more."),
    ).toBeInTheDocument();
    expect(within(statusBar()).queryByText(/Alt\+drag/)).toBeNull();
  });

  it("disables caption takeover in Export when the initial source has no caption", async () => {
    const user = userEvent.setup();
    const uncaptioned = makeItem("clip.mp4", {
      file: { path: "C:\\media\\clip.mp4", media_type: "video" },
      caption: {
        description: null,
        has_description: false,
        has_caption_file: false,
        status: "none",
      },
    });
    renderEditor({ items: [uncaptioned] });
    await user.click(await screen.findByRole("button", { name: "Export" }));
    const dialog = await screen.findByRole("dialog", { name: "Export" });
    const checkbox = within(dialog).getByRole("checkbox", {
      name: "Take over the caption of clip.mp4",
    });
    expect(checkbox).toBeDisabled();
    expect(checkbox).not.toBeChecked();
    expect(within(dialog).getByText("clip.mp4 has no caption to copy.")).toBeInTheDocument();
  });

  it("disables caption takeover in Export when the initial source caption file is empty", async () => {
    const user = userEvent.setup();
    const emptyCaption = makeItem("clip.mp4", {
      file: { path: "C:\\media\\clip.mp4", media_type: "video" },
      caption: {
        description: "   ",
        has_description: false,
        has_caption_file: true,
        status: "empty",
      },
    });
    renderEditor({ items: [emptyCaption] });
    await user.click(await screen.findByRole("button", { name: "Export" }));
    const dialog = await screen.findByRole("dialog", { name: "Export" });
    const checkbox = within(dialog).getByRole("checkbox", {
      name: "Take over the caption of clip.mp4",
    });
    expect(checkbox).toBeDisabled();
    expect(checkbox).not.toBeChecked();
  });

  it("keeps caption takeover enabled in Export when the initial source has a caption", async () => {
    const user = userEvent.setup();
    const captioned = makeItem("clip.mp4", {
      file: { path: "C:\\media\\clip.mp4", media_type: "video" },
      caption: {
        description: "Coastal highway at sunrise",
        has_description: true,
        has_caption_file: true,
        status: "text",
      },
    });
    renderEditor({ items: [captioned] });
    await user.click(await screen.findByRole("button", { name: "Export" }));
    const dialog = await screen.findByRole("dialog", { name: "Export" });
    const checkbox = within(dialog).getByRole("checkbox", {
      name: "Take over the caption of clip.mp4",
    });
    expect(checkbox).toBeEnabled();
  });
});
