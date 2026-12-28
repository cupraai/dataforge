import { useMemo } from "react";
import { cleanFindings, issueGroups, splitFlaggedPhrase } from "@/entities/asset/model/issues";
import { iconMessageSquareSquiggle, iconMessageSquareWarning } from "@/shared/icons";
import { SHORTCUTS } from "@/shared/lib/shortcuts";
import type { GalleryItem } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { Icon } from "@/shared/ui/Icon";
import { Tooltip } from "@/shared/ui/Tooltip";
import { FindingsCard } from "@/shared/ui/FindingsCard";

interface CaptionFindingsProps {
  item: GalleryItem;
  resolving: boolean;
  disabled: boolean;
  error: string | null;
  onMarkResolved: () => void;
  /** Opens the issue resolver on this file. */
  onReview?: () => void;
}

/** A finding with the wording it is about in bold. */
function FindingText({ text }: { text: string }) {
  const [before, phrase, after] = splitFlaggedPhrase(text);
  return (
    <span>
      {before}
      {phrase && <b>{phrase}</b>}
      {after}
    </span>
  );
}

/** The open file's caption findings, so a review pass needs no extra dialog. */
export function CaptionFindings({
  item,
  resolving,
  disabled,
  error,
  onMarkResolved,
  onReview,
}: CaptionFindingsProps) {
  const { fixes, ruleHits, groups } = useMemo(() => {
    const fixes = cleanFindings(item.review.issue_fixes);
    const ruleHits = cleanFindings(item.review.rule_findings);
    return { fixes, ruleHits, groups: issueGroups(item, fixes, ruleHits, false) };
  }, [item]);

  const total = fixes.length + ruleHits.length;
  const summary =
    total === 1 ? "1 caption issue" : total > 1 ? `${total} caption issues` : "Caption issue";
  const stale = groups.some((group) => group.stale);

  return (
    <FindingsCard
      label={`Caption findings for ${item.file.name}`}
      summary={summary}
      aside={stale && <span className="findings-card__stale">Caption changed</span>}
      actions={
        <>
          {onReview && (
            <Tooltip content="Correct it in the issue resolver">
              <Button
                variant="text"
                size="xs"
                disabled={disabled}
                onClick={onReview}
                aria-label={`Review caption issue for ${item.file.name}`}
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
              size="xs"
              shortcut={SHORTCUTS.markResolved}
              busy={resolving}
              disabled={disabled}
              onClick={onMarkResolved}
            >
              Resolve
            </Button>
          </Tooltip>
        </>
      }
      error={error}
    >
      {groups.length > 0 ? (
        <ul className="findings-card__entries">
          {groups.flatMap((group) => {
            const isRule = group.label.toLowerCase().includes("rule");
            const icon = isRule ? iconMessageSquareSquiggle : iconMessageSquareWarning;
            return group.entries.map((entry) => (
              <li key={`${group.label}:${entry}`} className="findings-card__entry">
                <Icon icon={icon} className="findings-card__entry-icon" />
                <FindingText text={entry} />
              </li>
            ));
          })}
        </ul>
      ) : (
        <p className="findings-card__preview">The issue file could not be read.</p>
      )}
    </FindingsCard>
  );
}
