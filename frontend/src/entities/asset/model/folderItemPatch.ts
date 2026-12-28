import type { CaptionSaveResponse, GalleryItem } from "@/shared/types";
import { pathBaseName } from "@/entities/asset/mediaActionMessages";

/** A folder's listing or the Starred gallery's: anything that lists gallery items. */
export interface ItemListing {
  items: GalleryItem[];
}

/** Applied to whichever listing the gallery shows. */
export type ListingPatch = <T extends ItemListing>(listing: T) => T;

function patchItem<T extends ItemListing>(
  listing: T,
  path: string,
  patch: (item: GalleryItem) => GalleryItem,
): T {
  return {
    ...listing,
    items: listing.items.map((item) => (item.file.path === path ? patch(item) : item)),
  };
}

/** Moves an item to its new name in place; the next listing settles its sort position. */
export function applyFolderItemRename<T extends ItemListing>(
  listing: T,
  path: string,
  renamedPath: string,
): T {
  return patchItem(listing, path, (item) => ({
    ...item,
    file: {
      ...item.file,
      path: renamedPath,
      name: pathBaseName(renamedPath),
    },
  }));
}

function stringArraysEqual(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

/** True when a caption fetch or save changes at least one field carried by the listing item. */
export function captionUpdateDiffers(item: GalleryItem, update: CaptionSaveResponse): boolean {
  return (
    item.caption.description !== update.description ||
    item.caption.has_description !== update.has_description ||
    item.caption.has_caption_file !== update.has_caption_file ||
    item.caption.status !== update.caption_status ||
    (item.caption.revision ?? null) !== (update.caption_revision ?? null) ||
    (item.caption.read_error ?? null) !== (update.caption_read_error ?? null) ||
    item.review.has_issue_file !== update.has_issue_file ||
    (item.review.issue_fixes_revision ?? null) !== (update.issue_fixes_revision ?? null) ||
    (item.review.rule_findings_revision ?? null) !== (update.rule_findings_revision ?? null) ||
    !stringArraysEqual(item.review.issue_fixes, update.issue_fixes) ||
    !stringArraysEqual(item.review.rule_findings, update.rule_findings)
  );
}

export function applyFolderCaptionSave<T extends ItemListing>(
  listing: T,
  path: string,
  update: CaptionSaveResponse,
): T {
  const existing = listing.items.find((item) => item.file.path === path);
  if (!existing || !captionUpdateDiffers(existing, update)) return listing;

  return patchItem(listing, path, (item) => ({
    ...item,
    caption: {
      ...item.caption,
      description: update.description,
      has_description: update.has_description,
      has_caption_file: update.has_caption_file,
      status: update.caption_status,
      revision: update.caption_revision,
      read_error: update.caption_read_error,
    },
    review: {
      ...item.review,
      issue_fixes: update.issue_fixes,
      rule_findings: update.rule_findings,
      has_issue_file: update.has_issue_file,
      issue_fixes_revision: update.issue_fixes_revision,
      rule_findings_revision: update.rule_findings_revision,
    },
  }));
}
