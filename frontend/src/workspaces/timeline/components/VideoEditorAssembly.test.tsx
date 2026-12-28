import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { VideoProjectDocument, VideoProjectSourceInfo } from "@/shared/types";
import { makeItem } from "@/test/galleryItemDialog";
import { installMockBackend } from "@/test/mockBackend";
import { renderWithProviders } from "@/test/renderWithProviders";
import { chooseClip, clipsNamed, pressKey, seekTo } from "@/test/videoEditor";
import { scrub } from "@/test/scrub";
import { makeClip, makeProject, makeSource } from "@/test/videoProject";
import * as api from "@/entities/project/api/videoProjects";

import { setEditorClipboard } from "@/workspaces/timeline/lib/clipboardStore";
import { VideoEditorWorkspace } from "./VideoEditorWorkspace";
import type {
  listVideoProjectExports,
  listAllVideoProjects,
  probeVideoProjectSource,
  saveVideoProject,
  startVideoProject,
} from "@/entities/project/api/videoProjects";
import { RESTING_ADJUST } from "@/entities/edit/colorAdjust";

vi.mock("@/entities/project/api/videoProjects", async (importOriginal) => {
  const actual = await importOriginal<typeof api>();
  return {
    ...actual,
    startVideoProject: vi.fn<typeof startVideoProject>(),
    saveVideoProject: vi.fn<typeof saveVideoProject>(),
    listAllVideoProjects: vi.fn<typeof listAllVideoProjects>(),
    listVideoProjectExports: vi.fn<typeof listVideoProjectExports>(),
    probeVideoProjectSource: vi.fn<typeof probeVideoProjectSource>(),
  };
});

/** A 4 s shot with linked sound on V1/A1 at 0 s, and a 2 s still on V1 at 6 s. */
function startingDocument(): VideoProjectDocument {
  return {
    path: null,
    folder: "C:\\media",
    sources: [
      { source_id: "src", state: "ok", path: "C:\\media\\clip.mp4" },
      { source_id: "still", state: "ok", path: "C:\\media\\still.png" },
    ],
    project: makeProject({
      name: "clip edit",
      initial_source_id: "src",
      sources: [makeSource("src", "clip.mp4", "video"), makeSource("still", "still.png", "image")],
      clips: [
        makeClip("shot", "v1", 0, 4, {
          kind: "video",
          source_id: "src",
          link_id: "l",
          adjust: { ...RESTING_ADJUST, exposure: 0.5 },
        }),
        makeClip("shot-sound", "a1", 0, 4, { kind: "audio", source_id: "src", link_id: "l" }),
        makeClip("still", "v1", 6, 2),
      ],
    }),
  };
}

const take: VideoProjectSourceInfo = {
  path: "C:\\media\\take2.mp4",
  name: "take2.mp4",
  kind: "video",
  size: 9,
  modified_us: 9,
  duration: 10,
  width: 640,
  height: 360,
  frame_rate: 30,
  has_audio: false,
};

const TAKE = makeItem("take2.mp4", {
  file: { path: take.path, media_type: "video", duration: 10 },
});

function renderEditor(items = [TAKE]) {
  renderWithProviders(
    <VideoEditorWorkspace
      request={{ kind: "video", path: "C:\\media\\clip.mp4" }}
      items={items}
      onExit={vi.fn<() => void>()}
      onOpenInGallery={vi.fn<(path: string) => void>()}
    />,
  );
}

