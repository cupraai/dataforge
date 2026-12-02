import { useState } from "react";
import type { GalleryItem } from "@/shared/types";
import type { MediaResolution } from "@/features/gallery/hooks/useMediaResolution";
import { formatAspectRatio } from "@/features/gallery/lib/aspectRatio";
import {
  formatCount,
  formatFileSize,
  formatMegapixels,
  formatModifiedAt,
} from "@/shared/lib/format";
import { Icon } from "@/shared/ui/Icon";
import { iconComfyUi } from "@/shared/brandIcons";
import { iconBadgeCheck } from "@/shared/icons";
import {
  qualityCheckLabel,
  qualitySummary,
  worstQualitySeverity,
} from "@/features/gallery/lib/quality";
import { classNames } from "@/shared/lib/classNames";
import { Tooltip } from "@/shared/ui/Tooltip";

interface MediaInfoBarProps {
  item: GalleryItem;
  resolution: MediaResolution | undefined;
  hasComfyWorkflow?: boolean;
  onInspectComfyWorkflow?: () => void;
  className?: string;
  role?: "group";
}

function MetaDivider({ show }: { show: boolean }) {
  if (!show) return null;
  return <span className="media-info__divider" aria-hidden="true" />;
}

export function MediaInfoBar({
  item,
  resolution,
  hasComfyWorkflow,
  onInspectComfyWorkflow,
  className,
  role,
}: MediaInfoBarProps) {
  const modifiedLabel = item.modified_at ? formatModifiedAt(item.modified_at) : null;
  const sizeLabel = item.size ? formatFileSize(item.size) : null;
  const showWorkflow = Boolean(hasComfyWorkflow && onInspectComfyWorkflow);
  const [findingsPinned, setFindingsPinned] = useState(false);
  const findings = item.quality_findings;
  const hasQuality = findings.length > 0;
  const hasMetaAfterResolution = showWorkflow || hasQuality;
  const hasMetaAfterSize = Boolean(resolution) || hasMetaAfterResolution;
  const hasMetaAfterModified = Boolean(sizeLabel) || hasMetaAfterSize;
  const hasMediaMeta = Boolean(modifiedLabel) || hasMetaAfterModified;

  return (
    <div className={classNames("media-info", className)} role={role} aria-label="Media details">
      {modifiedLabel && (
        <>
          <div className="media-info__item">
            <Tooltip content={modifiedLabel} whenTruncated>
              <span className="media-info__value">{modifiedLabel}</span>
            </Tooltip>
            <span className="media-info__label">Modified</span>
          </div>
          <MetaDivider show={hasMetaAfterModified} />
        </>
      )}
      {sizeLabel && (
        <>
          <div className="media-info__item">
            <span className="media-info__value">{sizeLabel}</span>
            <span className="media-info__label">File size</span>
          </div>
          <MetaDivider show={hasMetaAfterSize} />
        </>
      )}
      {resolution && (
        <>
          <div className="media-info__item">
            <span className="media-info__value">
              {formatMegapixels(resolution.width, resolution.height)}
            </span>
            <span className="media-info__label">Megapixels</span>
          </div>
          <span className="media-info__divider" aria-hidden="true" />
          <div className="media-info__item">
            <span className="media-info__value">
              {formatCount(resolution.width)}
              <span className="media-info__times">×</span>
              {formatCount(resolution.height)}
              <span className="media-info__unit">px</span>
            </span>
            <span className="media-info__label">Width × Height</span>
          </div>
          <span className="media-info__divider" aria-hidden="true" />
          <div className="media-info__item">
            <span className="media-info__value">
              {formatAspectRatio(resolution.width, resolution.height)}
            </span>
            <span className="media-info__label">Aspect ratio</span>
          </div>
        </>
      )}
      {resolution && <MetaDivider show={hasMetaAfterResolution} />}
      {showWorkflow && (
        <>
          <div className="media-info__item">
            <Tooltip content="Inspect the embedded ComfyUI workflow">
              <button
                type="button"
                className="media-info__badge media-info__badge--action"
                onClick={onInspectComfyWorkflow}
              >
                <Icon icon={iconComfyUi} className="media-info__badge-icon" />
                <span className="media-info__badge-label">ComfyUI</span>
              </button>
            </Tooltip>
            <span className="media-info__label">Workflow</span>
          </div>
          <MetaDivider show={hasQuality} />
        </>
      )}
      {hasQuality && (
        <div className="media-info__item">
          {/* A click pins the list, for reading it without holding the pointer still. */}
          <Tooltip
            content={
              <ul className="media-info__findings">
                {findings.map((finding) => (
                  <li key={finding.check}>
                    <strong>{qualityCheckLabel(finding)}.</strong> {finding.message}
                  </li>
                ))}
              </ul>
            }
            open={findingsPinned}
            placement="top"
            bubbleClassName="media-info__findings-tip"
          >
            <button
              type="button"
              className={classNames(
                "media-info__badge",
                "media-info__badge--action",
                worstQualitySeverity(findings) === "error"
                  ? "media-info__badge--danger"
                  : "media-info__badge--warning",
              )}
              aria-pressed={findingsPinned}
              onClick={() => setFindingsPinned((pinned) => !pinned)}
              onBlur={() => setFindingsPinned(false)}
            >
              <Icon icon={iconBadgeCheck} className="media-info__badge-icon" />
              <span className="media-info__badge-label">{qualitySummary(findings)}</span>
            </button>
          </Tooltip>
          <span className="media-info__label">Quality</span>
        </div>
      )}
      {!hasMediaMeta && <p className="media-info__unavailable">Media details unavailable</p>}
    </div>
  );
}
