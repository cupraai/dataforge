import { qualityCheckLabel } from "@/entities/asset/model/quality";
import { iconOctagonAlert } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import type { GalleryItem } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { Icon } from "@/shared/ui/Icon";
import { Tooltip } from "@/shared/ui/Tooltip";
import { FindingsCard } from "@/shared/ui/FindingsCard";

interface QualityFindingsProps {
  item: GalleryItem;
  keeping: boolean;
  disabled: boolean;
  error: string | null;
  onKeep: () => void;
  /** Opens the quality review, where the file can be edited or deleted. */
  onReview?: () => void;
}

/** The open file's quality findings; only the symbol of a problem is red. */
export function QualityFindings({
  item,
  keeping,
  disabled,
  error,
  onKeep,
  onReview,
}: QualityFindingsProps) {
  const findings = item.review.quality_findings;
  const summary =
    findings.length === 1 ? "1 quality finding" : `${findings.length} quality findings`;

  return (
    <FindingsCard
      label={`Quality findings for ${item.file.name}`}
      summary={summary}
      actions={
        <>
          {onReview && (
            <Tooltip content="Edit or delete it in the quality review">
              <Button variant="text" size="xs" disabled={disabled} onClick={onReview}>
                Review
              </Button>
            </Tooltip>
          )}
          <Tooltip content="Keep the file as it is and clear its quality findings">
            <Button size="xs" busy={keeping} disabled={disabled} onClick={onKeep}>
              Keep
            </Button>
          </Tooltip>
        </>
      }
      error={error}
    >
      <ul className="findings-card__entries">
        {findings.map((finding) => (
          <li
            key={finding.check}
            className={classNames(
              "findings-card__entry",
              finding.severity === "error" && "findings-card__entry--bad",
            )}
          >
            <Icon icon={iconOctagonAlert} className="findings-card__entry-icon" />
            <div className="findings-card__entry-body">
              <strong className="findings-card__entry-title">{qualityCheckLabel(finding)}</strong>
              <p className="findings-card__entry-message">{finding.message}</p>
            </div>
          </li>
        ))}
      </ul>
    </FindingsCard>
  );
}