/** Shows the one file of Media in the monitor. */
async function openTake(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "take2.mp4" }));
  expect(screen.getByRole("tab", { name: "Source take2.mp4" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
}
const monitor = () => within(screen.getByRole("region", { name: "Preview" }));

async function select(name: string) {
  await waitFor(() => expect(clipsNamed(`${name}, `)).not.toHaveLength(0));
  chooseClip(clipsNamed(`${name}, `)[0]);
}

describe("VideoEditorWorkspace assembly", () => {
  beforeEach(() => {
    installMockBackend();
    setEditorClipboard(null);
    vi.mocked(api.startVideoProject).mockResolvedValue(startingDocument());
    vi.mocked(api.saveVideoProject).mockResolvedValue({
      path: "C:\\media\\clip-edit.video-project.json",
      revision: 1,
      updated_at: "",
    });
    vi.mocked(api.listAllVideoProjects).mockResolvedValue({ projects: [] });
    vi.mocked(api.listVideoProjectExports).mockResolvedValue({ exports: [] });
    vi.mocked(api.probeVideoProjectSource).mockResolvedValue(take);
  });
  afterEach(() => vi.restoreAllMocks());

  it("replaces the selected shot from the source monitor and keeps its slot and look", async () => {
    const user = userEvent.setup();
    renderEditor();
    await select("clip.mp4");
    await openTake(user);

    await user.click(monitor().getByRole("button", { name: "Replace" }));
    await user.click(screen.getByRole("menuitem", { name: /^Keep the speed/ }));

    await waitFor(() => expect(clipsNamed("take2.mp4, 0")).toHaveLength(1));
    // The new take has no sound, so the old linked sound goes with the old take.
    expect(clipsNamed("clip.mp4, ")).toHaveLength(0);
    expect(screen.getByRole("textbox", { name: "Start" })).toHaveValue("00:00:00");
    expect(screen.getByRole("textbox", { name: "Length" })).toHaveValue("00:04:00");

    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(clipsNamed("clip.mp4, ")).toHaveLength(2);
  });

  it("shows a file on the Source tab once it is picked with Ctrl", async () => {
    const user = userEvent.setup();
    renderEditor();
    await user.click(await screen.findByRole("tab", { name: "Source" }));
    expect(monitor().getByText("No file picked")).toBeInTheDocument();

    await user.keyboard("{Control>}");
    await user.click(screen.getByRole("button", { name: "take2.mp4" }));
    await user.keyboard("{/Control}");

    expect(screen.getByRole("tab", { name: "Source take2.mp4" })).toBeInTheDocument();
    expect(monitor().getByRole("button", { name: "Play source" })).toBeInTheDocument();
  });

  it("inserts at the playhead and moves everything after it later", async () => {
    const user = userEvent.setup();
    renderEditor();
    await seekTo(60, "00:02:00");
    await openTake(user);
    await user.click(monitor().getByRole("button", { name: "Insert" }));

    await waitFor(() => expect(clipsNamed("take2.mp4, 0")).toHaveLength(1));
    // The shot is cut at 2 s; its second half and its sound sit after the 10 s take.
    expect(clipsNamed("clip.mp4, ")).toHaveLength(4);
    expect(
      screen.getByRole("button", { name: /^still\.png, 00:16:00 to 00:18:00/ }),
    ).toBeInTheDocument();
  });

  it("moves a clip to a typed start and nudges it by frames", async () => {
    const user = userEvent.setup();
    renderEditor();
    await select("still.png");

    const start = screen.getByRole("textbox", { name: "Start" });
    await user.clear(start);
    await user.type(start, "00:05:00{Enter}");
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /^still\.png, 00:05:00 to 00:07:00/ }),
      ).toBeVisible(),
    );

    pressKey(",");
    pressKey(",");
    expect(screen.getByRole("textbox", { name: "Start" })).toHaveValue("00:04:28");
  });

  it("drags a clip's times by frames, each drag one step to undo", async () => {
    const user = userEvent.setup();
    renderEditor();
    await select("still.png");
    const field = (name: string) => screen.getByRole("textbox", { name });

    scrub(field("Start"), 20, 40, 60);
    expect(field("Start")).toHaveValue("00:06:15");
    scrub(field("Length"), -40);
    expect(field("Length")).toHaveValue("00:01:20");

    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(field("Length")).toHaveValue("00:02:00");
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(field("Start")).toHaveValue("00:06:00");
    expect(screen.getByRole("button", { name: "Undo" })).toBeDisabled();
  });

  it("keeps the last time that fits when a drag goes further than it can", async () => {
    renderEditor();
    await select("still.png");
    const start = screen.getByRole("textbox", { name: "Start" });

    // The shot before it ends at 4 s.
    scrub(start, -240, -300);
    expect(start).toHaveValue("00:04:00");
    expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled();
  });

  it("copies a clip with its linked sound, pastes it at the playhead, then pastes its look", async () => {
    const user = userEvent.setup();
    renderEditor();
    await select("clip.mp4");
    pressKey("c", { ctrlKey: true });
    await seekTo(240, "00:08:00");

    pressKey("v", { ctrlKey: true });

    await waitFor(() => expect(clipsNamed("clip.mp4, ")).toHaveLength(4));
    expect(
      screen.getAllByRole("button", { name: /^clip\.mp4, 00:08:00 to 00:12:00/ }),
    ).toHaveLength(2);

    await select("still.png");
    pressKey("V", { ctrlKey: true, shiftKey: true });
    const dialog = await screen.findByRole("dialog", { name: "Paste settings" });
    await user.click(within(dialog).getByRole("checkbox", { name: "Fades" }));
    await user.click(within(dialog).getByRole("button", { name: "Paste" }));

    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Paste settings" })).not.toBeInTheDocument(),
    );
    await user.click(screen.getByRole("tab", { name: /^Color/ }));
    expect(screen.getByRole("slider", { name: "Exposure" })).toHaveValue("0.5");
  });

  it("sets one value on every selected clip from the inspector", async () => {
    const user = userEvent.setup();
    renderEditor();
    await select("clip.mp4");
    chooseClip(clipsNamed("still.png, ")[0], { add: true });
    await screen.findByText("2 pictures");

    await user.click(screen.getByRole("tab", { name: "Frame" }));
    const opacity = screen.getByRole("slider", { name: /^Opacity/ });
    fireEvent.change(opacity, { target: { value: "0.4" } });
    fireEvent.pointerUp(opacity);

    // Once every picture holds the value, it no longer reads as mixed.
    expect(await screen.findByRole("slider", { name: "Opacity" })).toHaveValue("0.4");
  });

  it("adds several picked files one after another, as picked", async () => {
    const user = userEvent.setup();
    const still: VideoProjectSourceInfo = {
      ...take,
      path: "C:\\media\\sky.png",
      name: "sky.png",
      kind: "image",
      duration: null,
      frame_rate: null,
    };
    vi.mocked(api.probeVideoProjectSource).mockImplementation(async (path) =>
      path === still.path ? still : take,
    );
    renderEditor([
      makeItem("sky.png", { file: { path: still.path } }),
      makeItem("take2.mp4", { file: { path: take.path, media_type: "video", duration: 10 } }),
    ]);
    await seekTo(240, "00:08:00");

    await user.click(screen.getByRole("button", { name: "take2.mp4" }));
    await user.keyboard("{Control>}");
    await user.click(screen.getByRole("button", { name: "sky.png" }));
    await user.keyboard("{/Control}");
    await user.click(screen.getByRole("button", { name: "Add 2 in order" }));

    await waitFor(() => expect(clipsNamed("take2.mp4, 00:08:00 to 00:18:00")).toHaveLength(1));
    expect(clipsNamed("sky.png, 00:18:00 to 00:23:00")).toHaveLength(1);
    // Both go in as one step.
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(clipsNamed("take2.mp4, 0")).toHaveLength(0);
    expect(clipsNamed("sky.png, 0")).toHaveLength(0);
  });

  it("closes the gap that is chosen, and the one a deleted clip would leave", async () => {
    // jsdom has no pointer capture.
    Element.prototype.setPointerCapture = vi.fn<(pointerId: number) => void>();
    const user = userEvent.setup();
    renderEditor();
    await select("still.png");
    const lanes = document.querySelector<HTMLElement>(".video-timeline__lanes")!;

    // Just before the still on V1, the second lane of 52 px.
    const still = clipsNamed("still.png, ")[0].closest<HTMLElement>("[data-clip]")!;
    const place = { clientX: Number.parseFloat(still.style.left) - 10, clientY: 70 };
    fireEvent.pointerDown(lanes, { button: 0, ...place });
    fireEvent.pointerUp(window, place);
    await user.click(screen.getByRole("button", { name: "Close gap" }));
    expect(clipsNamed("still.png, 00:04:00 to 00:06:00")).toHaveLength(1);

    await select("clip.mp4");
    pressKey("Delete", { shiftKey: true });
    expect(clipsNamed("still.png, 00:00:00 to 00:02:00")).toHaveLength(1);
    expect(clipsNamed("clip.mp4, ")).toHaveLength(0);
  });

  it("offers a clip's actions on a right-click and leads to its file", async () => {
    const user = userEvent.setup();
    renderEditor([
      makeItem("clip.mp4", {
        file: { path: "C:\\media\\clip.mp4", media_type: "video", duration: 4 },
      }),
    ]);
    await seekTo(60, "00:02:00");

    fireEvent.contextMenu(clipsNamed("clip.mp4, 0")[0], { clientX: 60, clientY: 70 });
    await user.click(await screen.findByRole("menuitem", { name: /^Split at the playhead/ }));
    expect(clipsNamed("clip.mp4, 00:02:00 to 00:04:00")).toHaveLength(2);

    fireEvent.contextMenu(clipsNamed("clip.mp4, 0")[0], { clientX: 60, clientY: 70 });
    await user.click(await screen.findByRole("menuitem", { name: "Show in Media" }));
    // The monitor shows the file, with the part the clip uses marked.
    expect(screen.getByRole("tab", { name: "Source clip.mp4" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("slider", { name: "End of the part to use" })).toHaveAttribute(
      "aria-valuetext",
      "00:02:00",
    );
  });

  it("lets go of one thing at a time with Escape", async () => {
    const user = userEvent.setup();
    renderEditor();
    await openTake(user);
    pressKey("b");
    chooseClip(clipsNamed("still.png, ")[0]);

    pressKey("Escape");
    expect(screen.getByRole("tab", { name: "Timeline" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("radio", { name: "Blade" })).toBeChecked();
    pressKey("Escape");
    expect(screen.getByRole("radio", { name: "Select" })).toBeChecked();
    expect(clipsNamed("still.png, ")[0]).toHaveAttribute("aria-pressed", "true");
    pressKey("Escape");
    expect(clipsNamed("still.png, ")[0]).toHaveAttribute("aria-pressed", "false");
  });

  it("opens the inspector's tabs with 1 to 4 and its shortcuts with ?", async () => {
    renderEditor();
    await select("clip.mp4");
    pressKey("3");
    expect(screen.getByRole("tab", { name: /^Color/ })).toHaveAttribute("aria-selected", "true");

    pressKey("?");
    const dialog = await screen.findByRole("dialog", { name: "Shortcuts of the video editor" });
    expect(within(dialog).getByText("Split at the playhead")).toBeInTheDocument();
  });

  it("shuttles with J, K and L, faster with each press", async () => {
    renderEditor();
    await seekTo(60, "00:02:00");

    pressKey("l");
    expect(await screen.findByRole("button", { name: "Pause" })).toBeInTheDocument();
    pressKey("l");
    expect(await screen.findByText("2×")).toBeInTheDocument();
    pressKey("j");
    expect(await screen.findByText("-1×")).toBeInTheDocument();
    pressKey("k");
    expect(await screen.findByRole("button", { name: "Play" })).toBeInTheDocument();
  });
});
