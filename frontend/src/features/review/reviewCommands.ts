import { reviewScopeSuffix, type ReviewScope } from "@/entities/folder/reviewScope";
import { candidateCountPhrase } from "@/features/review/settleAllCandidates";
import { SIDECAR_SWEEP_KINDS, sidecarCountPhrase } from "@/features/review/sidecarSweep";
import type { Command } from "@/shared/commands/command";
import {
  iconCopyCheck,
  iconMessageSquareWarning,
  iconOctagonAlert,
  iconSquareSplitHorizontal,
  iconTrash2,
} from "@/shared/icons";
import type { SidecarKind } from "@/shared/types";

/** A row appears only while its callback is set; the host sets one only when there is work. */
export interface ReviewCommandContext {
  /** Named in each row's detail when narrower than the folder. */
  scope?: ReviewScope;
  issueCount: number;
  onResolveIssues?: () => void;
  duplicateGroupCount: number;
  onResolveDuplicates?: () => void;
  qualityCount: number;
  onReviewQuality?: () => void;
  candidateCount: number;
  onReviewCandidates?: () => void;
}

export const REVIEW_COMMANDS: readonly Command<ReviewCommandContext>[] = [
  {
    id: "cmd:resolve-issues",
    title: () => "Resolve caption issues",
    section: "review",
    icon: iconMessageSquareWarning,
    end: (context) => `${context.issueCount}${reviewScopeSuffix(context.scope)}`,
    detail: (context) => `${context.issueCount} flagged${reviewScopeSuffix(context.scope)}`,
    keywords: "fix captions problems flagged findings warnings verify review",
    state: (context) => (context.onResolveIssues ? "enabled" : "hidden"),
    run: (context) => context.onResolveIssues?.(),
  },
  {
    id: "cmd:resolve-duplicates",
    title: () => "Resolve duplicates",
    section: "review",
    icon: iconCopyCheck,
    end: (context) => `${context.duplicateGroupCount}${reviewScopeSuffix(context.scope)}`,
    detail: (context) =>
      `${context.duplicateGroupCount} group${context.duplicateGroupCount === 1 ? "" : "s"}${reviewScopeSuffix(context.scope)}`,
    keywords: "dedupe near identical similar copies clones compare review",
    state: (context) => (context.onResolveDuplicates ? "enabled" : "hidden"),
    run: (context) => context.onResolveDuplicates?.(),
  },
  {
    id: "cmd:review-quality",
    title: () => "Review quality findings",
    section: "review",
    icon: iconOctagonAlert,
    end: (context) => `${context.qualityCount}${reviewScopeSuffix(context.scope)}`,
    detail: (context) => `${context.qualityCount} flagged${reviewScopeSuffix(context.scope)}`,
    keywords: "check quality blur noise soft compression training lora unusable keep delete",
    state: (context) => (context.onReviewQuality ? "enabled" : "hidden"),
    run: (context) => context.onReviewQuality?.(),
  },
  {
    id: "cmd:review-candidates",
    title: () => "Review candidates",
    section: "review",
    icon: iconSquareSplitHorizontal,
    end: (context) => `${context.candidateCount}${reviewScopeSuffix(context.scope)}`,
    detail: (context) => `${context.candidateCount} waiting${reviewScopeSuffix(context.scope)}`,
    keywords:
      "comfyui upscale upscaled staging staged accept reject approve compare before after side by side",
    state: (context) => (context.onReviewCandidates ? "enabled" : "hidden"),
    run: (context) => context.onReviewCandidates?.(),
  },
];

export interface SettleAllCandidatesCommandContext {
  hasFolder: boolean;
  count: number;
  fromSelection: boolean;
  busy: boolean;
  onAccept: () => void;
  onDelete: () => void;
}

function settleAllCandidatesDetail(count: number, fromSelection: boolean): string {
  if (fromSelection) {
    return count === 0
      ? "No candidates in the selection"
      : `${candidateCountPhrase(count)} in the selection`;
  }
  if (count === 0) return "No candidates waiting";
  return `${candidateCountPhrase(count)} waiting`;
}

function settleCandidatesState(context: SettleAllCandidatesCommandContext) {
  if (!context.hasFolder) return "hidden" as const;
  if (context.busy) return { disabled: "Settling candidates" };
  if (context.count === 0) {
    return { disabled: settleAllCandidatesDetail(0, context.fromSelection) };
  }
  return "enabled" as const;
}

export const SETTLE_ALL_CANDIDATES_COMMANDS: readonly Command<SettleAllCandidatesCommandContext>[] =
  [
    {
      id: "cmd:accept-all-candidates",
      title: (context) =>
        context.fromSelection ? "Accept selected candidates" : "Accept all staged candidates",
      section: "review",
      icon: iconSquareSplitHorizontal,
      end: (context) => String(context.count),
      detail: (context) => settleAllCandidatesDetail(context.count, context.fromSelection),
      keywords:
        "comfyui upscale upscaled staging staged approve apply keep publish replace bulk batch",
      state: settleCandidatesState,
      run: (context) => context.onAccept(),
    },
    {
      id: "cmd:delete-all-candidates",
      title: (context) =>
        context.fromSelection ? "Delete selected candidates" : "Delete all staged candidates",
      section: "review",
      icon: iconTrash2,
      end: (context) => String(context.count),
      detail: (context) => settleAllCandidatesDetail(context.count, context.fromSelection),
      keywords:
        "comfyui upscale upscaled staging staged reject discard remove erase trash recycle bin bulk batch",
      danger: true,
      state: settleCandidatesState,
      run: (context) => context.onDelete(),
    },
  ];

const SIDECAR_SWEEP_META: Record<SidecarKind, { label: string; keywords: string }> = {
  issue: {
    label: "Delete all .issue.json files",
    keywords:
      "sidecar caption issues verify findings flags warnings clear remove sweep cleanup purge",
  },
  duplicate: {
    label: "Delete all .duplicate.json files",
    keywords: "sidecar duplicates dedupe findings flags clear remove sweep cleanup purge",
  },
  quality: {
    label: "Delete all .quality.json files",
    keywords: "sidecar quality check findings flags blur noise clear remove sweep cleanup purge",
  },
  empty_caption: {
    label: "Delete empty caption files",
    keywords: "blank caption txt sidecar clear remove sweep cleanup purge",
  },
};

function sidecarSweepDetail(kind: SidecarKind, count: number): string {
  if (count === 0) return "Nothing to delete";
  return sidecarCountPhrase(kind, count);
}

export interface SidecarSweepCommandContext {
  hasFolder: boolean;
  counts: Record<SidecarKind, number>;
  busy: boolean;
  onSweep: (kind: SidecarKind) => void;
}

export const SIDECAR_SWEEP_COMMANDS: readonly Command<SidecarSweepCommandContext>[] =
  SIDECAR_SWEEP_KINDS.map((kind) => ({
    id: `cmd:delete-${kind}-sidecars`,
    title: () => SIDECAR_SWEEP_META[kind].label,
    section: "review",
    icon: iconTrash2,
    end: (context) => String(context.counts[kind]),
    detail: (context) => sidecarSweepDetail(kind, context.counts[kind]),
    keywords: SIDECAR_SWEEP_META[kind].keywords,
    danger: true,
    state: (context) => {
      if (!context.hasFolder) return "hidden";
      if (context.busy) return { disabled: "Deleting sidecar files" };
      if (context.counts[kind] === 0) return { disabled: "Nothing to delete" };
      return "enabled";
    },
    run: (context) => context.onSweep(kind),
  }));
