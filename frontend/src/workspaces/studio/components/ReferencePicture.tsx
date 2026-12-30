import type { CSSProperties } from "react";
import { galleryThumbnailPreviewUrl } from "@/entities/asset/model/thumbnail";
import { MediaPreview } from "@/entities/asset/ui/MediaPreview";
import { iconPlay, iconTriangleAlert } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { formatDurationSeconds } from "@/shared/lib/format";
import type { StudioReference } from "@/shared/types";
import { Icon } from "@/shared/ui/Icon";
import { useStudio } from "@/workspaces/studio/hooks/studioContext";

const MIN_DETAIL_ASPECT = 0.6;
const MAX_DETAIL_ASPECT = 1.8;

/** Clamped width/height ratio so detail previews adapt to portraits without extreme strips. */
function detailAspectOf(
  width: number | null | undefined,
  height: number | null | undefined,
): number | null {
  if (!width || !height || width <= 0 || height <= 0) return null;
  return Math.min(MAX_DETAIL_ASPECT, Math.max(MIN_DETAIL_ASPECT, width / height));
}

interface ReferencePictureProps {
  reference: StudioReference;
  /** Says how long a clip or sound is, where there is room for it. */
  time?: boolean;
}

/** A reference's file; a sound shows its wave, a clip says that it is one. */
export function ReferencePicture({ reference, time = false }: ReferencePictureProps) {
  const { files } = useStudio();
  const { kind } = reference;
  const file = files?.get(reference.file)?.file;
  const missing = files !== null && !file;
  const aspect = kind === "audio" ? null : detailAspectOf(file?.width, file?.height);
  return (
    <span
      className={classNames(
        "reference-picture",
        `reference-picture--${kind}`,
        missing && "reference-picture--missing",
      )}
      style={aspect === null ? undefined : ({ "--picture-aspect": aspect } as CSSProperties)}
      aria-hidden="true"
    >
      {file && (
        <MediaPreview
          kind={kind}
          src={galleryThumbnailPreviewUrl(file.path, file.modified_at, file.size)}
        />
      )}
      {missing && <Icon icon={iconTriangleAlert} />}
      {file && kind === "video" && !time && (
        <span className="reference-picture__play">
          <Icon icon={iconPlay} />
        </span>
      )}
      {time && file?.duration != null && (
        <span className="reference-picture__time">{formatDurationSeconds(file.duration)}</span>
      )}
    </span>
  );
}
