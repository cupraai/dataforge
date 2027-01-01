import { renderWithThumbnails as render } from "@/test/renderWithThumbnails";
import { installThumbnailImages } from "@/test/thumbnailImages";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import * as captionStatus from "@/entities/asset/model/captionStatus";
import * as scrollRoot from "@/entities/asset/thumbnails/scrollRoot";
import { PICTURE_SIZE_DEFAULT } from "@/features/gallery/hooks/usePictureSize";
import { galleryLayoutFor } from "@/entities/folder/layout";
import {
  galleryColumnCount,
  galleryColumnWidth,
  largeCardHeight,
} from "@/features/gallery/lib/cardGeometry";
import { DEFAULT_CARD_OPTIONS } from "@/entities/preferences/cardOptions";
import { useSelectionStore } from "@/entities/asset/selectionStore";
import { useViewerStore } from "@/entities/navigation/viewerStore";
import { HOME_PATH } from "@/test/fixtures";
import type { GalleryItem } from "@/shared/types";
import { Gallery } from "./Gallery";
import type { getCardModifierClass } from "@/entities/asset/model/captionStatus";

// Not getCardCaptionDisplay: masonry reads that too, so it would count layout passes.
vi.mock("@/entities/asset/model/captionStatus", async (importOriginal) => {
  const actual = await importOriginal<typeof captionStatus>();
  return {
    ...actual,
    getCardModifierClass: vi.fn<typeof getCardModifierClass>(actual.getCardModifierClass),
  };
});

const cardRenderSpy = vi.mocked(captionStatus.getCardModifierClass);

const imageItem: GalleryItem = {
  file: {
    name: "sunset.png",
    path: `${HOME_PATH}\\sunset.png`,
    media_type: "image",
    width: 1920,
    height: 1080,
  },
  caption: {
    description: "Golden hour",
    has_description: true,
    has_caption_file: true,
    status: "text",
  },
  edit: { has_backup: false, has_watermarked_copy: false },
  review: {
    issue_fixes: [],
    rule_findings: [],
    has_issue_file: false,
    has_duplicate_file: false,
    quality_findings: [],
  },
  candidate: { has_candidate: false },
  model: {},
};

const videoItem: GalleryItem = {
  file: { name: "clip.mp4", path: `${HOME_PATH}\\clip.mp4`, media_type: "video" },
  caption: { description: null, has_description: false, has_caption_file: false, status: "none" },
  edit: { has_backup: false, has_watermarked_copy: false },
  review: {
    issue_fixes: [],
    rule_findings: [],
    has_issue_file: false,
    has_duplicate_file: false,
    quality_findings: [],
  },
  candidate: { has_candidate: false },
  model: {},
};

const CAPTION_LINES = DEFAULT_CARD_OPTIONS.captionLines;

const LARGE_ITEMS: GalleryItem[] = [
  {
    ...imageItem,
    file: {
      ...imageItem.file,
      name: "alpha.png",
      path: `${HOME_PATH}\\alpha.png`,
      width: 1600,
      height: 900,
    },
  },
  {
    ...imageItem,
    file: {
      ...imageItem.file,
      name: "bravo.png",
      path: `${HOME_PATH}\\bravo.png`,
      width: 900,
      height: 1600,
    },
  },
  {
    ...imageItem,
    file: {
      ...imageItem.file,
      name: "charlie.png",
      path: `${HOME_PATH}\\charlie.png`,
      width: 1200,
      height: 1200,
    },
  },
  {
    ...imageItem,
    file: {
      ...imageItem.file,
      name: "delta.png",
      path: `${HOME_PATH}\\delta.png`,
      width: 1600,
      height: 900,
    },
  },
];

/** Shadows test/setup.ts clientWidth. clientHeight stays 0, so masonry overscan is ~1920px. */
function stubClientWidth(width: number): void {
  Object.defineProperty(HTMLDivElement.prototype, "clientWidth", {
    configurable: true,
    get() {
      return width;
    },
  });
}

/**
 * Scrolls `.main` as a browser would. jsdom has no layout, so a gallery measured against the view
 * would seem to keep its place on screen and its scroll margin would follow the offset. Only the
 * two tops' difference counts, so moving the view's top down stands in for the gallery's going up.
 */
function scrollMain(main: HTMLElement, scrollTop: number): void {
  Object.defineProperty(main, "scrollTop", {
    value: scrollTop,
    writable: true,
    configurable: true,
  });
  main.getBoundingClientRect = () => ({ top: main.scrollTop }) as DOMRect;
  fireEvent.scroll(main);
}

