import { renderWithThumbnails as render } from "@/test/renderWithThumbnails";
import { StrictMode, type ComponentProps } from "react";
import { act, createEvent, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vite-plus/test";
import { galleryItemMediaUrl } from "@/features/gallery/lib/thumbnail";
import { HOME_PATH } from "@/test/fixtures";
import { installThumbnailImages } from "@/test/thumbnailImages";
import * as scrollRoot from "@/features/gallery/lib/scrollRoot";
import { CARD_ACTION_IDS } from "@/features/gallery/lib/cardActions";
import type { GalleryCardAction, GalleryItem } from "@/shared/types";
import { GalleryCard } from "./GalleryCard";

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

const uncaptionedItem: GalleryItem = {
  ...captionedItem,
  name: "clip.mp4",
  path: `${HOME_PATH}\\clip.mp4`,
  description: null,
  has_description: false,
  has_caption_file: false,
  caption_status: "none",
  media_type: "video",
};

describe("GalleryCard", () => {
  it("shows the caption text", () => {
    render(<GalleryCard item={captionedItem} onSelect={vi.fn<(path: string) => void>()} />);

    expect(screen.getByText("Golden hour over the harbour")).toBeInTheDocument();
  });

  it("shows only the description of an Ideogram JSON caption", () => {
    const item = {
      ...captionedItem,
      description:
        '{"high_level_description": "Golden hour over the harbour", ' +
        '"compositional_deconstruction": {"background": "", "elements": []}}',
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
    const empty = { ...uncaptionedItem, has_caption_file: true, caption_status: "empty" as const };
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

  it("keeps the badges over the media when captions are off", () => {
    const item = {
      ...uncaptionedItem,
      has_issue_file: true,
      has_candidate: true,
      has_duplicate_file: true,
      quality_findings: [],
    };
    const { container } = render(
      <GalleryCard item={item} onSelect={vi.fn<(path: string) => void>()} captionLines={0} />,
    );

    const media = container.querySelector(".card__media");
    expect(media?.querySelector(".card__badge--video")).toBeInTheDocument();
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

    expect(container.querySelector(".card__meta")).toHaveTextContent("2.1 MP · 16:9");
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
    render(<GalleryCard item={uncaptionedItem} onSelect={vi.fn<(path: string) => void>()} />);

    expect(screen.getByText("No caption file found")).toBeInTheDocument();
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

  it.each([
    ["small", 1],
    ["large", 0],
  ] as const)("gives %s cards %i blurred backdrop behind the thumbnail", (displayMode, count) => {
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
    expect(container.querySelectorAll(".card__backdrop")).toHaveLength(count);
  });

  it("pins badges over the thumbnail", () => {
    const { container } = render(
      <GalleryCard item={uncaptionedItem} onSelect={vi.fn<(path: string) => void>()} />,
    );

    expect(container.querySelector(".card__media .card__badge")).toBeInTheDocument();
  });

  it("badges a file that has a candidate", () => {
    const { container } = render(
      <GalleryCard
        item={{ ...captionedItem, has_candidate: true }}
        onSelect={vi.fn<(path: string) => void>()}
      />,
    );

    const badge = container.querySelector(".card__badge--candidate");
    expect(badge).toBeInTheDocument();
    expect(badge).toHaveTextContent("Candidate");
  });

  it("badges a file with a watermarked copy among the file's own facts", () => {
    const { container } = render(
      <GalleryCard
        item={{ ...captionedItem, has_backup: true, has_watermarked_copy: true }}
        onSelect={vi.fn<(path: string) => void>()}
      />,
    );

    const badges = container.querySelector(".card__file-badges");
    expect(badges?.lastElementChild).toHaveClass("card__badge--watermarked");
    expect(badges?.lastElementChild).toHaveTextContent("Watermarked");
    expect(container.querySelector(".card__badge-stack")).not.toBeInTheDocument();
  });

  it("stacks the issue and candidate badges in one column, issue first", () => {
    const { container } = render(
      <GalleryCard
        item={{ ...captionedItem, has_issue_file: true, has_candidate: true }}
        onSelect={vi.fn<(path: string) => void>()}
      />,
    );

    const stack = container.querySelector(".card__badge-stack");
    expect(stack).toBeInTheDocument();
    expect(
      Array.from(stack!.children, (badge) => badge.classList.contains("card__badge--issue")),
    ).toEqual([true, false]);
    expect(stack?.lastElementChild).toHaveClass("card__badge--candidate");
  });

  it.each([
    ["issue", { has_issue_file: true }],
    ["candidate", { has_candidate: true }],
  ])("keeps a lone %s badge in the stack corner", (variant, flags) => {
    const { container } = render(
      <GalleryCard
        item={{ ...captionedItem, ...flags }}
        onSelect={vi.fn<(path: string) => void>()}
      />,
    );

    const stack = container.querySelector(".card__badge-stack");
    expect(stack?.children).toHaveLength(1);
    expect(stack?.firstElementChild).toHaveClass(`card__badge--${variant}`);
  });

  it.each([
    ["warning", "card__badge--quality"],
    ["error", "card__badge--quality-error"],
  ] as const)("badges a %s quality finding with the findings", (severity, badgeClass) => {
    const { container } = render(
      <GalleryCard
        item={{
          ...captionedItem,
          quality_findings: [{ check: "noise", severity, message: "Noisy." }],
        }}
        onSelect={vi.fn<(path: string) => void>()}
      />,
    );

    const stack = container.querySelector(".card__badge-stack");
    expect(stack?.children).toHaveLength(1);
    expect(stack?.firstElementChild).toHaveClass(badgeClass);
  });

  it("stacks the duplicate badge last, with the other findings", () => {
    const { container } = render(
      <GalleryCard
        item={{ ...captionedItem, has_issue_file: true, has_duplicate_file: true }}
        onSelect={vi.fn<(path: string) => void>()}
      />,
    );

    const stack = container.querySelector(".card__badge-stack");
    expect(stack?.children).toHaveLength(2);
    expect(stack?.lastElementChild).toHaveClass("card__badge--duplicate");
  });

  it.each(["large", "small"] as const)(
    "badges an edited file on %s cards with its kind, apart from the findings",
    (displayMode) => {
      const { container, rerender } = render(
        <GalleryCard
          item={{ ...uncaptionedItem, has_backup: true, has_issue_file: true }}
          onSelect={vi.fn<(path: string) => void>()}
          displayMode={displayMode}
        />,
      );

      const fileBadges = container.querySelector(".card__file-badges");
      expect(Array.from(fileBadges?.children ?? [], (badge) => badge.classList.item(1))).toEqual([
        "card__badge--video",
        "card__badge--edited",
      ]);
      expect(fileBadges?.lastElementChild?.querySelector(".lucide-pencil")).not.toBeNull();
      expect(container.querySelector(".card__badge-stack .card__badge--edited")).toBeNull();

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

  it("labels a video badge with the clip length when it is known", () => {
    const { container, rerender } = render(
      <GalleryCard
        item={{ ...uncaptionedItem, duration: 12.4 }}
        onSelect={vi.fn<(path: string) => void>()}
      />,
    );

    expect(container.querySelector(".card__badge--video")).toHaveTextContent("12 s");

    rerender(
      <GalleryCard
        item={{ ...uncaptionedItem, duration: null }}
        onSelect={vi.fn<(path: string) => void>()}
      />,
    );

    expect(container.querySelector(".card__badge--video")).toHaveTextContent("Video");
  });

  it("badges audio with its length, and never as a video", () => {
    const audio: GalleryItem = {
      ...uncaptionedItem,
      name: "voice.wav",
      path: `${HOME_PATH}\\voice.wav`,
      media_type: "audio",
      width: null,
      height: null,
      duration: 75,
    };
    const { container, rerender } = render(
      <GalleryCard item={audio} onSelect={vi.fn<(path: string) => void>()} />,
    );

    expect(container.querySelector(".card__badge--audio")).toHaveTextContent("1:15");
    expect(container.querySelector(".card__badge--video")).toBeNull();
    expect(container.querySelector(".card")).not.toHaveClass("card--video");

    rerender(
      <GalleryCard
        item={{ ...audio, duration: null }}
        onSelect={vi.fn<(path: string) => void>()}
      />,
    );

    expect(container.querySelector(".card__badge--audio")).toHaveTextContent("Audio");
  });

  it("shows the megapixel count beside the title on large and small cards", () => {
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
    expect(container.querySelector(".card__meta")).toHaveTextContent("2.1 MP");

    rerender(
      <GalleryCard
        item={{ ...captionedItem, width: null }}
        onSelect={vi.fn<(path: string) => void>()}
      />,
    );
    expect(container.querySelector(".card__meta")).toBeNull();
  });

  it("renders no stack when neither badge applies", () => {
    const { container } = render(
      <GalleryCard item={captionedItem} onSelect={vi.fn<(path: string) => void>()} />,
    );

    expect(container.querySelector(".card__badge-stack")).toBeNull();
  });

  it("labels badges on small cards unless they are compact", () => {
    const { container } = render(
      <GalleryCard
        item={{ ...captionedItem, has_candidate: true }}
        onSelect={vi.fn<(path: string) => void>()}
        displayMode="small"
      />,
    );

    expect(container.querySelector(".card__badge--candidate")).toHaveTextContent("Candidate");
  });

  it("shrinks badges to their icon when compact, on large cards too", () => {
    const { container } = render(
      <GalleryCard
        item={{ ...captionedItem, has_candidate: true }}
        onSelect={vi.fn<(path: string) => void>()}
        badges="compact"
      />,
    );

    const badge = container.querySelector(".card__badge--candidate");
    expect(badge).toHaveClass("card__badge--compact");
    expect(badge?.textContent).toBe("");
    expect(badge?.querySelector(".card__badge-icon")).toBeInTheDocument();
  });

  it("keeps a clip's length and the GIF mark when compact, where the icon says neither", () => {
    const { container, rerender } = render(
      <GalleryCard
        item={{ ...uncaptionedItem, duration: 84 }}
        onSelect={vi.fn<(path: string) => void>()}
        displayMode="small"
        badges="compact"
      />,
    );

    const video = container.querySelector(".card__badge--video");
    expect(video).not.toHaveClass("card__badge--compact");
    expect(video).toHaveTextContent("1:24");

    rerender(
      <GalleryCard
        item={{ ...uncaptionedItem, duration: null }}
        onSelect={vi.fn<(path: string) => void>()}
        displayMode="small"
        badges="compact"
      />,
    );
    expect(container.querySelector(".card__badge--video")).toHaveClass("card__badge--compact");

    rerender(
      <GalleryCard
        item={{ ...captionedItem, name: "loop.gif", media_type: "gif" }}
        onSelect={vi.fn<(path: string) => void>()}
        displayMode="small"
        badges="compact"
      />,
    );
    expect(container.querySelector(".card__badge--gif")).toHaveTextContent("GIF");
  });

  it("hides every badge when badges are hidden", () => {
    const { container } = render(
      <GalleryCard
        item={{
          ...uncaptionedItem,
          duration: 84,
          has_backup: true,
          has_issue_file: true,
          has_candidate: true,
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
      expect(video?.getAttribute("src")).toBe(galleryItemMediaUrl(uncaptionedItem));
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

      expect(preview(container)?.getAttribute("src")).toBe(galleryItemMediaUrl(uncaptionedItem));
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
        { ...uncaptionedItem, name: "clip.mkv", path: `${HOME_PATH}\\clip.mkv` },
      ],
      ["an image", captionedItem],
      ["a GIF", { ...captionedItem, name: "loop.gif", media_type: "gif" as const }],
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
      const card = screen.getByRole("button", { name: `View ${captionedItem.name}` });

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

    const buttonLabels = () =>
      Array.from(screen.getByRole("toolbar").querySelectorAll("button")).map(
        (button) => button.ariaLabel,
      );

    it("sits beside the card button, never inside it", () => {
      renderWithActions(captionedItem);

      const card = screen.getByRole("button", { name: "View sunset.png" });
      const toolbar = screen.getByRole("toolbar", { name: "Actions for sunset.png" });
      expect(card).not.toContainElement(toolbar);
    });

    it("opens with the card's own path and hands its other actions the card's item", async () => {
      const user = userEvent.setup();
      const { onSelect, onAction } = renderWithActions(captionedItem);

      await user.click(screen.getByRole("button", { name: "Open" }));
      await user.click(screen.getByRole("button", { name: "Delete" }));

      expect(onSelect).toHaveBeenCalledWith(captionedItem.path);
      expect(onAction).toHaveBeenCalledWith("delete", captionedItem);
    });

    it("shows the saved actions, in catalog order, on the files they apply to", () => {
      renderWithActions(captionedItem, false, ["delete", "rename_file", "resolve_issue", "open"]);

      expect(buttonLabels()).toEqual(["Open", "Rename file", "Delete"]);
    });

    it("leaves a card without a bar when none of its actions apply", () => {
      renderWithActions(uncaptionedItem, false, ["copy_caption"]);

      expect(screen.queryByRole("toolbar")).toBeNull();
    });

    it("leaves a card without a bar when no action is saved", () => {
      renderWithActions(captionedItem, false, []);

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

    it("offers no copy when there is no caption", () => {
      renderWithActions(uncaptionedItem);

      expect(screen.queryByRole("button", { name: "Copy caption" })).toBeNull();
      expect(screen.getByRole("button", { name: "Delete" })).toBeInTheDocument();
    });

    it("keeps only Open while selecting, whatever is saved", () => {
      renderWithActions(captionedItem, true, CARD_ACTION_IDS);

      expect(buttonLabels()).toEqual(["Open"]);
    });

    it("keeps Open while selecting even when it is not among the saved actions", () => {
      renderWithActions(captionedItem, true, []);

      expect(buttonLabels()).toEqual(["Open"]);
    });

    it("is one tab stop, with arrows moving between its buttons", async () => {
      const user = userEvent.setup();
      renderWithActions(captionedItem);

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
  const starredItem: GalleryItem = { ...captionedItem, starred_at: "2026-01-02T03:04:05+00:00" };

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

  it("leaves the star out of the bar when it is not among the saved actions", () => {
    renderStarCard(starredItem, { cardActions: ["open"] });

    expect(screen.queryByRole("button", { name: /^(Un)?star$/ })).toBeNull();
  });

  it("badges a starred file with the other file badges, whatever the bar holds", () => {
    renderStarCard(starredItem, { cardActions: [] });

    const badge = starBadge();
    expect(badge?.closest(".card__file-badges")).not.toBeNull();
    expect(badge).toHaveTextContent("Starred");
    expect(starBadge(screen.getByRole("button", { name: "View sunset.png" }))).toBe(badge);
  });

  it("keeps the badge while selecting, where the bar offers only Open", () => {
    renderStarCard(starredItem, { selectionMode: true });

    expect(starBadge()).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Unstar" })).toBeNull();
  });

  it("shows the badge as an icon when compact, and not at all when badges are hidden", () => {
    const { unmount } = render(
      <GalleryCard
        item={starredItem}
        onSelect={vi.fn<(path: string) => void>()}
        badges="compact"
      />,
    );
    expect(starBadge()).toHaveClass("card__badge--compact");
    expect(starBadge()).not.toHaveTextContent("Starred");
    unmount();

    render(
      <GalleryCard item={starredItem} onSelect={vi.fn<(path: string) => void>()} badges="hidden" />,
    );
    expect(starBadge()).toBeNull();
  });

  it("has no badge on a file that is not starred", () => {
    renderStarCard(captionedItem);

    expect(starBadge()).toBeNull();
  });
});
