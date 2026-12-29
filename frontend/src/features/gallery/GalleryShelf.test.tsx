import { act, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import galleryCss from "@/styles/components/_gallery.scss?inline";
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

  describe("horizontal overflow affordances", () => {
    function makeSubfolder(name: string): Subfolder {
      return { ...FOLDER, name, path: `C:\\dataset\\${name}` };
    }

    function stubShelfMetrics(
      scroller: HTMLElement,
      initial: { clientWidth: number; scrollWidth: number; scrollLeft?: number },
    ) {
      let metrics = { scrollLeft: 0, ...initial };
      Object.defineProperties(scroller, {
        clientWidth: { configurable: true, get: () => metrics.clientWidth },
        scrollWidth: { configurable: true, get: () => metrics.scrollWidth },
        scrollLeft: {
          configurable: true,
          get: () => metrics.scrollLeft,
          set: (next: number) => {
            const max = Math.max(0, metrics.scrollWidth - metrics.clientWidth);
            metrics.scrollLeft = Math.max(0, Math.min(max, next));
          },
        },
      });
      const scrollBy = vi.fn<(options?: ScrollToOptions | number, y?: number) => void>((arg) => {
        const delta = typeof arg === "number" ? arg : (arg?.left ?? 0);
        scroller.scrollLeft = metrics.scrollLeft + delta;
        fireEvent.scroll(scroller);
      });
      Object.defineProperty(scroller, "scrollBy", { configurable: true, value: scrollBy });
      return {
        scrollBy,
        setMetrics(patch: Partial<typeof metrics>) {
          metrics = { ...metrics, ...patch };
        },
      };
    }

    it("hides scroll buttons and fade masks when items fit without overflowing", () => {
      const { container } = renderWithQueryClient(
        <GalleryShelf
          subfolders={[FOLDER]}
          models={[]}
          filteredModels={[]}
          searchQuery=""
          onOpenFolder={vi.fn<(path: string) => void>()}
          onOpenModel={vi.fn<(path: string) => void>()}
        />,
      );

      const scroller = container.querySelector<HTMLElement>(".gallery-shelf__scroller")!;
      expect(scroller).not.toBeNull();
      expect(screen.queryByRole("button", { name: "Scroll shelf left" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Scroll shelf right" })).toBeNull();
      expect(scroller).not.toHaveClass("gallery-shelf__scroller--fade-left");
      expect(scroller).not.toHaveClass("gallery-shelf__scroller--fade-right");
      expect(scroller).not.toHaveClass("gallery-shelf__scroller--fade-both");
    });

    it("shows fade masks and scroll buttons on overflow, scrolls smoothly, and tracks resize", async () => {
      const user = userEvent.setup();
      let observerCallback: ResizeObserverCallback | null = null;
      const observed: Element[] = [];
      class ControllableResizeObserver {
        constructor(callback: ResizeObserverCallback) {
          observerCallback = callback;
        }
        observe(element: Element) {
          observed.push(element);
        }
        unobserve() {}
        disconnect() {}
      }
      const OriginalResizeObserver = window.ResizeObserver;
      window.ResizeObserver = ControllableResizeObserver;
      vi.stubGlobal(
        "fetch",
        vi.fn<typeof fetch>(async () => new Response("{}", { status: 404 })),
      );

      try {
        const subfolders = ["Alpha", "Beta", "Gamma", "Delta", "Epsilon"].map(makeSubfolder);
        const { container, rerender } = renderWithQueryClient(
          <GalleryShelf
            subfolders={subfolders}
            models={[MODEL]}
            filteredModels={[MODEL]}
            searchQuery=""
            onOpenFolder={vi.fn<(path: string) => void>()}
            onOpenModel={vi.fn<(path: string) => void>()}
          />,
        );

        const scroller = container.querySelector<HTMLElement>(".gallery-shelf__scroller")!;
        const metrics = stubShelfMetrics(scroller, { clientWidth: 400, scrollWidth: 900 });
        act(() => observerCallback?.([], {} as ResizeObserver));

        // Observes both scroller and inner content track so async card growth updates state.
        expect(observed.length).toBeGreaterThanOrEqual(2);
        expect(screen.queryByRole("button", { name: "Scroll shelf left" })).toBeNull();
        const rightButton = screen.getByRole("button", { name: "Scroll shelf right" });
        expect(scroller).toHaveClass("gallery-shelf__scroller--fade-right");

        // First click moves into the middle: both chevrons and both edge fades appear.
        await user.click(rightButton);
        expect(metrics.scrollBy).toHaveBeenCalledWith({ left: 300, behavior: "smooth" });
        expect(screen.getByRole("button", { name: "Scroll shelf left" })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Scroll shelf right" })).toBeInTheDocument();
        expect(scroller).toHaveClass("gallery-shelf__scroller--fade-both");

        // Second click reaches the end: right chevron hides, left chevron remains.
        await user.click(screen.getByRole("button", { name: "Scroll shelf right" }));
        expect(scroller.scrollLeft).toBe(500);
        expect(screen.queryByRole("button", { name: "Scroll shelf right" })).toBeNull();
        expect(screen.getByRole("button", { name: "Scroll shelf left" })).toBeInTheDocument();
        expect(scroller).toHaveClass("gallery-shelf__scroller--fade-left");

        // Clicking left scrolls back toward the start.
        await user.click(screen.getByRole("button", { name: "Scroll shelf left" }));
        expect(scroller.scrollLeft).toBe(200);
        expect(scroller).toHaveClass("gallery-shelf__scroller--fade-both");

        // Widening the viewport or narrowing items removes all overflow controls.
        metrics.setMetrics({ clientWidth: 1000, scrollWidth: 900, scrollLeft: 0 });
        rerender(
          <GalleryShelf
            subfolders={subfolders.slice(0, 1)}
            models={[MODEL]}
            filteredModels={[]}
            searchQuery="Alpha"
            onOpenFolder={vi.fn<(path: string) => void>()}
            onOpenModel={vi.fn<(path: string) => void>()}
          />,
        );
        expect(screen.queryByRole("button", { name: "Scroll shelf left" })).toBeNull();
        expect(screen.queryByRole("button", { name: "Scroll shelf right" })).toBeNull();
        expect(scroller).not.toHaveClass("gallery-shelf__scroller--fade-left");
        expect(scroller).not.toHaveClass("gallery-shelf__scroller--fade-right");
        expect(scroller).not.toHaveClass("gallery-shelf__scroller--fade-both");

        // Style contract: edge fades use mask-image and chevrons use theme-safe elevated tokens.
        expect(galleryCss).toMatch(/\.gallery-shelf__scroller--fade-right[\s\S]*?mask-image:/);
        expect(galleryCss).toMatch(/\.gallery-shelf__nav[\s\S]*?var\(--bg-pop\)/);
        expect(galleryCss).toMatch(/\.gallery-shelf__nav[\s\S]*?var\(--elevation-3\)/);
      } finally {
        window.ResizeObserver = OriginalResizeObserver;
      }
    });

    it("does not hijack plain vertical mouse-wheel scrolling over the shelf", () => {
      const { container } = renderWithQueryClient(
        <GalleryShelf
          subfolders={["Alpha", "Beta", "Gamma", "Delta"].map(makeSubfolder)}
          models={[]}
          filteredModels={[]}
          searchQuery=""
          onOpenFolder={vi.fn<(path: string) => void>()}
          onOpenModel={vi.fn<(path: string) => void>()}
        />,
      );

      const scroller = container.querySelector<HTMLElement>(".gallery-shelf__scroller")!;
      stubShelfMetrics(scroller, { clientWidth: 400, scrollWidth: 900 });

      const wheel = new WheelEvent("wheel", { deltaY: 120, bubbles: true, cancelable: true });
      const notPrevented = scroller.dispatchEvent(wheel);

      expect(notPrevented).toBe(true);
      expect(wheel.defaultPrevented).toBe(false);
      expect(scroller.scrollLeft).toBe(0);
    });
  });
});
