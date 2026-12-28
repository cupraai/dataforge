import { renderWithThumbnails as render } from "@/test/renderWithThumbnails";
import { StrictMode, type ComponentProps } from "react";
import { act, createEvent, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vite-plus/test";
import { galleryItemMediaUrl } from "@/entities/asset/model/thumbnail";
import { HOME_PATH } from "@/test/fixtures";
import { installThumbnailImages } from "@/test/thumbnailImages";
import * as scrollRoot from "@/entities/asset/thumbnails/scrollRoot";
import type { GalleryCardAction, GalleryItem } from "@/shared/types";
import { GalleryCard } from "./GalleryCard";

const captionedItem: GalleryItem = {
  file: {
    name: "sunset.png",
    path: `${HOME_PATH}\\sunset.png`,
    media_type: "image",
    width: 1920,
    height: 1080,
    size: 2_516_582,
    modified_at: "2026-06-19T12:00:00.000Z",
  },
  caption: {
    description: "Golden hour over the harbour",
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

const uncaptionedItem: GalleryItem = {
  ...captionedItem,
  file: {
    ...captionedItem.file,
    name: "clip.mp4",
    path: `${HOME_PATH}\\clip.mp4`,
    media_type: "video",
  },
  caption: {
    ...captionedItem.caption,
    description: null,
    has_description: false,
    has_caption_file: false,
    status: "none",
  },
};

describe("GalleryCard", () => {
  it("shows the caption text", () => {
    render(<GalleryCard item={captionedItem} onSelect={vi.fn<(path: string) => void>()} />);

    expect(screen.getByText("Golden hour over the harbour")).toBeInTheDocument();
  });

  it("shows only the description of an Ideogram JSON caption", () => {
    const item: GalleryItem = {
      ...captionedItem,
      caption: {
        ...captionedItem.caption,
        description:
          '{"high_level_description": "Golden hour over the harbour", ' +
          '"compositional_deconstruction": {"background": "", "elements": []}}',
      },
    };
    const { container } = render(
      <GalleryCard item={item} onSelect={vi.fn<(path: string) => void>()} />,
    );

    expect(container.querySelector(".card__description")).toHaveTextContent(
      /^Golden hour over the harbour$/,
    );
  });

  it("clamps the caption to the configured line count", () => {
    render(
      <GalleryCard
        item={captionedItem}
        onSelect={vi.fn<(path: string) => void>()}
        captionLines={6}
      />,
    );

    expect(
      screen
        .getByText("Golden hour over the harbour")
        .style.getPropertyValue("--card-caption-lines"),
    ).toBe("6");
  });

  it("hides the caption when its line count is off, without a status pill", () => {
    const { container } = render(
      <GalleryCard
        item={captionedItem}
        onSelect={vi.fn<(path: string) => void>()}
        captionLines={0}
      />,
    );

    expect(screen.queryByText("Golden hour over the harbour")).toBeNull();
    expect(container.querySelector(".card__caption-status")).toBeNull();
  });

  it("hides the status pill too when captions are off, keeping the seam", () => {
    const empty = {
      ...uncaptionedItem,
      caption: { ...uncaptionedItem.caption, has_caption_file: true, status: "empty" as const },
    };
    const { container, rerender } = render(
      <GalleryCard
        item={uncaptionedItem}
        onSelect={vi.fn<(path: string) => void>()}
        captionLines={0}
      />,
    );

    expect(container.querySelector(".card__caption-status")).toBeNull();

    rerender(
      <GalleryCard item={empty} onSelect={vi.fn<(path: string) => void>()} captionLines={0} />,
    );
    expect(container.querySelector(".card__caption-status")).toBeNull();
    expect(container.querySelector(".card")).toHaveClass("card--partial");
  });

  it("keeps the badges and media tag over the media when captions are off", () => {
    const item: GalleryItem = {
      ...uncaptionedItem,
      candidate: { has_candidate: true },
      review: {
        ...uncaptionedItem.review,
        has_issue_file: true,
        has_duplicate_file: true,
        quality_findings: [],
      },
    };
    const { container } = render(
      <GalleryCard
        badges="full"
        item={item}
        onSelect={vi.fn<(path: string) => void>()}
        captionLines={0}
      />,
    );

    const media = container.querySelector(".card__media");
    expect(media?.querySelector(".card__tag")).toHaveTextContent("Video");
    expect(media?.querySelector(".card__badge--issue")).toBeInTheDocument();
    expect(media?.querySelector(".card__badge--candidate")).toBeInTheDocument();
    expect(media?.querySelector(".card__badge--duplicate")).toBeInTheDocument();
  });

  it("adds the aspect ratio beside the megapixels when asked", () => {
    const { container } = render(
      <GalleryCard
        item={captionedItem}
        onSelect={vi.fn<(path: string) => void>()}
        showAspectRatio
      />,
    );

    expect(container.querySelector(".card__meta")).toHaveTextContent("16:9 · 2.1 MP");
  });

  it("hides the megapixels when asked, keeping the aspect ratio", () => {
    const { container, rerender } = render(
      <GalleryCard
        item={captionedItem}
        onSelect={vi.fn<(path: string) => void>()}
        showMegapixels={false}
      />,
    );

    expect(container.querySelector(".card__meta")).toBeNull();

    rerender(
      <GalleryCard
        item={captionedItem}
        onSelect={vi.fn<(path: string) => void>()}
        showMegapixels={false}
        showAspectRatio
      />,
    );
    expect(container.querySelector(".card__meta")).toHaveTextContent(/^16:9$/);
  });

  it("never starts a native drag of the card", () => {
    render(<GalleryCard item={captionedItem} onSelect={vi.fn<(path: string) => void>()} />);

    expect(fireEvent.dragStart(screen.getByRole("button", { name: "View sunset.png" }))).toBe(
      false,
    );
  });

  it("falls back to the caption status when there is no caption", () => {
    const { container } = render(
      <GalleryCard item={uncaptionedItem} onSelect={vi.fn<(path: string) => void>()} />,
    );

    expect(screen.getByText("No caption")).toBeInTheDocument();
    expect(
      container.querySelector(".card__caption-status .lucide-message-square-dashed"),
    ).not.toBeNull();
  });

  it("carries the display mode as a modifier so small cards can tighten", () => {
    const { container } = render(
      <GalleryCard
        item={captionedItem}
        onSelect={vi.fn<(path: string) => void>()}
        displayMode="small"
      />,
    );

    expect(container.querySelector(".card--small")).toBeInTheDocument();
  });

  it.each(["small", "large"] as const)(
    "renders crisp media without a blurred backdrop on %s cards",
    (displayMode) => {
      vi.spyOn(scrollRoot, "getGalleryMediaZones").mockReturnValue({
        shouldLoad: true,
        shouldKeep: true,
        priority: "visible",
      });
      const loads = installThumbnailImages();
      const { container } = render(
        <GalleryCard
          item={captionedItem}
          onSelect={vi.fn<(path: string) => void>()}
          displayMode={displayMode}
        />,
      );
      act(() => {
        loads.load();
      });
      expect(container.querySelector("img.card__img")).not.toBeNull();
      expect(container.querySelectorAll(".card__backdrop")).toHaveLength(0);
    },
  );

  it("pins state badges over the thumbnail in full badge mode", () => {
    const { container } = render(
      <GalleryCard
        badges="full"
        item={{ ...uncaptionedItem, review: { ...uncaptionedItem.review, has_issue_file: true } }}
        onSelect={vi.fn<(path: string) => void>()}
      />,
    );

    expect(
      container.querySelector(".card__media .card__marks--on-pic .card__badge"),
    ).toBeInTheDocument();
  });

  it("badges a file that has a candidate", () => {
    const { container } = render(
      <GalleryCard
        badges="full"
        item={{ ...captionedItem, candidate: { has_candidate: true } }}
        onSelect={vi.fn<(path: string) => void>()}
      />,
    );

    const badge = container.querySelector(".card__badge--candidate");
    expect(badge).toBeInTheDocument();
    expect(badge).toHaveTextContent("Candidate");
  });

  it("badges a file with a watermarked copy in the state marks", () => {
    const { container } = render(
      <GalleryCard
        badges="full"
        item={{
          ...captionedItem,
          edit: { ...captionedItem.edit, has_backup: true, has_watermarked_copy: true },
        }}
        onSelect={vi.fn<(path: string) => void>()}
      />,
    );

    const marks = container.querySelector(".card__marks--on-pic");
    expect(marks?.lastElementChild).toHaveClass("card__badge--watermarked");
    expect(marks?.lastElementChild).toHaveTextContent("Watermarked");
  });

  it("orders issue before candidate in the state marks", () => {
    const { container } = render(
      <GalleryCard
        badges="full"
        item={{
          ...captionedItem,
          review: { ...captionedItem.review, has_issue_file: true },
          candidate: { ...captionedItem.candidate, has_candidate: true },
        }}
        onSelect={vi.fn<(path: string) => void>()}
      />,
    );

    const marks = container.querySelector(".card__marks--on-pic");
    expect(marks).toBeInTheDocument();
    expect(
      Array.from(marks!.children, (badge) => badge.classList.contains("card__badge--issue")),
    ).toEqual([true, false]);
    expect(marks?.lastElementChild).toHaveClass("card__badge--candidate");
  });

  it.each([
    ["issue", { review: { ...uncaptionedItem.review, has_issue_file: true } }],
    ["candidate", { candidate: { has_candidate: true } }],
  ])("shows a lone %s mark on the picture", (variant, flags) => {
    const { container } = render(
      <GalleryCard
        badges="full"
        item={{ ...captionedItem, ...flags }}
        onSelect={vi.fn<(path: string) => void>()}
      />,
    );

    const marks = container.querySelector(".card__marks--on-pic");
    expect(marks?.children).toHaveLength(1);
    expect(marks?.firstElementChild).toHaveClass(`card__badge--${variant}`);
  });

  // Amber for both: red stays with what failed or cannot be undone.
  it.each(["warning", "error"] as const)("badges a %s quality finding alike", (severity) => {
    const { container } = render(
      <GalleryCard
        badges="full"
        item={{
          ...captionedItem,
          review: {
            ...captionedItem.review,
            quality_findings: [{ check: "noise", severity, message: "Noisy." }],
          },
        }}
        onSelect={vi.fn<(path: string) => void>()}
      />,
    );

    const marks = container.querySelector(".card__marks--on-pic");
    expect(marks?.children).toHaveLength(1);
    expect(marks?.firstElementChild).toHaveClass("card__badge--quality");
  });

  it("places the duplicate mark after caption issues", () => {
    const { container } = render(
      <GalleryCard
        badges="full"
        item={{
          ...captionedItem,
          review: { ...captionedItem.review, has_issue_file: true, has_duplicate_file: true },
        }}
        onSelect={vi.fn<(path: string) => void>()}
      />,
    );

    const marks = container.querySelector(".card__marks--on-pic");
    expect(marks?.children).toHaveLength(2);
    expect(marks?.lastElementChild).toHaveClass("card__badge--duplicate");
  });

  it.each(["large", "small"] as const)(
    "badges an edited file on %s cards alongside its media tag",
    (displayMode) => {
      const { container, rerender } = render(
        <GalleryCard
          item={{
            ...uncaptionedItem,
            edit: { ...uncaptionedItem.edit, has_backup: true },
            review: { ...uncaptionedItem.review, has_issue_file: true },
          }}
          onSelect={vi.fn<(path: string) => void>()}
          displayMode={displayMode}
        />,
      );

      expect(container.querySelector(".card__tag")).toHaveTextContent("Video");
      const edited = container.querySelector(".card__badge--edited");
      expect(edited).toBeInTheDocument();
      expect(edited?.querySelector(".lucide-pencil")).not.toBeNull();

      rerender(
        <GalleryCard
          item={captionedItem}
          onSelect={vi.fn<(path: string) => void>()}
          displayMode={displayMode}
        />,
      );
      expect(container.querySelector(".card__badge--edited")).toBeNull();
    },
  );

  it("labels a video tag with the clip length when it is known", () => {
    const { container, rerender } = render(
      <GalleryCard
        item={{ ...uncaptionedItem, file: { ...uncaptionedItem.file, duration: 12.4 } }}
        onSelect={vi.fn<(path: string) => void>()}
      />,
    );

    expect(container.querySelector(".card__tag")).toHaveTextContent("12.4 s");

    rerender(
      <GalleryCard
        item={{ ...uncaptionedItem, file: { ...uncaptionedItem.file, duration: null } }}
        onSelect={vi.fn<(path: string) => void>()}
      />,
    );

    expect(container.querySelector(".card__tag")).toHaveTextContent("Video");
  });

  it("tags audio with its length, and never as a video", () => {
    const audio: GalleryItem = {
      ...uncaptionedItem,
      file: {
        ...uncaptionedItem.file,
        name: "voice.wav",
        path: `${HOME_PATH}\\voice.wav`,
        media_type: "audio",
        width: null,
        height: null,
        duration: 75,
      },
    };
    const { container, rerender } = render(
      <GalleryCard item={audio} onSelect={vi.fn<(path: string) => void>()} />,
    );

    expect(container.querySelector(".card__tag")).toHaveTextContent("1:15");
    expect(container.querySelector(".card")).not.toHaveClass("card--video");

    rerender(
      <GalleryCard
        item={{ ...audio, file: { ...audio.file, duration: null } }}
        onSelect={vi.fn<(path: string) => void>()}
      />,
    );

    expect(container.querySelector(".card__tag")).toHaveTextContent("Audio");
  });

  it("shows the megapixel count beside the title on large cards and omits text on pictures-only tiles", () => {
    const { container, rerender } = render(
      <GalleryCard item={captionedItem} onSelect={vi.fn<(path: string) => void>()} />,
    );

    expect(container.querySelector(".card__title")).toHaveTextContent(/^sunset\.png$/);
    expect(container.querySelector(".card__meta")).toHaveTextContent("2.1 MP");

    rerender(
      <GalleryCard
        item={captionedItem}
        onSelect={vi.fn<(path: string) => void>()}
        displayMode="small"
      />,
    );
    expect(container.querySelector(".card__body")).toBeNull();

    rerender(
      <GalleryCard
        item={{ ...captionedItem, file: { ...captionedItem.file, width: null } }}
        onSelect={vi.fn<(path: string) => void>()}
      />,
    );
    expect(container.querySelector(".card__meta")).toBeNull();
  });

  it("renders no state marks when none apply", () => {
    const { container } = render(
      <GalleryCard item={captionedItem} onSelect={vi.fn<(path: string) => void>()} />,
    );

    expect(container.querySelector(".card__marks")).toBeNull();
  });

  it("labels badges on small cards unless they are compact", () => {
    const { container } = render(
      <GalleryCard
        badges="full"
        item={{ ...captionedItem, candidate: { has_candidate: true } }}
        onSelect={vi.fn<(path: string) => void>()}
        displayMode="small"
      />,
    );

    expect(container.querySelector(".card__badge--candidate")).toHaveTextContent("Candidate");
  });

  it("moves compact badges inline beside the filename on large cards", () => {
    const { container } = render(
      <GalleryCard
        item={{ ...captionedItem, candidate: { has_candidate: true } }}
        onSelect={vi.fn<(path: string) => void>()}
        badges="compact"
      />,
    );

    const badge = container.querySelector(".card__marks--inline .card__badge--candidate");
    expect(badge).toHaveClass("card__badge--compact", "card__badge--inline");
    expect(badge?.textContent).toBe("");
    expect(badge?.querySelector(".card__badge-icon")).toBeInTheDocument();
  });

  it("keeps a clip's length and the GIF tag even when badges are compact", () => {
    const { container, rerender } = render(
      <GalleryCard
        item={{ ...uncaptionedItem, file: { ...uncaptionedItem.file, duration: 84 } }}
        onSelect={vi.fn<(path: string) => void>()}
        displayMode="small"
        badges="compact"
      />,
    );

    expect(container.querySelector(".card__tag")).toHaveTextContent("1:24");

    rerender(
      <GalleryCard
        item={{ ...uncaptionedItem, file: { ...uncaptionedItem.file, duration: null } }}
        onSelect={vi.fn<(path: string) => void>()}
        displayMode="small"
        badges="compact"
      />,
    );
    expect(container.querySelector(".card__tag")).toHaveTextContent("Video");

    rerender(
      <GalleryCard
        item={{
          ...captionedItem,
          file: { ...captionedItem.file, name: "loop.gif", media_type: "gif" },
        }}
        onSelect={vi.fn<(path: string) => void>()}
        displayMode="small"
        badges="compact"
      />,
    );
    expect(container.querySelector(".card__tag")).toHaveTextContent("GIF");
  });

  it("hides every badge when badges are hidden", () => {
    const { container } = render(
      <GalleryCard
        item={{
          ...uncaptionedItem,
          file: { ...uncaptionedItem.file, duration: 84 },
          edit: { ...uncaptionedItem.edit, has_backup: true },
          review: { ...uncaptionedItem.review, has_issue_file: true },
          candidate: { ...uncaptionedItem.candidate, has_candidate: true },
        }}
        onSelect={vi.fn<(path: string) => void>()}
        badges="hidden"
      />,
    );

    expect(container.querySelector(".card__badge")).toBeNull();
    expect(container.querySelector(".card__file-badges")).toBeNull();
    expect(container.querySelector(".card__badge-stack")).toBeNull();
  });

  describe("hover preview", () => {
    let play: Mock<() => Promise<void>>;
    let pause: Mock<() => void>;

    beforeEach(() => {
      vi.useFakeTimers();
      play = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
      pause = vi.fn<() => void>();
      vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(play);
      vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(pause);
    });

    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    // jsdom has no PointerEvent, so pointerType would be dropped from the init dict.
    const hover = (card: HTMLElement, pointerType = "mouse") => {
      const event = createEvent.pointerOver(card);
      Object.defineProperty(event, "pointerType", { value: pointerType });
      fireEvent(card, event);
    };
    const preview = (container: HTMLElement) =>
      container.querySelector<HTMLVideoElement>("video.card__video-preview");

    it("mounts a muted preview only after the pointer rests for 400 ms", () => {
      const { container } = render(
        <GalleryCard item={uncaptionedItem} onSelect={vi.fn<(path: string) => void>()} />,
      );

      hover(screen.getByRole("button", { name: /^View / }));
      act(() => {
        vi.advanceTimersByTime(399);
      });
      expect(preview(container)).toBeNull();

      act(() => {
        vi.advanceTimersByTime(1);
      });
      const video = preview(container);
      expect(video).not.toBeNull();
      expect(video?.getAttribute("src")).toBe(galleryItemMediaUrl(uncaptionedItem.file));
      expect(video?.muted).toBe(true);
      expect(play).toHaveBeenCalled();
    });

    it("plays the preview at double speed, surviving the load that resets the rate", () => {
      const { container } = render(
        <GalleryCard item={uncaptionedItem} onSelect={vi.fn<(path: string) => void>()} />,
      );

      hover(screen.getByRole("button", { name: /^View / }));
      act(() => {
        vi.advanceTimersByTime(400);
      });

      const video = preview(container)!;
      expect(video.defaultPlaybackRate).toBe(2);
      expect(video.playbackRate).toBe(2);
    });

    it("marks the preview ready only once playback starts", () => {
      const { container } = render(
        <GalleryCard item={uncaptionedItem} onSelect={vi.fn<(path: string) => void>()} />,
      );

      hover(screen.getByRole("button", { name: /^View / }));
      act(() => {
        vi.advanceTimersByTime(400);
      });

      const video = preview(container)!;
      expect(video).not.toHaveClass("card__video-preview--ready");

      fireEvent.playing(video);
      expect(video).toHaveClass("card__video-preview--ready");
    });

    // StrictMode replays the effect; its cleanup strips src, which a JSX prop never restores.
    it("keeps the preview source through an effect replay", () => {
      const { container } = render(
        <StrictMode>
          <GalleryCard item={uncaptionedItem} onSelect={vi.fn<(path: string) => void>()} />
        </StrictMode>,
      );

      hover(screen.getByRole("button", { name: /^View / }));
      act(() => {
        vi.advanceTimersByTime(400);
      });

      expect(preview(container)?.getAttribute("src")).toBe(
        galleryItemMediaUrl(uncaptionedItem.file),
      );
    });

    it("never mounts when the pointer leaves before the delay", () => {
      const { container } = render(
        <GalleryCard item={uncaptionedItem} onSelect={vi.fn<(path: string) => void>()} />,
      );
      const card = screen.getByRole("button", { name: /^View / });

      hover(card);
      act(() => {
        vi.advanceTimersByTime(300);
      });
      fireEvent.pointerLeave(card);
      act(() => {
        vi.advanceTimersByTime(1000);
      });

      expect(preview(container)).toBeNull();
    });

    it("tears the preview down and aborts its download on leave", () => {
      const load = vi.spyOn(HTMLMediaElement.prototype, "load");
      const { container } = render(
        <GalleryCard item={uncaptionedItem} onSelect={vi.fn<(path: string) => void>()} />,
      );
      const card = screen.getByRole("button", { name: /^View / });

      hover(card);
      act(() => {
        vi.advanceTimersByTime(400);
      });
      expect(preview(container)).not.toBeNull();

      fireEvent.pointerLeave(card);
      expect(preview(container)).toBeNull();
      expect(pause).toHaveBeenCalled();
      expect(load).toHaveBeenCalled();
    });

    it.each([
      [
        "a matroska video",
        {
          ...uncaptionedItem,
          file: { ...uncaptionedItem.file, name: "clip.mkv", path: `${HOME_PATH}\\clip.mkv` },
        },
      ],
      ["an image", captionedItem],
      [
        "a GIF",
        {
          ...captionedItem,
          file: { ...captionedItem.file, name: "loop.gif", media_type: "gif" as const },
        },
      ],
    ])("never previews %s", (_label, item) => {
      const { container } = render(
        <GalleryCard item={item} onSelect={vi.fn<(path: string) => void>()} />,
      );

      hover(screen.getByRole("button", { name: /^View / }));
      act(() => {
        vi.advanceTimersByTime(1000);
      });

      expect(container.querySelector("video")).toBeNull();
    });

    it("ignores touch so a tap never starts a download", () => {
      const { container } = render(
        <GalleryCard item={uncaptionedItem} onSelect={vi.fn<(path: string) => void>()} />,
      );

      hover(screen.getByRole("button", { name: /^View / }), "touch");
      act(() => {
        vi.advanceTimersByTime(1000);
      });

      expect(preview(container)).toBeNull();
    });
  });

  describe("name tooltip", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("shows no tooltip or native title on hover or focus", () => {
      const { container } = render(
        <GalleryCard item={captionedItem} onSelect={vi.fn<(path: string) => void>()} />,
      );
      const card = screen.getByRole("button", { name: `View ${captionedItem.file.name}` });

      fireEvent.mouseEnter(card);
      act(() => card.focus());
      act(() => {
        vi.advanceTimersByTime(1000);
      });

      expect(screen.queryByRole("tooltip")).toBeNull();
      expect(container.querySelector("[title]")).toBeNull();
    });
  });

  describe("card actions", () => {
    const renderWithActions = (
      item: GalleryItem,
      selectionMode = false,
      cardActions?: GalleryCardAction[],
    ) => {
      const onSelect = vi.fn<(path: string) => void>();
      const onCopyCaptionFailed = vi.fn<() => void>();
      const onAction = vi.fn<(action: GalleryCardAction, item: GalleryItem) => void>();
      render(
        <GalleryCard
          item={item}
          onSelect={onSelect}
          selectionMode={selectionMode}
          cardActions={cardActions}
          onCopyCaptionFailed={onCopyCaptionFailed}
          onAction={onAction}
        />,
      );
      return { onSelect, onCopyCaptionFailed, onAction };
    };

    it("sits beside the card button, never inside it", () => {
      renderWithActions(captionedItem);

      const card = screen.getByRole("button", { name: "View sunset.png" });
      const toolbar = screen.getByRole("toolbar", { name: "Actions for sunset.png" });
      expect(card).not.toContainElement(toolbar);
    });

    it("opens with the card's own path and hands its other actions the card's item", async () => {
      const user = userEvent.setup();
      const { onSelect, onAction } = renderWithActions(captionedItem, false, ["open", "delete"]);

      await user.click(screen.getByRole("button", { name: "Open" }));
      await user.click(screen.getByRole("button", { name: "Delete" }));

      expect(onSelect).toHaveBeenCalledWith(captionedItem.file.path);
      expect(onAction).toHaveBeenCalledWith("delete", captionedItem);
    });

    it("leaves a card without a bar when none of its actions apply", () => {
      renderWithActions(uncaptionedItem, false, ["copy_caption"]);

      expect(screen.queryByRole("toolbar")).toBeNull();
    });

    it("turns the copy icon into a green check for a moment after copying", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
      const { onCopyCaptionFailed } = renderWithActions(captionedItem);

      await user.click(screen.getByRole("button", { name: "Copy caption" }));

      expect(writeText).toHaveBeenCalledWith("Golden hour over the harbour");
      const copied = await screen.findByRole("button", { name: "Copied!" });
      expect(copied).toHaveClass("card-actions__button--copied");
      expect(copied.querySelector(".lucide-check")).not.toBeNull();
      expect(onCopyCaptionFailed).not.toHaveBeenCalled();

      act(() => {
        vi.advanceTimersByTime(2000);
      });

      const idle = screen.getByRole("button", { name: "Copy caption" });
      expect(idle).not.toHaveClass("card-actions__button--copied");
      expect(idle.querySelector(".lucide-copy")).not.toBeNull();
      vi.useRealTimers();
    });

    it("reports a failed copy and shows no check", async () => {
      const user = userEvent.setup();
      vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("denied"));
      const { onCopyCaptionFailed } = renderWithActions(captionedItem);

      await user.click(screen.getByRole("button", { name: "Copy caption" }));

      await vi.waitFor(() => expect(onCopyCaptionFailed).toHaveBeenCalledOnce());
      const button = screen.getByRole("button", { name: "Copy caption" });
      expect(button.querySelector(".lucide-check")).toBeNull();
    });

    it("is one tab stop, with arrows moving between its buttons", async () => {
      const user = userEvent.setup();
      renderWithActions(captionedItem, false, ["star", "open", "delete"]);

      await user.tab();
      expect(screen.getByRole("button", { name: "View sunset.png" })).toHaveFocus();
      await user.tab();
      expect(screen.getByRole("button", { name: "Star" })).toHaveFocus();
      await user.keyboard("{ArrowRight}");
      expect(screen.getByRole("button", { name: "Open" })).toHaveFocus();
      await user.keyboard("{ArrowLeft}{ArrowLeft}");
      expect(screen.getByRole("button", { name: "Delete" })).toHaveFocus();
      await user.tab();
      expect(document.body).toHaveFocus();
    });
  });
});

