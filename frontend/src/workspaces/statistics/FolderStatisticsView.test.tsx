import { screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import * as settingsApi from "@/entities/service/settings";
import { appSettings, HOME_PATH, mediaItem } from "@/test/fixtures";
import { installMockBackend } from "@/test/mockBackend";
import { renderWithProviders } from "@/test/renderWithProviders";
import type { GalleryItem } from "@/shared/types";
import { FolderStatisticsView } from "./FolderStatisticsView";

function captioned(name: string, description: string): GalleryItem {
  return mediaItem(name, HOME_PATH, {
    file: { created_at: "2026-03-10T10:00:00.000Z" },
    caption: { description: description, has_description: true, status: "text" },
  });
}

function renderStatistics(items: GalleryItem[]) {
  renderWithProviders(
    <FolderStatisticsView
      items={items}
      onOpenItem={vi.fn<(path: string) => void>()}
      onShowUncaptioned={vi.fn<() => void>()}
      onOpenReview={vi.fn<() => void>()}
      onSearchWord={vi.fn<(word: string) => void>()}
      onFilterRange={vi.fn<() => void>()}
      onFilterSize={vi.fn<() => void>()}
      onFilterAspect={vi.fn<(label: string) => void>()}
      onFilterExtension={vi.fn<(extension: string) => void>()}
    />,
  );
}

const count = async (name: string) =>
  within((await screen.findByText(name)).closest("li")!).getByText(/^\d/).textContent;

describe("FolderStatisticsView", () => {
  beforeEach(() => {
    installMockBackend();
    const settings = appSettings();
    vi.spyOn(settingsApi, "fetchAppSettings").mockResolvedValue({
      ...settings,
      draft_caption_threshold: { ...settings.draft_caption_threshold, value: 200 },
    });
  });

  it("counts short drafts by the Draft threshold setting", async () => {
    renderStatistics([captioned("a.png", "x".repeat(180)), captioned("b.png", "x".repeat(220))]);

    await vi.waitFor(async () => expect(await count("Short drafts")).toBe("1"));
    expect(await count("Full captions")).toBe("1");
  });

  it("leaves an audio caption out of the drafts, as Auto-caption does", async () => {
    const voice = { ...captioned("voice.wav", "A voice."), media_type: "audio" as const };
    renderStatistics([captioned("a.png", "Short."), voice]);

    await vi.waitFor(async () => expect(await count("Short drafts")).toBe("1"));
    expect(await count("Full captions")).toBe("1");
  });

  it("measures a JSON caption by its description, not by its code", async () => {
    const json = JSON.stringify({
      high_level_description: "A lake at dawn.",
      compositional_deconstruction: { background: "x".repeat(400), elements: [] },
    });
    renderStatistics([captioned("json.png", json)]);

    expect(await screen.findByText(/15 to 15 characters, median 15/)).toBeInTheDocument();
    await vi.waitFor(async () => expect(await count("Short drafts")).toBe("1"));
  });
});
