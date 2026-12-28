import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import * as videoProjectApi from "@/entities/project/api/videoProjects";
import type { listVideoProjects } from "@/entities/project/api/videoProjects";
import * as studioProjectApi from "@/entities/project/api/studioProjects";
import type { Subfolder, VideoProjectSummary } from "@/shared/types";
import { mediaItem } from "@/test/fixtures";
import { renderWithQueryClient } from "@/test/queryClient";
import { GalleryShelf } from "./GalleryShelf";

vi.mock("@/entities/project/api/videoProjects", async (importOriginal) => ({
  ...(await importOriginal<typeof videoProjectApi>()),
  listVideoProjects: vi.fn<typeof listVideoProjects>(),
}));

const FOLDER: Subfolder = {
  name: "Portraits",
  path: "C:\\dataset\\Portraits",
  file_count: 12,
  captioned_count: 10,
  cover: [],
  issue_count: 0,
  hidden: false,
};

const PROJECT: VideoProjectSummary = {
  path: "C:\\dataset\\reel.video-project.json",
  name: "Studio Reel",
  updated_at: "2026-10-12T10:00:00Z",
  duration: 12,
  frame_rate: 24,
  clip_count: 3,
  initial_source_name: null,
  thumbnail_path: null,
};

const MODEL = mediaItem("portrait_lora.safetensors", "C:\\dataset", {
  file: { size: 1024 * 1024 * 64, modified_at: "2026-10-12T10:00:00Z", width: null, height: null },
  model: { kind: "lora" },
});

describe("GalleryShelf", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("renders folder, video project, and model cards without tooltips", async () => {
    vi.mocked(videoProjectApi.listVideoProjects).mockResolvedValue({ projects: [PROJECT] });
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () => new Response("{}", { status: 404 })),
    );
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

    renderWithQueryClient(
      <GalleryShelf
        folderPath="C:\dataset"
        revision={1}
        subfolders={[FOLDER]}
        models={[MODEL]}
        filteredModels={[MODEL]}
        searchQuery=""
        onOpenFolder={vi.fn<(path: string) => void>()}
        onOpenVideoProject={vi.fn<(path: string) => void>()}
        onOpenModel={vi.fn<(path: string) => void>()}
      />,
    );

    const folderButton = screen.getByRole("button", { name: /Portraits/ });
    await user.hover(folderButton);
    await act(() => vi.advanceTimersByTimeAsync(450));
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    await user.unhover(folderButton);

    const projectButton = await screen.findByRole("button", {
      name: "Open the video project Studio Reel in the video editor",
    });
    await user.hover(projectButton);
    await act(() => vi.advanceTimersByTimeAsync(450));
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    await user.unhover(projectButton);

    const modelButton = screen.getByRole("button", {
      name: "Open the model portrait_lora.safetensors",
    });
    await user.hover(modelButton);
    await act(() => vi.advanceTimersByTimeAsync(450));
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("opens a story, and keeps the ones the search finds", async () => {
    vi.spyOn(studioProjectApi, "listStudioProjects").mockResolvedValue({
      projects: ["Harbor nights", "Summit"].map((name) => ({
        path: `C:\\dataset\\${name}.studio-project.json`,
        name,
        updated_at: "2026-10-12T10:00:00Z",
        prompt_count: name === "Summit" ? 1 : 22,
        to_render_count: name === "Summit" ? 0 : 3,
      })),
    });
    const onOpen = vi.fn<(path: string) => void>();
    renderWithQueryClient(
      <GalleryShelf
        folderPath="C:\dataset"
        subfolders={[]}
        models={[]}
        filteredModels={[]}
        searchQuery="night"
        onOpenFolder={vi.fn<(path: string) => void>()}
        onOpenStudioProject={onOpen}
        onOpenModel={vi.fn<(path: string) => void>()}
      />,
    );

    const stories = await screen.findByRole("region", { name: "Studio projects" });
    expect(within(stories).getAllByRole("button")).toHaveLength(1);
    expect(within(stories).getByText("22 prompts · 3 to render")).toBeInTheDocument();
    await userEvent.click(
      within(stories).getByRole("button", { name: "Open the story Harbor nights in Studio" }),
    );
    expect(onOpen).toHaveBeenCalledWith("C:\\dataset\\Harbor nights.studio-project.json");
  });
});
