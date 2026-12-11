import { useMemo } from "react";
import { cleanFindings, issueGroups } from "@/features/gallery/lib/issues";
import { iconCircleCheck, iconMessageWarning, iconTriangleAlert } from "@/shared/icons";
import { SHORTCUTS } from "@/shared/lib/shortcuts";
import type { GalleryItem } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { Tooltip } from "@/shared/ui/Tooltip";
import { FindingsCard } from "./FindingsCard";

interface CaptionFindingsProps {
  item: GalleryItem;
  expanded: boolean;
  onToggle: () => void;
  resolving: boolean;
  disabled: boolean;
  error: string | null;
  onMarkResolved: () => void;
  /** Opens the issue resolver on this file. */
  onReview?: () => void;
}

function countLabel(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** The open file's caption findings, so a review pass needs no extra dialog. */
export function CaptionFindings({
  item,
  expanded,
  onToggle,
  resolving,
  disabled,
  error,
  onMarkResolved,
  onReview,
}: CaptionFindingsProps) {
  const { fixes, ruleHits, groups } = useMemo(() => {
    const fixes = cleanFindings(item.issue_fixes);
    const ruleHits = cleanFindings(item.rule_findings);
    return { fixes, ruleHits, groups: issueGroups(item, fixes, ruleHits, false) };
  }, [item]);
  const summary =
    [
      fixes.length > 0 && countLabel(fixes.length, "suggested change", "suggested changes"),
      ruleHits.length > 0 && countLabel(ruleHits.length, "rule hit", "rule hits"),
    ]
      .filter(Boolean)
      .join(" · ") || "Caption issue";
  const stale = groups.some((group) => group.stale);

  return (
    <FindingsCard
      label={`Caption findings for ${item.name}`}
      icon={iconTriangleAlert}
      summary={summary}
      expanded={expanded}
      onToggle={onToggle}
      toggleDisabled={groups.length === 0}
      aside={stale && <span className="findings-card__stale">Caption changed since the check</span>}
      actions={
        <>
          {onReview && (
            <Tooltip content="Correct it in the issue resolver">
              <Button
                icon={iconMessageWarning}
                size="xs"
                disabled={disabled}
                onClick={onReview}
                aria-label={`Review caption issue for ${item.name}`}
              >
                Review
              </Button>
            </Tooltip>
          )}
          <Tooltip
            content="Save the caption and clear its findings"
            shortcut={SHORTCUTS.markResolved}
          >
            <Button
              icon={iconCircleCheck}
              size="xs"
              busy={resolving}
              disabled={disabled}
              onClick={onMarkResolved}
            >
              Resolve
            </Button>
          </Tooltip>
        </>
      }
      preview={groups[0]?.entries[0] ?? "The issue file could not be read."}
      error={error}
    >
      {groups.map((group) => (
        <div key={group.label} className="findings-card__group">
          <span className="findings-card__label">{group.label}</span>
          <ol className="findings-card__list">
            {group.entries.map((entry) => (
              <li key={entry}>{entry}</li>
            ))}
          </ol>
        </div>
      ))}
    </FindingsCard>
  );
}
