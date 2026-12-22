import { renderWithThumbnails as render } from "@/test/renderWithThumbnails";
import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";
import { HOME_PATH } from "@/test/fixtures";
import type { GalleryItem } from "@/shared/types";
import { GalleryListRow } from "./GalleryListRow";

const captionedItem: GalleryItem = {
  name: "sunset.png",
  path: `${HOME_PATH}\\sunset.png`,
  description: "Golden hour over the harbour",
  has_description: true,
  has_caption_file: true,
  issue_fixes: [],
  rule_findings: [],
  has_issue_file: false,
  has_duplicate_file: false,
  quality_findings: [],
  has_backup: false,
  has_candidate: false,
  has_watermarked_copy: false,
  caption_status: "text",
  media_type: "image",
  width: 1920,
  height: 1080,
  size: 2_516_582,
  modified_at: "2026-06-19T12:00:00.000Z",
};

const uncaptionedVideo: GalleryItem = {
  ...captionedItem,
  name: "clip.mp4",
  path: `${HOME_PATH}\\clip.mp4`,
  description: null,
  has_description: false,
  has_caption_file: false,
  caption_status: "none",
  media_type: "video",
};

async function tooltipOf(icon: Element | null | undefined): Promise<string | null> {
  fireEvent.mouseEnter(icon!.parentElement!);
  const text = (await screen.findByRole("tooltip")).textContent;
  fireEvent.mouseLeave(icon!.parentElement!);
  return text;
}

