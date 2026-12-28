import type { CandidateReviewEntry } from "@/entities/asset/model/candidateReview";
import type { ReviewQueueId } from "@/entities/navigation/folderHistory";
import {
  iconCopyCheck,
  iconMessageSquareWarning,
  iconOctagonAlert,
  iconSquareSplitHorizontal,
  type AppIcon,
} from "@/shared/icons";
import type { DuplicateGroup, GalleryItem, OperationId } from "@/shared/types";

export interface QueueMeta {
  id: ReviewQueueId;
  label: string;
  emptyTitle: string;
  icon: AppIcon;
  startJobType: OperationId;
  startJobLabel: string;
}

export const QUEUE_META: Record<ReviewQueueId, QueueMeta> = {
  issues: {
    id: "issues",
    label: "Caption issues",
    emptyTitle: "No caption issues",
    icon: iconMessageSquareWarning,
    startJobType: "verify_captions",
    startJobLabel: "Verify captions...",
  },
  duplicates: {
    id: "duplicates",
    label: "Duplicates",
    emptyTitle: "No duplicate groups",
    icon: iconCopyCheck,
    startJobType: "find_duplicates",
    startJobLabel: "Find duplicates...",
  },
  quality: {
    id: "quality",
    label: "Quality",
    emptyTitle: "No quality findings",
    icon: iconOctagonAlert,
    startJobType: "check_quality",
    startJobLabel: "Check quality...",
  },
  candidates: {
    id: "candidates",
    label: "Candidates",
    emptyTitle: "No pending candidates",
    icon: iconSquareSplitHorizontal,
    startJobType: "comfy_run",
    startJobLabel: "Run ComfyUI workflow...",
  },
};

export const EMPTY_DONE: Record<ReviewQueueId, number> = {
  issues: 0,
  duplicates: 0,
  quality: 0,
  candidates: 0,
};

export const EMPTY_INDICES: Record<ReviewQueueId, number> = {
  issues: 0,
  duplicates: 0,
  quality: 0,
  candidates: 0,
};

export type PendingAction =
  | "resolve-issue"
  | "resolve-duplicate"
  | "dismiss-duplicate"
  | "keep-quality"
  | "delete-quality"
  | "accept-candidate"
  | "reject-candidate"
  | null;

export type ActiveConfirm =
  | { kind: "duplicate-permanent"; group: DuplicateGroup; keepPath: string; discard: GalleryItem[] }
  | { kind: "quality-delete"; item: GalleryItem }
  | { kind: "candidate-discard-edit"; entry: CandidateReviewEntry }
  | null;
