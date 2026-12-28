import { loadableKind } from "@/entities/asset/model/loadableKind";
import { galleryThumbnailPreviewUrl } from "@/entities/asset/model/thumbnail";
import { MediaPreview } from "@/entities/asset/ui/MediaPreview";
import type { StudioTake } from "@/shared/types";

/** A take's thumbnail. */
export function TakePicture({ take }: { take: StudioTake }) {
  const { path, modified_at, size, media_type } = take.item.file;
  return (
    <MediaPreview
      kind={loadableKind(media_type) ?? "image"}
      src={galleryThumbnailPreviewUrl(path, modified_at, size)}
    />
  );
}