describe("GalleryCard star", () => {
  const starredItem: GalleryItem = {
    ...captionedItem,
    file: { ...captionedItem.file, starred_at: "2026-01-02T03:04:05+00:00" },
  };

  function renderStarCard(
    item: GalleryItem,
    props: Partial<ComponentProps<typeof GalleryCard>> = {},
  ) {
    const onAction = vi.fn<(action: GalleryCardAction, item: GalleryItem) => void>();
    render(
      <GalleryCard
        item={item}
        onSelect={vi.fn<(path: string) => void>()}
        cardActions={["star", "open"]}
        onAction={onAction}
        {...props}
      />,
    );
    return { onAction };
  }

  const starBadge = (container: ParentNode = document) =>
    container.querySelector(".card__badge--starred");

  it("leads the actions bar and hands the click to the dispatcher", async () => {
    const user = userEvent.setup();
    const { onAction } = renderStarCard(captionedItem);

    const toolbar = screen.getByRole("toolbar", { name: "Actions for sunset.png" });
    const star = within(toolbar).getAllByRole("button")[0];
    expect(star).toHaveAccessibleName("Star");
    expect(star).toHaveAttribute("aria-pressed", "false");
    await user.click(star);

    expect(onAction).toHaveBeenCalledWith("star", captionedItem);
  });

  it("reads Unstar, pressed, on a starred file", () => {
    renderStarCard(starredItem);

    expect(screen.getByRole("button", { name: "Unstar" })).toHaveAttribute("aria-pressed", "true");
  });

  it("badges a starred file in the card's state marks, whatever the bar holds", () => {
    renderStarCard(starredItem, { cardActions: [], badges: "full" });

    const badge = starBadge();
    expect(badge?.closest(".card__marks--on-pic")).not.toBeNull();
    expect(badge).toHaveTextContent("Starred");
    expect(starBadge(screen.getByRole("button", { name: "View sunset.png" }))).toBe(badge);
  });

  it("has no badge on a file that is not starred", () => {
    renderStarCard(captionedItem);

    expect(starBadge()).toBeNull();
  });
});
