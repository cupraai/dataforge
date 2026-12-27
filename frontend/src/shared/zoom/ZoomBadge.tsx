import { iconMinimize2 } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { Button } from "@/shared/ui/Button";

interface ZoomBadgeProps {
  /** Against the picture's own pixels. */
  percent: number;
  /** Where a click on the picture is a tool's, Fit is the way back. */
  onFit?: () => void;
}

/** How far in a zoomed picture is; the viewer and the editor show the same one. */
export function ZoomBadge({ percent, onFit }: ZoomBadgeProps) {
  return (
    <div className={classNames("zoom-badge", onFit && "zoom-badge--with-fit")}>
      <span className="zoom-badge__level" role="status">
        {percent}%
      </span>
      {onFit && (
        <Button icon={iconMinimize2} size="xs" onClick={onFit}>
          Fit
        </Button>
      )}
    </div>
  );
}
