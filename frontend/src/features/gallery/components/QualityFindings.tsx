import { qualityCheckLabel, worstQualitySeverity } from "@/features/gallery/lib/quality";
import { iconOctagonAlert } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import type { GalleryItem } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { Icon } from "@/shared/ui/Icon";
import { Tooltip } from "@/shared/ui/Tooltip";
import { FindingsCard } from "./FindingsCard";

interface QualityFindingsProps {
  item: GalleryItem;
  keeping: boolean;
  disabled: boolean;
  error: string | null;
  onKeep: () => void;
  /** Opens the quality review, where the file can be edited or deleted. */
  onReview?: () => void;
}

/** The open file's quality findings, in the tone of the worst. */
export function QualityFindings({
  item,
  keeping,
  disabled,
  error,
  onKeep,
  onReview,
}: QualityFindingsProps) {
  const findings = item.quality_findings;
  const severity = worstQualitySeverity(findings);
  const summary =
    findings.length === 1 ? "1 quality finding" : `${findings.length} quality findings`;

  return (
    <FindingsCard
      label={`Quality findings for ${item.name}`}
      tone={severity === "error" ? "error" : "warning"}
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
            <span>
              <b>{qualityCheckLabel(finding)}</b> {finding.message}
            </span>
          </li>
        ))}
      </ul>
    </FindingsCard>
  );
}
