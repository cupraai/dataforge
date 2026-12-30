import { render } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";
import type { GalleryItem } from "@/shared/types";
import { makeReference } from "@/test/studio";
import { StudioContext, type StudioContextValue } from "@/workspaces/studio/hooks/studioContext";
import { createStudioView } from "@/workspaces/studio/lib/studioView";
import { ReferencePicture } from "./ReferencePicture";

function itemWith(name: string, width: number | null, height: number | null): GalleryItem {
  return {
    file: {
      path: `/story/${name}`,
      name,
      media_type: "image",
      width,
      height,
      size: 100,
      modified_at: "2026-01-01T00:00:00Z",
    },
  } as unknown as GalleryItem;
}

function renderPicture(
  reference: ReturnType<typeof makeReference>,
  files: ReadonlyMap<string, GalleryItem> | null,
) {
  const studio: StudioContextValue = {
    folder: "/story",
    files,
    references: [reference],
    workflows: new Map(),
    editor: {
      read: () => {
        throw new Error("unused");
      },
      edit: () => {},
      amend: () => {},
      undo: () => {},
      redo: () => {},
      letGo: () => {},
    },
    renders: {
      start: () => {},
      stop: () => {},
      states: () => new Map(),
    },
    view: createStudioView(),
    say: () => {},
  };
  return render(
    <StudioContext value={studio}>
      <ReferencePicture reference={reference} />
    </StudioContext>,
  );
}

const aspectOf = (container: HTMLElement) =>
  container
    .querySelector<HTMLElement>(".reference-picture")!
    .style.getPropertyValue("--picture-aspect");

describe("ReferencePicture", () => {
  it("sets a clamped aspect ratio for image previews and omits it for audio or unknown sizes", () => {
    const portrait = makeReference("mara", "Mara", { file: "mara.png" });
    const tall = makeReference("tall", "Tall", { file: "tall.png" });
    const wide = makeReference("wide", "Wide", { file: "wide.png" });
    const missingDims = makeReference("nodim", "NoDim", { file: "nodim.png" });
    const sound = makeReference("rain", "Rain", { kind: "audio", file: "rain.wav" });
    const files = new Map([
      ["mara.png", itemWith("mara.png", 800, 1200)],
      ["tall.png", itemWith("tall.png", 400, 1600)],
      ["wide.png", itemWith("wide.png", 3200, 900)],
      ["nodim.png", itemWith("nodim.png", null, 1200)],
      ["rain.wav", itemWith("rain.wav", 800, 200)],
    ]);

    expect(Number(aspectOf(renderPicture(portrait, files).container))).toBeCloseTo(2 / 3);
    expect(Number(aspectOf(renderPicture(tall, files).container))).toBe(0.6);
    expect(Number(aspectOf(renderPicture(wide, files).container))).toBe(1.8);
    expect(aspectOf(renderPicture(missingDims, files).container)).toBe("");
    expect(aspectOf(renderPicture(sound, files).container)).toBe("");
  });
});
