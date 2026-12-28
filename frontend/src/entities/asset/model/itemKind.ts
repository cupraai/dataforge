import {
  AUDIO_EDIT_EXTENSIONS,
  AUDIO_EXTENSIONS,
  GIF_EXTENSION,
  IMAGE_EDIT_EXTENSIONS,
  MODEL_EXTENSIONS,
  VIDEO_EDIT_EXTENSIONS,
  VIDEO_EXTENSIONS,
  VIDEO_PROJECT_VIDEO_EXTENSIONS,
  WEBP_EXTENSION,
} from "@/shared/constants";
import type { GalleryItem, GalleryItemFile } from "@/shared/types";

const VIDEO_EXTENSION_SET = new Set<string>(VIDEO_EXTENSIONS);
const AUDIO_EXTENSION_SET = new Set<string>(AUDIO_EXTENSIONS);
const MODEL_EXTENSION_SET = new Set<string>(MODEL_EXTENSIONS);
const AUDIO_EDIT_EXTENSION_SET = new Set<string>(AUDIO_EDIT_EXTENSIONS);
const VIDEO_EDIT_EXTENSION_SET = new Set<string>(VIDEO_EDIT_EXTENSIONS);
const IMAGE_EDIT_EXTENSION_SET = new Set<string>(IMAGE_EDIT_EXTENSIONS);
const VIDEO_PROJECT_EXTENSION_SET = new Set<string>(VIDEO_PROJECT_VIDEO_EXTENSIONS);

function extensionOfName(name: string): string | null {
  const dot = name.lastIndexOf(".");
  if (dot === -1) return null;
  return name.slice(dot).toLowerCase();
}

function extensionOf(item: GalleryItem): string | null {
  return extensionOfName(item.file.name);
}

export function isVideoName(name: string): boolean {
  const extension = extensionOfName(name);
  return extension !== null && VIDEO_EXTENSION_SET.has(extension);
}

/** Narrower than isMotion: a GIF animates in an <img>, and a <video> would show nothing. */
export function isVideo(item: GalleryItem): boolean {
  if (item.file.media_type) {
    return item.file.media_type === "video";
  }

  return isVideoName(item.file.name);
}

export function isAudioName(name: string): boolean {
  const extension = extensionOfName(name);
  return extension !== null && AUDIO_EXTENSION_SET.has(extension);
}

/** Listed, playable and editable in place; no job takes audio. */
export function isAudio(item: GalleryItem): boolean {
  if (item.file.media_type) {
    return item.file.media_type === "audio";
  }

  return isAudioName(item.file.name);
}

export function isModelName(name: string): boolean {
  const extension = extensionOfName(name);
  return extension !== null && MODEL_EXTENSION_SET.has(extension);
}

/** A weights file: listed apart from media and inspected; never captioned or given to a job. */
export function isModel(item: Pick<GalleryItemFile, "media_type" | "name">): boolean {
  if (item.media_type) {
    return item.media_type === "model";
  }

  return isModelName(item.name);
}

/** Whether the item takes a caption: everything listed but model files. */
export function isCaptionable(item: Pick<GalleryItemFile, "media_type" | "name">): boolean {
  return !isModel(item);
}

/** The server lists only visual media for jobs; counting audio would overstate every dialog. */
export function jobEligibleItems(items: readonly GalleryItem[]): GalleryItem[] {
  return items.filter((item) => !isAudio(item));
}

/** Like jobEligibleItems, for selected paths whose items are not at hand. */
export function jobEligiblePaths(paths: Iterable<string>): string[] {
  return Array.from(paths).filter((path) => !isAudioName(path));
}

/** Narrower than isVideo: the editor reads duration off <video>, which never decodes matroska. */
export function isEditableVideo(item: GalleryItem): boolean {
  if (!isVideo(item)) return false;

  const extension = extensionOf(item);
  return extension !== null && VIDEO_EDIT_EXTENSION_SET.has(extension);
}

/** What a video editor project can place as a clip. */
export function isVideoProjectVideo(item: GalleryItem): boolean {
  if (!isVideo(item)) return false;

  const extension = extensionOf(item);
  return extension !== null && VIDEO_PROJECT_EXTENSION_SET.has(extension);
}

export function isEditableAudio(item: GalleryItem): boolean {
  if (!isAudio(item)) return false;

  const extension = extensionOf(item);
  return extension !== null && AUDIO_EDIT_EXTENSION_SET.has(extension);
}

/** Guarded on isMotion too: a Pillow round-trip would flatten a GIF's animation. */
export function isEditableImage(item: GalleryItem): boolean {
  if (isMotion(item)) return false;

  const extension = extensionOf(item);
  return extension !== null && IMAGE_EDIT_EXTENSION_SET.has(extension);
}

export function isGif(item: GalleryItem): boolean {
  if (item.file.media_type) {
    return item.file.media_type === "gif";
  }

  return extensionOf(item) === GIF_EXTENSION;
}

/** Listed as an image either way; only its frame count says whether it animates. */
export function isWebp(item: GalleryItem): boolean {
  return extensionOf(item) === WEBP_EXTENSION;
}

/** Do not align this with the backend MediaKind or the Videos filter stops finding GIFs. */
export function isMotion(item: GalleryItem): boolean {
  return isVideo(item) || isGif(item);
}

export function mediaLabelFor(item: GalleryItem): string {
  if (isGif(item)) return "GIF";
  if (isVideo(item)) return "video";
  if (isAudio(item)) return "audio";
  if (isModel(item.file)) return "model";
  return "image";
}