describe("GalleryListRow", () => {
  it("shows the caption preview text by default, or muted Captioned when preview is off", () => {
    const { rerender } = render(
      <GalleryListRow item={captionedItem} onSelect={vi.fn<(path: string) => void>()} />,
    );

    const preview = screen.getByText("Golden hour over the harbour");
    expect(preview).toHaveClass("gallery-list-row__caption");

    rerender(
      <GalleryListRow
        item={captionedItem}
        onSelect={vi.fn<(path: string) => void>()}
        captionPreview={false}
      />,
    );

    expect(screen.queryByText("Golden hour over the harbour")).toBeNull();
    expect(screen.getByText("Captioned")).toHaveClass("gallery-list-row__caption--none");
  });

  it("shows No caption for a file without a caption", () => {
    render(
      <GalleryListRow
        item={uncaptionedVideo}
        onSelect={vi.fn<(path: string) => void>()}
        captionPreview
      />,
    );

    expect(screen.getByText("No caption")).toHaveClass("gallery-list-row__caption--none");
  });

  it("never starts a native drag of the row", () => {
    render(<GalleryListRow item={captionedItem} onSelect={vi.fn<(path: string) => void>()} />);

    expect(fireEvent.dragStart(screen.getByRole("button", { name: /^View / }))).toBe(false);
  });

  it("shows dimensions, caption length, file size, and short modified date", () => {
    const { container } = render(
      <GalleryListRow item={captionedItem} onSelect={vi.fn<(path: string) => void>()} />,
    );

    expect(container.querySelector(".gallery-list-row__meta-item--c1")?.textContent).toBe(
      "1920 × 1080",
    );
    expect(container.querySelector(".gallery-list-row__meta-item--c2")?.textContent).toBe(
      String(captionedItem.description!.length),
    );
    expect(container.querySelector(".gallery-list-row__meta-item--c3")?.textContent).toBe("2.4 MB");
    expect(container.querySelector(".gallery-list-row__meta-item--c4")?.textContent).not.toBe("");
  });

  it("keeps all four numeric columns even when a file lacks metadata", () => {
    const { container } = render(
      <GalleryListRow
        item={{
          ...captionedItem,
          description: null,
          width: null,
          height: null,
          size: null,
          modified_at: null,
        }}
        onSelect={vi.fn<(path: string) => void>()}
      />,
    );

    const cells = [...container.querySelectorAll(".gallery-list-row__meta-item")];
    expect(cells).toHaveLength(4);
    expect(cells.map((cell) => cell.textContent)).toEqual(["", "–", "", ""]);
  });

  it("falls back to duration when dimensions are absent (such as audio)", () => {
    const { container } = render(
      <GalleryListRow
        item={{
          ...uncaptionedVideo,
          media_type: "audio",
          width: null,
          height: null,
          duration: 5.4,
        }}
        onSelect={vi.fn<(path: string) => void>()}
      />,
    );

    expect(container.querySelector(".gallery-list-row__meta-item--c1")?.textContent).toBe("5 s");
  });

  it("keeps the marker column for an item with no markers", () => {
    const { container } = render(
      <GalleryListRow item={captionedItem} onSelect={vi.fn<(path: string) => void>()} />,
    );

    const markers = container.querySelector(".gallery-list-row__markers");
    expect(markers).toBeInTheDocument();
    expect(markers?.children).toHaveLength(0);
  });

  it("reduces badges to icon markers that keep their label as a tooltip", async () => {
    const { container } = render(
      <GalleryListRow
        item={{ ...uncaptionedVideo, has_issue_file: true, has_duplicate_file: true }}
        onSelect={vi.fn<(path: string) => void>()}
      />,
    );

    const markers = [...container.querySelectorAll(".gallery-list-row__marker")];
    expect([await tooltipOf(markers[0]), await tooltipOf(markers[1])]).toEqual([
      "Caption issue",
      "Duplicate",
    ]);
  });

  it("marks a candidate", async () => {
    const { container } = render(
      <GalleryListRow
        item={{ ...captionedItem, has_candidate: true }}
        onSelect={vi.fn<(path: string) => void>()}
      />,
    );

    const markers = [...container.querySelectorAll(".gallery-list-row__marker")];
    expect(markers).toHaveLength(1);
    expect(await tooltipOf(markers[0])).toBe("Candidate");
    expect(markers[0]).toHaveClass("gallery-list-row__marker--candidate");
  });

  it("marks an edited file so a stored original is visible without opening it", async () => {
    const { container } = render(
      <GalleryListRow
        item={{ ...captionedItem, has_backup: true }}
        onSelect={vi.fn<(path: string) => void>()}
      />,
    );

    const markers = [...container.querySelectorAll(".gallery-list-row__marker")];
    expect(markers).toHaveLength(1);
    expect(await tooltipOf(markers[0])).toBe("Edited");
    expect(markers[0]).toHaveClass("gallery-list-row__marker--edited");
  });

  it("opens the item when not selecting", () => {
    const onSelect = vi.fn<(path: string) => void>();
    render(<GalleryListRow item={captionedItem} onSelect={onSelect} />);

    fireEvent.click(screen.getByRole("button", { name: `View ${captionedItem.name}` }));
    expect(onSelect).toHaveBeenCalledWith(captionedItem.path);
  });

  it("toggles selection directly from its checkbox or from clicking the row in selection mode", () => {
    const onSelect = vi.fn<(path: string) => void>();
    const onToggleSelect = vi.fn<(path: string) => void>();
    const { rerender } = render(
      <GalleryListRow item={captionedItem} onSelect={onSelect} onToggleSelect={onToggleSelect} />,
    );

    fireEvent.click(screen.getByRole("checkbox", { name: `Select ${captionedItem.name}` }));
    expect(onToggleSelect).toHaveBeenCalledWith(captionedItem.path);
    expect(onSelect).not.toHaveBeenCalled();

    rerender(
      <GalleryListRow
        item={captionedItem}
        onSelect={onSelect}
        selectionMode
        onToggleSelect={onToggleSelect}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: `Select ${captionedItem.name}` }));
    expect(onToggleSelect).toHaveBeenCalledTimes(2);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("selects on Ctrl+click without opening the item", () => {
    const onSelect = vi.fn<(path: string) => void>();
    const onToggleSelect = vi.fn<(path: string) => void>();
    render(
      <GalleryListRow
        item={captionedItem}
        onSelect={onSelect}
        onToggleSelect={onToggleSelect}
        onExtendSelect={vi.fn<(path: string) => void>()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: `View ${captionedItem.name}` }), {
      ctrlKey: true,
    });

    expect(onToggleSelect).toHaveBeenCalledWith(captionedItem.path);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("extends the selection on Shift+click", () => {
    const onSelect = vi.fn<(path: string) => void>();
    const onToggleSelect = vi.fn<(path: string) => void>();
    const onExtendSelect = vi.fn<(path: string) => void>();
    render(
      <GalleryListRow
        item={captionedItem}
        onSelect={onSelect}
        onToggleSelect={onToggleSelect}
        onExtendSelect={onExtendSelect}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: `View ${captionedItem.name}` }), {
      shiftKey: true,
    });

    expect(onExtendSelect).toHaveBeenCalledWith(captionedItem.path);
    expect(onToggleSelect).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("falls back to opening when no selection handler is wired", () => {
    const onSelect = vi.fn<(path: string) => void>();
    render(<GalleryListRow item={captionedItem} onSelect={onSelect} />);

    fireEvent.click(screen.getByRole("button", { name: `View ${captionedItem.name}` }), {
      ctrlKey: true,
    });

    expect(onSelect).toHaveBeenCalledWith(captionedItem.path);
  });

  it("marks a selected row for assistive tech and styling", () => {
    const { container } = render(
      <GalleryListRow
        item={captionedItem}
        onSelect={vi.fn<(path: string) => void>()}
        selectionMode
        selected
      />,
    );

    const row = screen.getByRole("button", { name: `Deselect ${captionedItem.name}` });
    expect(row).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("checkbox", { name: `Select ${captionedItem.name}` })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(container.querySelector(".gallery-list-row--selected")).toBeInTheDocument();
  });
});