function landscapes(count: number): GalleryItem[] {
  return Array.from({ length: count }, (_, index) => {
    const name = `landscape-${String(index).padStart(4, "0")}.png`;
    return {
      ...imageItem,
      file: { ...imageItem.file, name, path: `${HOME_PATH}\\${name}`, width: 1600, height: 900 },
    };
  });
}

/** Records every write to the view's offset, whether it assigns scrollTop or calls scrollTo. */
function recordScrollWrites(main: HTMLElement): unknown[] {
  const writes: unknown[] = [];
  let scrollTop = main.scrollTop;
  Object.defineProperty(main, "scrollTop", {
    configurable: true,
    get: () => scrollTop,
    set: (value: number) => {
      writes.push(value);
      scrollTop = value;
    },
  });
  main.scrollTo = (...args: unknown[]) => {
    writes.push(args);
  };
  return writes;
}

function captureResizeObservers() {
  const callbacks: ResizeObserverCallback[] = [];
  const original = window.ResizeObserver;

  class CapturingResizeObserver {
    constructor(callback: ResizeObserverCallback) {
      callbacks.push(callback);
    }
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }

  window.ResizeObserver = CapturingResizeObserver;

  return {
    fire: () => {
      for (const callback of [...callbacks]) callback([], {} as ResizeObserver);
    },
    restore: () => {
      window.ResizeObserver = original;
    },
  };
}

function expectMasonryGeometry(
  container: HTMLElement,
  items: GalleryItem[],
  width: number,
  captionLines: number = CAPTION_LINES,
): void {
  const layout = galleryLayoutFor("large");
  const columnCount = galleryColumnCount(width, PICTURE_SIZE_DEFAULT, layout.gap);
  const columnWidth = galleryColumnWidth(width, columnCount, layout.gap);
  const cells = [...container.querySelectorAll(".gallery-masonry-item")] as HTMLElement[];

  expect(cells.map((cell) => cell.querySelector(".card__title")?.textContent)).toEqual(
    items.map((item) => item.file.name),
  );

  const laneTops = Array.from({ length: columnCount }, () => 0);

  items.forEach((item, index) => {
    const cell = cells[index];
    let lane = 0;
    for (let candidate = 1; candidate < columnCount; candidate++) {
      if (laneTops[candidate] < laneTops[lane] - 0.5) lane = candidate;
    }
    const height = largeCardHeight(item, columnWidth, captionLines);

    expect(cell.dataset.lane).toBe(String(lane));
    expect(Number.parseFloat(cell.style.left)).toBeCloseTo(lane * (columnWidth + layout.gap));
    expect(Number.parseFloat(cell.style.top)).toBeCloseTo(laneTops[lane]);
    expect(Number.parseFloat(cell.style.width)).toBeCloseTo(columnWidth);
    expect(Number.parseFloat(cell.style.height)).toBeCloseTo(height);

    const media = Number.parseFloat(cell.style.getPropertyValue("--card-media-h"));
    const body = Number.parseFloat(cell.style.getPropertyValue("--card-body-h"));
    expect(media + body).toBeCloseTo(height);

    laneTops[lane] = laneTops[lane] + height + layout.gapY;
  });
}

