import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import * as videoProjectApi from "@/features/videoEditor/api/videoProjects";
import type { listVideoProjects } from "@/features/videoEditor/api/videoProjects";
import type { Subfolder, VideoProjectSummary } from "@/shared/types";
import { mediaItem } from "@/test/fixtures";
import { withGallerySelection } from "@/test/gallerySelection";
import { renderWithQueryClient } from "@/test/queryClient";
import { GalleryShelf } from "./GalleryShelf";

vi.mock("@/features/videoEditor/api/videoProjects", async (importOriginal) => ({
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
  clip_count: 3,
  initial_source_name: null,
  thumbnail_path: null,
};

const MODEL = mediaItem("portrait_lora.safetensors", "C:\\dataset", {
  model_kind: "lora",
  size: 1024 * 1024 * 64,
  modified_at: "2026-10-12T10:00:00Z",
  width: null,
  height: null,
});

describe("GalleryShelf", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("renders folder, video project, and model tooltips on the standard tooltip bubble", async () => {
    vi.mocked(videoProjectApi.listVideoProjects).mockResolvedValue({ projects: [PROJECT] });
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () => {
        return new Response(
          JSON.stringify({
            path: FOLDER.path,
            issue_count: 1,
            quality_count: 0,
            duplicate_group_count: 0,
            candidate_count: 0,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

    renderWithQueryClient(
      withGallerySelection(
        <GalleryShelf
          folderPath="C:\dataset"
          fingerprint="fp-1"
          subfolders={[FOLDER]}
          filteredSubfolders={[FOLDER]}
          models={[MODEL]}
          filteredModels={[MODEL]}
          searchQuery=""
          onOpenFolder={vi.fn<(path: string) => void>()}
          onOpenVideoProject={vi.fn<(path: string) => void>()}
          onOpenModel={vi.fn<(path: string) => void>()}
        />,
      ),
    );

    const folderButton = screen.getByRole("button", { name: /Portraits/ });
    await user.hover(folderButton);
    await act(() => vi.advanceTimersByTimeAsync(450));
    const folderTip = screen.getByRole("tooltip");
    expect(folderTip).toHaveClass("tooltip__bubble");
    expect(folderTip).toHaveTextContent("Portraits");
    expect(folderTip).toHaveTextContent("10 / 12 captioned");
    expect(folderTip).toHaveTextContent("1 caption issue");
    await user.unhover(folderButton);

    const projectButton = await screen.findByRole("button", {
      name: "Open the video project Studio Reel in the video editor",
    });
    await user.hover(projectButton);
    await act(() => vi.advanceTimersByTimeAsync(450));
    const projectTip = screen.getByRole("tooltip");
    expect(projectTip).toHaveClass("tooltip__bubble");
    expect(projectTip).toHaveTextContent("Studio Reel");
    expect(projectTip).toHaveTextContent("Edited");
    await user.unhover(projectButton);

    const modelButton = screen.getByRole("button", {
      name: "Open the model portrait_lora.safetensors",
    });
    await user.hover(modelButton);
    await act(() => vi.advanceTimersByTimeAsync(450));
    const modelTip = screen.getByRole("tooltip");
    expect(modelTip).toHaveClass("tooltip__bubble");
    expect(modelTip).toHaveTextContent("LoRA");
    expect(modelTip).toHaveTextContent("portrait_lora.safetensors");
  });
});
