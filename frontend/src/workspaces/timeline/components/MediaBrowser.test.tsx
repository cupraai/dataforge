import { useState, type ComponentProps } from "react";
import { createEvent, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { MediaView } from "@/workspaces/timeline/hooks/useEditorLayout";
import { draggedSources, SOURCE_DRAG_TYPE } from "@/workspaces/timeline/lib/sourceDrag";
import type { GalleryItem } from "@/shared/types";
import { makeItem } from "@/test/galleryItemDialog";
import { installMockBackend } from "@/test/mockBackend";
import { renderWithProviders } from "@/test/renderWithProviders";
import { MediaBrowser } from "./MediaBrowser";

const ITEMS = [
  makeItem("beach.mp4", { file: { media_type: "video", duration: 65 } }),
  makeItem("sunset.jpg"),
  makeItem("tone.wav", { file: { media_type: "audio", duration: 2 } }),
  makeItem("notes.txt"),
];
const [BEACH, SUNSET, TONE] = ITEMS;

/** Holds the view and the picks the way the editor does, so changing them shows. */
function Harness(props: Partial<ComponentProps<typeof MediaBrowser>>) {
  const [view, setView] = useState<MediaView>("grid");
  const [picks, setPicks] = useState<string[]>([]);
  return (
    <MediaBrowser
      items={ITEMS}
      uses={new Map([[BEACH.file.path, 2]])}
      view={view}
      onView={setView}
      picks={picks}
      onPicks={setPicks}
      onOpen={vi.fn<(item: GalleryItem) => void>()}
      onAdd={vi.fn<(paths: readonly string[], insert: boolean) => void>()}
      {...props}
    />
  );
}

function renderBrowser(props: Partial<ComponentProps<typeof MediaBrowser>> = {}) {
  const onOpen = vi.fn<(item: GalleryItem) => void>();
  const onAdd = vi.fn<(paths: readonly string[], insert: boolean) => void>();
  const { container } = renderWithProviders(<Harness onOpen={onOpen} onAdd={onAdd} {...props} />);
  return { onOpen, onAdd, container, user: userEvent.setup() };
}

const files = () => within(screen.getByRole("list")).getAllByRole("button");
const file = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name}`) });

describe("MediaBrowser", () => {
  beforeEach(() => {
    installMockBackend();
  });

  it("lists the editor's media with counts, filtered by kind, by name and by use", async () => {
    const { user } = renderBrowser();
    expect(files()).toHaveLength(3);
    expect(screen.getByRole("radio", { name: /^All\s*3$/ })).toBeChecked();

    await user.click(screen.getByRole("radio", { name: /^Audio\s*1$/ }));
    expect(files()).toEqual([file("tone.wav")]);
    await user.click(screen.getByRole("radio", { name: /^All\s*3$/ }));
    await user.click(screen.getByRole("button", { name: "Only files not on the timeline" }));
    expect(files()).toEqual([file("sunset.jpg"), file("tone.wav")]);

    await user.type(screen.getByRole("searchbox", { name: "Search media" }), "zzz");
    expect(screen.getByText("No files match")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Show all" }));
    expect(files()).toHaveLength(3);
  });

  it("marks files already on the timeline and switches between tiles and a list", async () => {
    const { user } = renderBrowser();
    const beach = screen.getByRole("button", { name: "beach.mp4, on the timeline" });
    expect(within(beach).getByText("2")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Show as a list" }));
    expect(within(file("sunset.jpg")).getByText("Still")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show as tiles" })).toBeInTheDocument();
  });

  it("shows a file on a click, and adds it on a double-click or Shift+Enter", async () => {
    const { user, onOpen, onAdd } = renderBrowser();

    await user.click(file("sunset.jpg"));
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(SUNSET);
    expect(onAdd).not.toHaveBeenCalled();
    await user.keyboard("{Shift>}{Enter}{/Shift}");
    expect(onAdd).toHaveBeenLastCalledWith([SUNSET.file.path], false);
    await user.dblClick(file("beach.mp4"));
    expect(onAdd).toHaveBeenLastCalledWith([BEACH.file.path], false);
  });

  it("adds or inserts what is picked, in the order it was picked", async () => {
    const { user, onAdd, onOpen } = renderBrowser();
    expect(screen.getByRole("button", { name: "Insert" })).toBeDisabled();

    await user.click(file("tone.wav"));
    await user.click(screen.getByRole("button", { name: "Insert" }));
    expect(onAdd).toHaveBeenLastCalledWith([TONE.file.path], true);

    onOpen.mockClear();
    await user.keyboard("{Control>}");
    await user.click(file("beach.mp4"));
    await user.keyboard("{/Control}");
    // Picking more than one leaves the monitor alone.
    expect(onOpen).not.toHaveBeenCalled();
    expect(file("beach.mp4")).toHaveAccessibleName("beach.mp4, number 2, on the timeline");
    await user.click(screen.getByRole("button", { name: "Add 2 in order" }));
    expect(onAdd).toHaveBeenLastCalledWith([TONE.file.path, BEACH.file.path], false);
  });

  it("picks everything between two files with Shift, in the direction of the click", async () => {
    const { user, onAdd } = renderBrowser();

    await user.click(file("tone.wav"));
    await user.keyboard("{Shift>}");
    await user.click(file("beach.mp4"));
    await user.keyboard("{/Shift}");
    await user.click(screen.getByRole("button", { name: "Add 3 in order" }));

    expect(onAdd).toHaveBeenLastCalledWith(
      [TONE.file.path, SUNSET.file.path, BEACH.file.path],
      false,
    );
  });

  it("drags every picked file at once, or just the one that is not picked", async () => {
    const { user } = renderBrowser();
    const drag = (name: string) => {
      const row = file(name).closest("li")!;
      const setData = vi.fn<(format: string, data: string) => void>();
      const dataTransfer = {
        setData,
        effectAllowed: "",
        setDragImage: vi.fn<DataTransfer["setDragImage"]>(),
      };
      fireEvent(row, createEvent.dragStart(row, { dataTransfer }));
      return setData;
    };
    await user.click(file("tone.wav"));
    await user.keyboard("{Control>}");
    await user.click(file("beach.mp4"));
    await user.keyboard("{/Control}");

    expect(drag("beach.mp4")).toHaveBeenCalledWith(
      SOURCE_DRAG_TYPE,
      JSON.stringify([TONE.file.path, BEACH.file.path]),
    );
    // The timeline reads the kinds and lengths while the pointer is still on its way.
    expect(draggedSources()).toEqual([
      { path: TONE.file.path, kind: "audio", duration: 2 },
      { path: BEACH.file.path, kind: "video", duration: 65 },
    ]);
    expect(drag("sunset.jpg")).toHaveBeenCalledWith(
      SOURCE_DRAG_TYPE,
      JSON.stringify([SUNSET.file.path]),
    );
  });

  it("says when a folder has nothing the editor can use", () => {
    renderBrowser({ items: [makeItem("notes.txt")] });
    expect(screen.getByText(/This folder has no M4V, MOV, MP4 videos/)).toBeInTheDocument();
  });
});