describe("Gallery", () => {
  // Large mode needs a measured width, and jsdom measures zero.
  let clientWidth: PropertyDescriptor | undefined;

  beforeEach(() => {
    clientWidth = Object.getOwnPropertyDescriptor(HTMLDivElement.prototype, "clientWidth");
    stubClientWidth(1000);
  });

  afterEach(() => {
    if (clientWidth) {
      Object.defineProperty(HTMLDivElement.prototype, "clientWidth", clientWidth);
    }
  });

  it("mounts image previews and video placeholders for visible virtual rows", () => {
    const loads = installThumbnailImages();
    const { container } = render(
      <main className="main">
        <Gallery items={[imageItem, videoItem]} onSelect={vi.fn<(path: string) => void>()} />
      </main>,
    );

    expect(container.querySelectorAll(".card__media-placeholder")).toHaveLength(2);
    act(() => {
      loads.load(0);
      loads.load(1);
    });
    expect(container.querySelectorAll("img.card__img")).toHaveLength(2);
    expect(container.querySelector("video.card__video")).toBeNull();
  });

  it.each(["large", "small", "list"] as const)(
    "mounts moved and new %s cards and loads the new thumbnail without a scroll",
    (displayMode) => {
      const loads = installThumbnailImages();
      const items = landscapes(60);
      const moved = items[59];
      const added = {
        ...imageItem,
        file: { ...imageItem.file, name: "new-frame.png", path: `${HOME_PATH}\\new-frame.png` },
      };
      const gallery = (shown: GalleryItem[]) => (
        <main className="main">
          <Gallery
            items={shown}
            onSelect={vi.fn<(path: string) => void>()}
            displayMode={displayMode}
          />
        </main>
      );
      const { container, rerender } = render(gallery(items));
      // Settles what is on screen, so the new card waits on no earlier thumbnail.
      for (let index = 0; index < loads.images.length; index++) {
        act(() => {
          loads.load(index);
        });
      }
      const writes = recordScrollWrites(container.querySelector("main.main") as HTMLElement);

      // A caption edit sorts the last file first, and a new file arrives beside it.
      rerender(gallery([added, moved, ...items.slice(0, 59)]));

      expect(screen.getByRole("button", { name: `View ${moved.file.name}` })).toBeInTheDocument();
      const card = screen.getByRole("button", { name: `View ${added.file.name}` });
      const request = loads.images.findIndex((image) =>
        image.getAttribute("src")?.includes(encodeURIComponent(added.file.path)),
      );
      expect(request).toBeGreaterThanOrEqual(0);
      act(() => {
        loads.load(request);
      });
      expect(card.querySelector("img.card__img")).toBeInTheDocument();
      expect(writes).toEqual([]);
    },
  );

  it("renders only a window of a 2000-item gallery, also far down it", async () => {
    const { container } = render(
      <main className="main">
        <Gallery items={landscapes(2000)} onSelect={vi.fn<(path: string) => void>()} />
      </main>,
    );
    const cardCount = () => container.querySelectorAll(".card").length;
    expect(screen.getByRole("button", { name: "View landscape-0000.png" })).toBeInTheDocument();
    expect(cardCount()).toBeLessThan(100);

    scrollMain(container.querySelector("main.main") as HTMLElement, 15000);

    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "View landscape-0000.png" }),
      ).not.toBeInTheDocument(),
    );
    expect(cardCount()).toBeGreaterThan(0);
    expect(cardCount()).toBeLessThan(100);
  });

  it("toggles selection in selection mode instead of opening the item", () => {
    const onSelect = vi.fn<(path: string) => void>();
    act(() => {
      useSelectionStore.setState({ selectedPaths: new Set([imageItem.file.path]) });
    });

    render(
      <main className="main">
        <Gallery items={[imageItem, videoItem]} onSelect={onSelect} />
      </main>,
    );

    fireEvent.click(screen.getByRole("button", { name: `Deselect ${imageItem.file.name}` }));
    expect(useSelectionStore.getState().selectedPaths.has(imageItem.file.path)).toBe(false);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("re-renders only the card whose selection changed", () => {
    // Stable across renders, matching the memoized `openGalleryItem` in the app.
    const onSelect = vi.fn<(path: string) => void>();
    // Seed an off-grid selection so selectionMode stays true while toggling imageItem.
    act(() => {
      useSelectionStore.setState({ selectedPaths: new Set([`${HOME_PATH}\\other.png`]) });
    });

    render(
      <main className="main">
        <Gallery items={[imageItem, videoItem]} onSelect={onSelect} />
      </main>,
    );
    cardRenderSpy.mockClear();

    // Selecting one item must not re-render the other card.
    act(() => {
      useSelectionStore.getState().toggle(imageItem.file.path);
    });

    expect(cardRenderSpy.mock.calls.map(([item]) => item.file.path)).toEqual([imageItem.file.path]);
  });

  it("re-renders only the cards whose inspected state changed when paging items", () => {
    const onSelect = vi.fn<(path: string) => void>();
    act(() => {
      useViewerStore.getState().open(
        LARGE_ITEMS[0].file.path,
        LARGE_ITEMS.map((entry) => entry.file.path),
      );
    });

    render(
      <main className="main">
        <Gallery items={LARGE_ITEMS} onSelect={onSelect} displayMode="large" />
      </main>,
    );
    cardRenderSpy.mockClear();

    // Paging from alpha to bravo must not re-render charlie or delta.
    act(() => {
      useViewerStore.getState().setSelectedPath(LARGE_ITEMS[1].file.path);
    });

    expect(cardRenderSpy.mock.calls.map(([item]) => item.file.path)).toEqual([
      LARGE_ITEMS[0].file.path,
      LARGE_ITEMS[1].file.path,
    ]);
  });

  it("packs large cards into shortest-column masonry without row-height gaps", () => {
    const { container } = render(
      <main className="main">
        <Gallery
          items={LARGE_ITEMS}
          onSelect={vi.fn<(path: string) => void>()}
          displayMode="large"
        />
      </main>,
    );

    expectMasonryGeometry(container, LARGE_ITEMS, 1000);

    // At 1000px with pictureSize=268, 4 columns fit on row 1; test a 5th card stacking under the
    // shortest lane (lane 0 landscape, not lane 1 tall portrait).
    const cells = [...container.querySelectorAll(".gallery-masonry-item")] as HTMLElement[];
    expect(cells.map((cell) => cell.dataset.lane)).toEqual(["0", "1", "2", "3"]);
  });

  it("packs large cards without the caption when its lines are off", () => {
    const cardOptions = { ...DEFAULT_CARD_OPTIONS, captionLines: 0 as const };
    const { container } = render(
      <main className="main">
        <Gallery
          items={LARGE_ITEMS}
          onSelect={vi.fn<(path: string) => void>()}
          displayMode="large"
          cardOptions={cardOptions}
        />
      </main>,
    );

    expectMasonryGeometry(container, LARGE_ITEMS, 1000, 0);
    expect(container.querySelector(".card__description")).toBeNull();
  });

  it("re-lays out large cards from the new column width when the gallery resizes", () => {
    const observers = captureResizeObservers();

    try {
      const { container } = render(
        <main className="main">
          <Gallery
            items={LARGE_ITEMS}
            onSelect={vi.fn<(path: string) => void>()}
            displayMode="large"
          />
        </main>,
      );

      expectMasonryGeometry(container, LARGE_ITEMS, 1000);

      // Narrow enough to drop columns: nothing may survive from the old width.
      stubClientWidth(520);
      act(() => observers.fire());

      expectMasonryGeometry(container, LARGE_ITEMS, 520);

      const cells = [...container.querySelectorAll(".gallery-masonry-item")] as HTMLElement[];
      expect(cells.map((cell) => cell.dataset.lane)).toEqual(["0", "1", "0", "1"]);
    } finally {
      observers.restore();
    }
  });

  it("scrolls with the inspected card when a resize moves it", () => {
    const observers = captureResizeObservers();
    const inspected = LARGE_ITEMS[3];

    try {
      act(() => {
        useViewerStore.setState({ selectedPath: inspected.file.path });
      });
      const { container } = render(
        <main className="main">
          <Gallery
            items={LARGE_ITEMS}
            onSelect={vi.fn<(path: string) => void>()}
            displayMode="large"
          />
        </main>,
      );
      const main = container.querySelector("main.main") as HTMLElement;
      scrollMain(main, 300);
      const cardTop = () => {
        const title = [...container.querySelectorAll(".card__title")].find(
          (candidate) => candidate.textContent === inspected.file.name,
        )!;
        return Number.parseFloat((title.closest(".gallery-masonry-item") as HTMLElement).style.top);
      };
      const before = cardTop();

      // The docked inspector narrows the gallery from three columns to two.
      stubClientWidth(640);
      act(() => observers.fire());

      expect(cardTop()).not.toBe(before);
      expect(main.scrollTop).toBe(300 + cardTop() - before);
    } finally {
      observers.restore();
    }
  });

  it("scrolls back with the last inspected card when closing the inspector widens the gallery", () => {
    const observers = captureResizeObservers();
    const inspected = LARGE_ITEMS[3];
    const gallery = () => (
      <main className="main">
        <Gallery
          items={LARGE_ITEMS}
          onSelect={vi.fn<(path: string) => void>()}
          displayMode="large"
        />
      </main>
    );

    try {
      stubClientWidth(640);
      act(() => {
        useViewerStore.setState({ selectedPath: inspected.file.path });
      });
      const { container } = render(gallery());
      const main = container.querySelector("main.main") as HTMLElement;
      scrollMain(main, 600);
      const cardTop = () => {
        const title = [...container.querySelectorAll(".card__title")].find(
          (candidate) => candidate.textContent === inspected.file.name,
        )!;
        return Number.parseFloat((title.closest(".gallery-masonry-item") as HTMLElement).style.top);
      };
      const before = cardTop();

      // Closing clears the inspected path a commit before the gallery regains its width.
      act(() => {
        useViewerStore.setState({ selectedPath: null });
      });
      stubClientWidth(1000);
      act(() => observers.fire());

      expect(cardTop()).not.toBe(before);
      expect(main.scrollTop).toBe(600 + cardTop() - before);
    } finally {
      observers.restore();
    }
  });

  it("scrolls with the inspected small card when a resize moves it to a later row", () => {
    const observers = captureResizeObservers();

    try {
      act(() => {
        useViewerStore.setState({ selectedPath: videoItem.file.path });
      });
      const { container } = render(
        <main className="main">
          <Gallery
            items={[imageItem, videoItem]}
            onSelect={vi.fn<(path: string) => void>()}
            displayMode="small"
          />
        </main>,
      );
      const main = container.querySelector("main.main") as HTMLElement;
      scrollMain(main, 100);
      const secondTop = () =>
        Number.parseFloat(
          (container.querySelectorAll(".gallery-justified-item")[1] as HTMLElement).style.top,
        );
      const before = secondTop();

      stubClientWidth(220);
      act(() => observers.fire());

      const after = secondTop();
      expect(after).toBeGreaterThan(before);
      expect(main.scrollTop).toBe(100 + after - before);
    } finally {
      observers.restore();
    }
  });

  it("reflows the justified grid before the browser paints the resized gallery", () => {
    const observers = captureResizeObservers();
    const actEnvironment = Reflect.get(globalThis, "IS_REACT_ACT_ENVIRONMENT");

    try {
      const { container } = render(
        <main className="main">
          <Gallery
            items={[imageItem, videoItem]}
            onSelect={vi.fn<(path: string) => void>()}
            displayMode="small"
          />
        </main>,
      );
      const secondTop = () =>
        (container.querySelectorAll(".gallery-justified-item")[1] as HTMLElement).style.top;
      const before = secondTop();

      // As the browser runs it: no act() around the callback, nothing flushed afterwards.
      Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", false);
      stubClientWidth(220);
      observers.fire();

      expect(secondTop()).not.toBe(before);
    } finally {
      Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", actEnvironment);
      observers.restore();
    }
  });

  it("packs pictures-only tiles into justified equal-height rows", () => {
    const { container } = render(
      <main className="main">
        <Gallery
          items={[imageItem, videoItem]}
          onSelect={vi.fn<(path: string) => void>()}
          displayMode="small"
        />
      </main>,
    );

    const tiles = [...container.querySelectorAll(".gallery-justified-item")] as HTMLElement[];
    expect(tiles).toHaveLength(2);
    expect(tiles[0].style.top).toBe(tiles[1].style.top);
    expect(tiles[0].style.height).toBe(tiles[1].style.height);
  });

  it("puts one item per row in list mode", () => {
    const { container } = render(
      <main className="main">
        <Gallery
          items={[imageItem, videoItem]}
          onSelect={vi.fn<(path: string) => void>()}
          displayMode="list"
        />
      </main>,
    );

    expect(container.querySelectorAll(".gallery-row")).toHaveLength(2);
    // List mode swaps the card out for a row component entirely.
    expect(container.querySelectorAll(".gallery-list-row")).toHaveLength(2);
    expect(container.querySelector(".card")).toBeNull();
  });

  it("keeps selection working in list and small mode", () => {
    for (const displayMode of ["list", "small"] as const) {
      const onSelect = vi.fn<(path: string) => void>();
      act(() => {
        useSelectionStore.setState({ selectedPaths: new Set([imageItem.file.path]) });
      });

      const { unmount } = render(
        <main className="main">
          <Gallery items={[imageItem, videoItem]} onSelect={onSelect} displayMode={displayMode} />
        </main>,
      );

      fireEvent.click(screen.getByRole("button", { name: `Deselect ${imageItem.file.name}` }));
      expect(useSelectionStore.getState().selectedPaths.has(imageItem.file.path)).toBe(false);
      expect(onSelect).not.toHaveBeenCalled();

      unmount();
    }
  });

  it("shows a back-to-top button after scrolling the main container", () => {
    vi.spyOn(scrollRoot, "scrollContainerToTop").mockImplementation((element) => {
      element.scrollTop = 0;
      return () => {};
    });

    const { container } = render(
      <main className="main">
        <Gallery items={[imageItem, videoItem]} onSelect={vi.fn<(path: string) => void>()} />
      </main>,
    );

    const main = container.querySelector("main.main");
    if (!(main instanceof HTMLElement)) {
      throw new Error("Expected main scroll container");
    }

    Object.defineProperty(main, "scrollTop", {
      value: 0,
      writable: true,
      configurable: true,
    });
    const button = screen.getByRole("button", { name: "Back to top" });
    expect(button).not.toHaveClass("gallery-back-to-top--visible");

    Object.defineProperty(main, "scrollTop", {
      value: 500,
      writable: true,
      configurable: true,
    });
    fireEvent.scroll(main);

    expect(button).toHaveClass("gallery-back-to-top--visible");

    fireEvent.click(button);

    expect(main.scrollTop).toBe(0);
  });
});
