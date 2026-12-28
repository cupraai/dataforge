import type { GalleryItem } from "@/shared/types";

export function isResolvableIssueItem(item: GalleryItem): boolean {
  return item.review.has_issue_file;
}

export function listResolvableIssueItems(items: GalleryItem[]): GalleryItem[] {
  return items.filter(isResolvableIssueItem);
}

export function countResolvableIssues(items: GalleryItem[]): number {
  return listResolvableIssueItems(items).length;
}

interface IssueGroup {
  label: string;
  entries: string[];
  /** The findings describe an earlier caption; a rerun of their job brings them up to date. */
  stale: boolean;
}

/** Without a record of the caption a check read, nothing can be said either way. */
function checkedEarlierCaption(item: GalleryItem, checked: string | null | undefined): boolean {
  return checked != null && checked !== item.caption.revision;
}

export function cleanFindings(findings: readonly string[] | undefined): string[] {
  return (findings ?? []).map((finding) => finding.trim()).filter(Boolean);
}

/** The model's suggestions and the rule hits, each marked stale once the caption moved on. */
export function issueGroups(
  item: GalleryItem,
  fixes: string[],
  ruleHits: string[],
  resolved: boolean,
): IssueGroup[] {
  const groups = [
    {
      label: resolved ? "Applied changes" : "Suggested changes",
      entries: fixes,
      stale: !resolved && checkedEarlierCaption(item, item.review.issue_fixes_revision),
    },
    {
      label: "Rule hits",
      entries: ruleHits,
      stale: !resolved && checkedEarlierCaption(item, item.review.rule_findings_revision),
    },
  ];
  return groups.filter((group) => group.entries.length > 0);
}

// The prompt asks for straight quotes; a model can still answer with typographic ones.
const FIRST_QUOTED_SPAN = /["“”„‟]([^"“”„‟]+)["“”„‟]/;

/** The text before, in and after its first quoted span, quotes included. */
export function splitFlaggedPhrase(text: string): [string, string, string] {
  const match = FIRST_QUOTED_SPAN.exec(text);
  if (!match) return [text, "", ""];
  const end = match.index + match[0].length;
  return [text.slice(0, match.index), match[0], text.slice(end)];
}

/** Only the first quoted span: `Replace "x" with "y"` quotes the replacement second. */
export function flaggedCaptionPhrases(fixes: readonly string[]): string[] {
  const phrases: string[] = [];
  const seen = new Set<string>();

  for (const fix of fixes) {
    const phrase = FIRST_QUOTED_SPAN.exec(fix)?.[1]?.trim();
    if (!phrase) continue;

    const key = phrase.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    phrases.push(phrase);
  }

  return phrases;
}
