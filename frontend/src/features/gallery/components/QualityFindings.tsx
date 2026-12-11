import {
  qualityCheckLabel,
  qualitySummary,
  worstQualitySeverity,
} from "@/features/gallery/lib/quality";
import {
  iconBadgeCheck,
  iconCircleAlert,
  iconCircleCheck,
  iconTriangleAlert,
} from "@/shared/icons";
import type { GalleryItem } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { Tooltip } from "@/shared/ui/Tooltip";
import { FindingsCard } from "./FindingsCard";

interface QualityFindingsProps {
  item: GalleryItem;
  expanded: boolean;
  onToggle: () => void;
  keeping: boolean;
  disabled: boolean;
  error: string | null;
  onKeep: () => void;
  /** Opens the quality review, where the file can be edited or deleted. */
  onReview?: () => void;
}

/** The open file's quality findings, like `CaptionFindings`, in the tone of the worst. */
export function QualityFindings({
  item,
  expanded,
  onToggle,
  keeping,
  disabled,
  error,
  onKeep,
  onReview,
}: QualityFindingsProps) {
  const findings = item.quality_findings;
  const severity = worstQualitySeverity(findings);
  const worst = findings.find((finding) => finding.severity === "error") ?? findings[0];
  const summary =
    findings.length === 1
      ? `Quality: ${qualitySummary(findings)}`
      : `${findings.length} quality findings`;

  return (
    <FindingsCard
      label={`Quality findings for ${item.name}`}
      tone={severity === "error" ? "error" : "warning"}
      icon={severity === "error" ? iconCircleAlert : iconTriangleAlert}
      summary={summary}
      expanded={expanded}
      onToggle={onToggle}
      actions={
        <>
          {onReview && (
            <Tooltip content="Edit or delete it in the quality review">
              <Button icon={iconBadgeCheck} size="xs" disabled={disabled} onClick={onReview}>
                Review
              </Button>
            </Tooltip>
          )}
          <Tooltip content="Keep the file as it is and clear its quality findings">
            <Button
              icon={iconCircleCheck}
              size="xs"
              busy={keeping}
              disabled={disabled}
              onClick={onKeep}
            >
              Keep
            </Button>
          </Tooltip>
        </>
      }
      preview={worst?.message ?? ""}
      error={error}
    >
      <ol className="findings-card__list">
        {findings.map((finding) => (
          <li key={finding.check}>
            <strong>{qualityCheckLabel(finding)}</strong>: {finding.message}
          </li>
        ))}
      </ol>
    </FindingsCard>
  );
}
