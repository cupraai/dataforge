import { IMAGE_EDIT_EXTENSIONS, VIDEO_EDIT_EXTENSIONS } from "@/shared/constants";
import { fitScale, fittedSize } from "@/shared/lib/sizeFit";
import type { GalleryItem, SizeFit } from "@/shared/types";

// One line each on what a job will do to the files in scope, counted from the listing.

function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function hasExtension(item: GalleryItem, extensions: readonly string[]): boolean {
  const name = item.name.toLowerCase();
  return extensions.some((extension) => name.endsWith(extension));
}

/** Mirrors `_with_fit` in backend/automation/resize.py, from the listed size of each file. */
export function resizePlan(items: readonly GalleryItem[], fit: SizeFit): string | null {
  const tally = { shrink: 0, enlarge: 0, grid: 0, fits: 0, tooSmall: 0, edited: 0 };
  for (const item of items) {
    const video = hasExtension(item, VIDEO_EDIT_EXTENSIONS);
    if (!video && !hasExtension(item, IMAGE_EDIT_EXTENSIONS)) continue;
    if (!item.width || !item.height) continue;
    const size = { width: item.width, height: item.height };
    // The job measures an edited file before its edits, so its listed size is only a guess.
    if (item.has_backup) tally.edited += 1;
    const target = fittedSize(size, fit, video);
    const scale = fitScale(size, fit);
    if (target === null) tally.tooSmall += 1;
    else if (scale > 1) tally.enlarge += 1;
    else if (scale < 1) tally.shrink += 1;
    else if (target.width === size.width && target.height === size.height) tally.fits += 1;
    else tally.grid += 1;
  }

  const work = [
    tally.shrink > 0 && count(tally.shrink, "file to shrink", "files to shrink"),
    tally.enlarge > 0 && count(tally.enlarge, "file to enlarge", "files to enlarge"),
    tally.grid > 0 &&
      count(tally.grid, "file only trimmed to the grid", "files only trimmed to the grid"),
  ].filter(Boolean);
  const kept = [
    tally.fits > 0 && `${tally.fits} already ${tally.fits === 1 ? "fits" : "fit"}`,
    tally.tooSmall > 0 && `${tally.tooSmall} smaller than one cell`,
  ].filter(Boolean);
  if (work.length === 0 && kept.length === 0) return null;

  const plan = work.length > 0 ? `${work.join(", ")}.` : "Nothing to resize.";
  const line = kept.length > 0 ? `${plan} Left alone: ${kept.join(", ")}.` : plan;
  return tally.edited > 0 ? `${line} Edited files may differ.` : line;
}

/** How many videos in scope play longer than the length; the listing has their played length. */
export function trimPlan(items: readonly GalleryItem[], maxSeconds: number): string | null {
  const videos = items.filter((item) => hasExtension(item, VIDEO_EDIT_EXTENSIONS));
  if (videos.length === 0) return null;
  const longer = videos.filter((item) => (item.duration ?? 0) > maxSeconds).length;
  const total = count(videos.length, "video", "videos");
  return longer === 0
    ? `None of the ${total} plays longer than ${maxSeconds} s.`
    : `${longer} of ${total} ${longer === 1 ? "plays" : "play"} longer than ${maxSeconds} s.`;
}

/** What happens to the captions already there; unreadable ones are never overwritten unasked. */
export function setCaptionsPlan(items: readonly GalleryItem[], overwrite: boolean): string | null {
  const captioned = items.filter(
    (item) => item.has_description || item.caption_status === "unreadable",
  ).length;
  if (captioned === 0) return null;
  const have =
    captioned === 1 ? "1 file already has a caption" : `${captioned} files already have captions`;
  return `${have}, which ${overwrite ? "will be replaced" : "will be kept"}.`;
}
