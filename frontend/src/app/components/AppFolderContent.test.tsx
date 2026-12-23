import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { ThumbnailProvider } from "@/features/gallery/context/ThumbnailProvider";
import { iconSearch } from "@/shared/icons";
import type { GalleryDisplayMode, GalleryItem, Subfolder } from "@/shared/types";
import { homeFolder } from "@/test/fixtures";
import { withGallerySelection } from "@/test/gallerySelection";
import { renderWithQueryClient } from "@/test/queryClient";
import { AppFolderContent } from "./AppFolderContent";
import { installMockBackend } from "@/test/mockBackend";

function renderContent(
  displayMode: GalleryDisplayMode,
  options: {
    items?: GalleryItem[];
    filteredItems?: GalleryItem[];
    subfolders?: Subfolder[];
    showFolderOverview?: boolean;
    onResetFilters?: () => void;
    onCreateFolder?: () => void;
  } = {},
) {
  const items = options.items ?? homeFolder.items;
  const filteredItems = options.filteredItems ?? items;
  const subfolders = options.subfolders ?? [];
  return renderWithQueryClient(
    withGallerySelection(
      <ThumbnailProvider>
        <main className="main">
          <AppFolderContent
            error={null}
            loading={false}
            folder={homeFolder}
            subfolders={subfolders}
            filteredSubfolders={subfolders}
            onNavigate={vi.fn<(path: string) => void>()}
            onCreateFolder={options.onCreateFolder}
            onResetFilters={options.onResetFilters}
            items={items}
            filteredItems={filteredItems}
            filterEmptyState={{
              icon: iconSearch,
              title: "No files match",
              description: "Try clearing a filter.",
              variant: "muted",
            }}
            onOpenGalleryItem={vi.fn<(path: string) => void>()}
            displayMode={displayMode}
            showFolderOverview={options.showFolderOverview}
            fileDrop={{
              enabled: false,
              active: false,
              folderLabel: "",
              onDragEnter: vi.fn<(event: React.DragEvent) => void>(),
              onDragOver: vi.fn<(event: React.DragEvent) => void>(),
              onDragLeave: vi.fn<(event: React.DragEvent) => void>(),
              onDrop: vi.fn<(event: React.DragEvent) => void>(),
            }}
          />
        </main>
      </ThumbnailProvider>,
    ),
  );
}

beforeEach(() => {
  installMockBackend();
});

describe("AppFolderContent", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("renders list column headings directly above list rows", () => {
    const { container } = renderContent("list");

    const section = container.querySelector<HTMLElement>(".gallery-section");
    const headings = section?.querySelector(".gallery-list-header");
    expect(headings).toHaveTextContent(
      /Name.*Caption.*Characters.*Dimensions.*File size.*Modified/,
    );
    expect(section?.querySelectorAll(".gallery-list-row")).toHaveLength(homeFolder.items.length);
  });

  it("omits list column headings in card and pictures-only views", () => {
    const { container } = renderContent("small");

    expect(container.querySelector(".gallery-list-header")).toBeNull();
  });

  it("renders the picture-first folder overview for folders-only directories without tooltips", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const onCreateFolder = vi.fn<() => void>();
    renderContent("large", {
      items: [],
      filteredItems: [],
      subfolders: homeFolder.subfolders,
      showFolderOverview: true,
      onCreateFolder,
    });

    expect(screen.getByRole("heading", { name: "2 folders" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /New folder/ })).toBeInTheDocument();
    const vacation = screen.getByRole("button", { name: /Vacation/ });
    expect(vacation).toBeInTheDocument();

    await user.hover(vacation);
    await act(() => vi.advanceTimersByTimeAsync(450));
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("offers Reset filters when filters hide every file", async () => {
    const user = userEvent.setup();
    const onResetFilters = vi.fn<() => void>();
    renderContent("large", {
      items: homeFolder.items,
      filteredItems: [],
      onResetFilters,
    });

    expect(screen.getByText("No files match")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Reset filters" }));
    expect(onResetFilters).toHaveBeenCalledOnce();
  });
});
