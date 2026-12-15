import { act, fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { FolderReviewCountsResponse, Subfolder } from "@/shared/types";
import { FOLDER_CLAMP_LIMIT, FOLDER_CLAMP_MIN_HIDDEN } from "@/features/folder/lib/folderCards";
import { readFolderExpanded, writeFolderExpanded } from "@/features/folder/lib/folderExpansion";
import { FOLDER_COVER_THUMB_WIDTH, FolderGrid } from "./FolderGrid";
import { optionalThumbnailUrl } from "@/features/gallery/api/media";
import { mediaCacheKey } from "@/features/gallery/lib/thumbnail";
import { DURATION_MODERATE_MS, EXIT_FALLBACK_MS } from "@/shared/lib/motion";
import { renderWithQueryClient } from "@/test/queryClient";

function makeFolder(overrides: Partial<Subfolder> = {}): Subfolder {
  return {
    name: "Album",
    path: "C:\\Photos\\Album",
    hidden: false,
    file_count: 2,
    captioned_count: 1,
    issue_count: 0,
    cover: [],
    ...overrides,
  };
}

function coverOf(count: number): Subfolder["cover"] {
  return Array.from({ length: count }, (_, index) => ({
    path: `C:\\Photos\\Album\\photo-${index}.png`,
    modified_at: "2026-01-01T00:00:00+00:00",
    size: 100 + index,
  }));
}

describe("FolderGrid", () => {
  it("pictures a folder with its oldest files instead of the folder icon", () => {
    const cover = coverOf(3);
    renderWithQueryClient(
      <FolderGrid folders={[makeFolder({ cover })]} onOpen={vi.fn<(path: string) => void>()} />,
    );

    const tile = document.querySelector(".folder-card__tile")!;
    const images = [...tile.querySelectorAll("img")];
    expect(tile).toHaveAttribute("data-count", "3");
    expect(images.map((image) => image.getAttribute("src"))).toEqual(
      cover.map((entry) =>
        optionalThumbnailUrl(
          entry.path,
          FOLDER_COVER_THUMB_WIDTH,
          mediaCacheKey(entry.modified_at, entry.size),
        ),
      ),
    );
    expect(tile.querySelector(".folder-card__icon")).toBeNull();
  });

  it("keeps the folder icon while counts load and for a folder without pictures", () => {
    renderWithQueryClient(
      <FolderGrid
        folders={[
          makeFolder({ name: "Loading", path: "C:\\Photos\\Loading", file_count: null }),
          makeFolder({ name: "Sounds", path: "C:\\Photos\\Sounds", file_count: 3 }),
        ]}
        onOpen={vi.fn<(path: string) => void>()}
      />,
    );

    for (const tile of document.querySelectorAll(".folder-card__tile")) {
      expect(tile.querySelector("img")).toBeNull();
      expect(tile.querySelector(".folder-card__icon")).not.toBeNull();
    }
  });

  it("drops a cover file whose thumbnail fails, keeping the cell", () => {
    renderWithQueryClient(
      <FolderGrid
        folders={[makeFolder({ cover: coverOf(2) })]}
        onOpen={vi.fn<(path: string) => void>()}
      />,
    );

    const tile = document.querySelector(".folder-card__tile")!;
    fireEvent.error(tile.querySelector("img")!);
    expect(tile.querySelectorAll("img")).toHaveLength(1);
    expect(tile.querySelectorAll(".folder-card__cover-cell")).toHaveLength(2);
  });

  it("keeps the header with a count when there are no folders", () => {
    renderWithQueryClient(<FolderGrid folders={[]} onOpen={vi.fn<(path: string) => void>()} />);

    expect(screen.getByRole("heading", { name: "Folders" })).toBeInTheDocument();
    expect(document.querySelector(".folder-section__count")).toHaveTextContent("0");
    expect(document.querySelector(".folder-grid")).toBeNull();
  });

  it("reports matches against the unfiltered total", () => {
    renderWithQueryClient(
      <FolderGrid
        folders={[makeFolder()]}
        totalCount={4}
        onOpen={vi.fn<(path: string) => void>()}
      />,
    );

    expect(screen.getByLabelText("1 of 4")).toHaveClass("folder-section__count");
  });

  it("badges a folder that has issue files with its issue count", () => {
    renderWithQueryClient(
      <FolderGrid
        folders={[
          makeFolder({ name: "Clean", path: "C:\\Photos\\Clean" }),
          makeFolder({
            name: "Needs review",
            path: "C:\\Photos\\Needs review",
            issue_count: 3,
          }),
        ]}
        onOpen={vi.fn<(path: string) => void>()}
      />,
    );

    const clean = screen.getByRole("button", { name: "Clean" });
    const needsReview = screen.getByRole("button", {
      name: "Needs review (3 caption issues)",
    });

    expect(clean).toBeInTheDocument();
    expect(needsReview).toBeInTheDocument();
    expect(issueBadge(clean)).toBeNull();
    expect(issueBadge(needsReview)).toHaveTextContent("3");
  });

  it("shows no badge or label for duplicates", () => {
    renderWithQueryClient(
      <FolderGrid
        folders={[makeFolder({ issue_count: 2, duplicate_count: 3 })]}
        onOpen={vi.fn<(path: string) => void>()}
      />,
    );

    const card = screen.getByRole("button", { name: "Album (2 caption issues)" });

    expect(issueBadge(card)).toHaveTextContent("2");
    expect(card.querySelectorAll(".folder-card__finding")).toHaveLength(1);
  });

  it("puts a lone issue in the singular", () => {
    renderWithQueryClient(
      <FolderGrid
        folders={[makeFolder({ issue_count: 1 })]}
        onOpen={vi.fn<(path: string) => void>()}
      />,
    );

    expect(screen.getByRole("button", { name: "Album (1 caption issue)" })).toBeInTheDocument();
  });

  it("leaves a folder with no findings unlabelled and unmarked", () => {
    renderWithQueryClient(
      <FolderGrid
        folders={[makeFolder({ issue_count: 0, duplicate_count: 0 })]}
        onOpen={vi.fn<(path: string) => void>()}
      />,
    );

    const card = screen.getByRole("button", { name: "Album" });

    expect(card.querySelector(".folder-card__finding")).toBeNull();
  });

  it("holds the stat slot with a placeholder until counts arrive", () => {
    renderWithQueryClient(
      <FolderGrid
        folders={[
          makeFolder({
            file_count: null,
            captioned_count: null,
            issue_count: null,
          }),
        ]}
        onOpen={vi.fn<(path: string) => void>()}
      />,
    );

    const card = screen.getByRole("button", { name: "Album" });

    expect(card.querySelector(".folder-card__stat--pending")).not.toBeNull();
    expect(card.querySelector(".folder-card__stat-placeholder")).not.toBeNull();
    expect(card.textContent).not.toContain("captioned");
  });

  it("renders counts once they replace the placeholder", () => {
    renderWithQueryClient(
      <FolderGrid
        folders={[makeFolder({ file_count: 5, captioned_count: 5 })]}
        onOpen={vi.fn<(path: string) => void>()}
      />,
    );

    const card = screen.getByRole("button", { name: "Album" });

    expect(card.querySelector(".folder-card__stat--pending")).toBeNull();
    expect(card.querySelector(".folder-card__stat")).toHaveClass("folder-card__stat--success");
    expect(card.textContent).toContain("captioned");
  });

  it("fills the coverage bar to the captioned share of the folder", () => {
    renderWithQueryClient(
      <FolderGrid
        folders={[
          makeFolder({
            name: "Partial",
            path: "C:\\Photos\\Partial",
            file_count: 4,
            captioned_count: 1,
          }),
          makeFolder({ name: "Done", path: "C:\\Photos\\Done", file_count: 3, captioned_count: 3 }),
        ]}
        onOpen={vi.fn<(path: string) => void>()}
      />,
    );

    const partial = coverage(screen.getByRole("button", { name: "Partial" }));
    const done = coverage(screen.getByRole("button", { name: "Done" }));

    expect(partial).toHaveClass("folder-card__coverage--warning");
    expect(partial?.firstElementChild).toHaveStyle({ width: "25%" });
    expect(done).toHaveClass("folder-card__coverage--success");
    expect(done?.firstElementChild).toHaveStyle({ width: "100%" });
  });

  it("draws no coverage bar while counts are pending or for an empty folder", () => {
    renderWithQueryClient(
      <FolderGrid
        folders={[
          makeFolder({
            name: "Pending",
            path: "C:\\Photos\\Pending",
            file_count: null,
            captioned_count: null,
          }),
          makeFolder({
            name: "Empty",
            path: "C:\\Photos\\Empty",
            file_count: 0,
            captioned_count: 0,
          }),
        ]}
        onOpen={vi.fn<(path: string) => void>()}
      />,
    );

    expect(coverage(screen.getByRole("button", { name: "Pending" }))).toBeNull();
    expect(coverage(screen.getByRole("button", { name: "Empty" }))).toBeNull();
  });
});

function issueBadge(card: HTMLElement) {
  return card.querySelector(".folder-card__finding--issue");
}

function coverage(card: HTMLElement) {
  return card.querySelector(".folder-card__coverage");
}

describe("FolderGrid card tooltip", () => {
  function stubReviewCounts(counts: Omit<FolderReviewCountsResponse, "path">) {
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const path = new URL(String(input), "http://localhost").searchParams.get("path");
      return new Response(JSON.stringify({ path, ...counts }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("fetches review counts for the hovered card only, not on load", async () => {
    const user = userEvent.setup();
    const fetchMock = stubReviewCounts({
      issue_count: 0,
      quality_count: 0,
      duplicate_group_count: 0,
      candidate_count: 0,
    });
    renderWithQueryClient(
      <FolderGrid folders={makeFolders(3)} onOpen={vi.fn<(path: string) => void>()} />,
    );

    expect(fetchMock).not.toHaveBeenCalled();

    await user.hover(screen.getByRole("button", { name: "Album 1" }));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toBe(
      `/api/folders/review-counts?${new URLSearchParams({ path: "C:\\Photos\\1" })}`,
    );
  });

  it("shows the full name and counts after the usual tooltip delay", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    stubReviewCounts({
      issue_count: 0,
      quality_count: 3,
      duplicate_group_count: 2,
      candidate_count: 1,
    });
    const name = "A folder name long enough to be clamped on its card";
    renderWithQueryClient(
      <FolderGrid folders={[makeFolder({ name })]} onOpen={vi.fn<(path: string) => void>()} />,
    );

    await user.hover(screen.getByRole("button", { name }));
    // Coarse steps: this clock also follows real time, so a 1 ms boundary would be flaky.
    await act(() => vi.advanceTimersByTimeAsync(200));
    expect(screen.queryByRole("tooltip")).toBeNull();

    await act(() => vi.advanceTimersByTimeAsync(200));
    const tooltip = screen.getByRole("tooltip");
    expect(tooltip).toHaveTextContent(name);
    expect(tooltip).toHaveTextContent("No caption issues");
    expect(tooltip).toHaveTextContent("3 quality findings");
    expect(tooltip).toHaveTextContent("2 duplicate groups");
    expect(tooltip).toHaveTextContent("1 staged candidate");
  });
});

// Enough hidden to clear the floor, so these hold whatever the constants are tuned to.
const HIDDEN = FOLDER_CLAMP_MIN_HIDDEN + 3;
const CLAMPED_TOTAL = FOLDER_CLAMP_LIMIT + HIDDEN;
const SHOW_MORE = `Show ${HIDDEN} more folders`;

function makeFolders(count: number, overrides: (index: number) => Partial<Subfolder> = () => ({})) {
  return Array.from({ length: count }, (_unused, index) =>
    makeFolder({ name: `Album ${index}`, path: `C:\\Photos\\${index}`, ...overrides(index) }),
  );
}

function cards() {
  return document.querySelectorAll(".folder-card");
}

describe("FolderGrid clamping", () => {
  it("shows a short list whole, with no expander", () => {
    const total = FOLDER_CLAMP_LIMIT + FOLDER_CLAMP_MIN_HIDDEN - 1;

    renderWithQueryClient(
      <FolderGrid folders={makeFolders(total)} onOpen={vi.fn<(path: string) => void>()} />,
    );

    expect(cards()).toHaveLength(total);
    expect(screen.queryByRole("button", { name: /more folders/ })).toBeNull();
  });

  it("holds a long list back behind a button naming the remainder", () => {
    renderWithQueryClient(
      <FolderGrid folders={makeFolders(CLAMPED_TOTAL)} onOpen={vi.fn<(path: string) => void>()} />,
    );

    expect(cards()).toHaveLength(FOLDER_CLAMP_LIMIT);
    const toggle = screen.getByRole("button", { name: SHOW_MORE });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle.getAttribute("aria-controls")).toBe(document.querySelector(".folder-grid")?.id);
  });

  it("reveals the rest and offers the way back", async () => {
    const user = userEvent.setup();
    renderWithQueryClient(
      <FolderGrid folders={makeFolders(CLAMPED_TOTAL)} onOpen={vi.fn<(path: string) => void>()} />,
    );

    await user.click(screen.getByRole("button", { name: SHOW_MORE }));

    expect(cards()).toHaveLength(CLAMPED_TOTAL);
    const toggle = screen.getByRole("button", { name: "Show fewer folders" });
    expect(toggle).toHaveAttribute("aria-expanded", "true");

    await user.click(toggle);

    expect(cards()).toHaveLength(FOLDER_CLAMP_LIMIT);
  });

  it("says how many hidden folders need review", () => {
    const flagged = [0, FOLDER_CLAMP_LIMIT, FOLDER_CLAMP_LIMIT + 1];
    const folders = makeFolders(CLAMPED_TOTAL, (index) =>
      flagged.includes(index) ? { issue_count: 2 } : {},
    );

    renderWithQueryClient(
      <FolderGrid folders={folders} onOpen={vi.fn<(path: string) => void>()} />,
    );

    expect(screen.getByRole("button", { name: new RegExp(SHOW_MORE) }).textContent).toContain(
      "2 need review",
    );
  });

  it("leaves the badge off when nothing hidden is flagged", () => {
    renderWithQueryClient(
      <FolderGrid folders={makeFolders(CLAMPED_TOTAL)} onOpen={vi.fn<(path: string) => void>()} />,
    );

    expect(document.querySelector(".folder-more__findings")).toBeNull();
  });

  it("drops the badge once the hidden folders are on screen", async () => {
    const user = userEvent.setup();
    const folders = makeFolders(CLAMPED_TOTAL, (index) =>
      index === FOLDER_CLAMP_LIMIT ? { issue_count: 2 } : {},
    );
    renderWithQueryClient(
      <FolderGrid folders={folders} onOpen={vi.fn<(path: string) => void>()} />,
    );

    await user.click(screen.getByRole("button", { name: new RegExp(SHOW_MORE) }));

    expect(document.querySelector(".folder-more__findings")).toBeNull();
  });

  it("keeps the header count on the whole list, not the visible slice", () => {
    renderWithQueryClient(
      <FolderGrid
        folders={makeFolders(CLAMPED_TOTAL)}
        totalCount={CLAMPED_TOTAL}
        onOpen={vi.fn<(path: string) => void>()}
      />,
    );

    expect(document.querySelector(".folder-section__count")?.textContent).toBe(
      String(CLAMPED_TOTAL),
    );
  });
});

describe("FolderGrid expansion memory", () => {
  const FOLDER = "C:\\Photos";

  it("saves the expansion against the folder it was made in", async () => {
    const user = userEvent.setup();
    renderWithQueryClient(
      <FolderGrid
        folders={makeFolders(CLAMPED_TOTAL)}
        folderPath={FOLDER}
        onOpen={vi.fn<(path: string) => void>()}
      />,
    );

    await user.click(screen.getByRole("button", { name: SHOW_MORE }));

    expect(readFolderExpanded(FOLDER)).toBe(true);
  });

  it("opens expanded when that folder was left expanded", () => {
    writeFolderExpanded(FOLDER, true);

    renderWithQueryClient(
      <FolderGrid
        folders={makeFolders(CLAMPED_TOTAL)}
        folderPath={FOLDER}
        onOpen={vi.fn<(path: string) => void>()}
      />,
    );

    expect(cards()).toHaveLength(CLAMPED_TOTAL);
    expect(screen.getByRole("button", { name: "Show fewer folders" })).toBeInTheDocument();
  });

  it("opens clamped again once the folder is collapsed", async () => {
    const user = userEvent.setup();
    writeFolderExpanded(FOLDER, true);
    const { unmount } = renderWithQueryClient(
      <FolderGrid
        folders={makeFolders(CLAMPED_TOTAL)}
        folderPath={FOLDER}
        onOpen={vi.fn<(path: string) => void>()}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Show fewer folders" }));
    unmount();
    renderWithQueryClient(
      <FolderGrid
        folders={makeFolders(CLAMPED_TOTAL)}
        folderPath={FOLDER}
        onOpen={vi.fn<(path: string) => void>()}
      />,
    );

    expect(cards()).toHaveLength(FOLDER_CLAMP_LIMIT);
  });

  it("leaves a different folder clamped", () => {
    writeFolderExpanded(FOLDER, true);

    renderWithQueryClient(
      <FolderGrid
        folders={makeFolders(CLAMPED_TOTAL)}
        folderPath="C:\\Elsewhere"
        onOpen={vi.fn<(path: string) => void>()}
      />,
    );

    expect(cards()).toHaveLength(FOLDER_CLAMP_LIMIT);
  });

  it("still expands for a caller that names no folder", async () => {
    const user = userEvent.setup();
    renderWithQueryClient(
      <FolderGrid folders={makeFolders(CLAMPED_TOTAL)} onOpen={vi.fn<(path: string) => void>()} />,
    );

    await user.click(screen.getByRole("button", { name: SHOW_MORE }));

    expect(cards()).toHaveLength(CLAMPED_TOTAL);
  });
});

describe("FolderGrid expand motion", () => {
  interface FakeAnimation {
    element: Element;
    keyframes: Keyframe[];
    cancelled: boolean;
    finish: () => void;
  }
  let animations: FakeAnimation[];

  beforeEach(() => {
    animations = [];
    // jsdom has no Web Animations; each run finishes only when the test says so.
    Element.prototype.animate = function animate(this: Element, keyframes, options) {
      let resolve = () => {};
      let reject = (_reason: unknown) => {};
      const finished = new Promise<void>((onResolve, onReject) => {
        resolve = onResolve;
        reject = onReject;
      });
      const fake: FakeAnimation = {
        element: this,
        keyframes: keyframes as Keyframe[],
        cancelled: false,
        finish: resolve,
      };
      animations.push(fake);
      return {
        id: (options as KeyframeAnimationOptions).id,
        finished,
        cancel: () => {
          fake.cancelled = true;
          reject(new DOMException("Cancelled", "AbortError"));
        },
      } as unknown as Animation;
    };
    Element.prototype.getAnimations = () =>
      animations
        .filter((fake) => !fake.cancelled)
        .map(
          (fake) =>
            ({
              id: "clamped-grid",
              cancel: () => {
                fake.cancelled = true;
              },
            }) as unknown as Animation,
        );
  });

  afterEach(() => {
    delete (Element.prototype as Partial<Element>).animate;
    delete (Element.prototype as Partial<Element>).getAnimations;
    vi.useRealTimers();
  });

  const heightRuns = () => animations.filter((fake) => "height" in fake.keyframes[0]);
  const finishLatestHeight = () =>
    act(async () => {
      heightRuns().at(-1)?.finish();
      await Promise.resolve();
    });

  function renderExpanded() {
    renderWithQueryClient(
      <FolderGrid folders={makeFolders(CLAMPED_TOTAL)} onOpen={vi.fn<(path: string) => void>()} />,
    );
    fireEvent.click(screen.getByRole("button", { name: SHOW_MORE }));
  }

  it("grows the grid open and fades the revealed folders in", () => {
    renderExpanded();

    expect(cards()).toHaveLength(CLAMPED_TOTAL);
    expect(heightRuns()).toHaveLength(1);
    const faded = animations.filter((fake) => "opacity" in fake.keyframes[0]);
    expect(faded.map((fake) => fake.element)).toEqual([...cards()].slice(FOLDER_CLAMP_LIMIT));
    expect(faded[0].keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }]);
  });

  it("keeps the hidden folders on screen while the grid shrinks, then drops them", async () => {
    renderExpanded();
    await finishLatestHeight();

    fireEvent.click(screen.getByRole("button", { name: "Show fewer folders" }));

    // The button answers at once; the folders leave with the motion.
    expect(screen.getByRole("button", { name: SHOW_MORE })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(cards()).toHaveLength(CLAMPED_TOTAL);

    await finishLatestHeight();

    expect(cards()).toHaveLength(FOLDER_CLAMP_LIMIT);
  });

  it("still collapses in a tab that renders no frames", () => {
    vi.useFakeTimers();
    renderExpanded();
    fireEvent.click(screen.getByRole("button", { name: "Show fewer folders" }));
    expect(cards()).toHaveLength(CLAMPED_TOTAL);

    act(() => {
      vi.advanceTimersByTime(DURATION_MODERATE_MS + EXIT_FALLBACK_MS);
    });

    expect(cards()).toHaveLength(FOLDER_CLAMP_LIMIT);
  });

  it("turns back from a collapse without dropping the folders or the motion", () => {
    vi.useFakeTimers();
    renderExpanded();
    fireEvent.click(screen.getByRole("button", { name: "Show fewer folders" }));
    fireEvent.click(screen.getByRole("button", { name: SHOW_MORE }));

    const reopening = heightRuns().at(-1);
    expect(reopening?.cancelled).toBe(false);

    act(() => {
      vi.advanceTimersByTime(DURATION_MODERATE_MS + EXIT_FALLBACK_MS);
    });

    expect(cards()).toHaveLength(CLAMPED_TOTAL);
    expect(screen.getByRole("button", { name: "Show fewer folders" })).toBeInTheDocument();
  });
});
