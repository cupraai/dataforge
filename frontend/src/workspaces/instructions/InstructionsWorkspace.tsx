import { lazy, Suspense, type RefObject } from "react";
import type { InstructionKind } from "@/entities/caption/folderInstructions";
import type { WorkspaceTransition } from "@/shared/hooks/useWorkspaceTransitions";
import type { GalleryItem, InstructionFileResponse, OperationId } from "@/shared/types";

const FolderInstructionsView = lazy(() =>
  import("@/workspaces/instructions/FolderInstructionsView").then((module) => ({
    default: module.FolderInstructionsView,
  })),
);

interface InstructionsWorkspaceProps {
  folderPath: string;
  items: GalleryItem[];
  doc: InstructionKind;
  onDocChange: (doc: InstructionKind) => void;
  onSaved: (kind: InstructionKind, saved: InstructionFileResponse) => void;
  onRequestJob: (jobType: OperationId) => void;
  transitionRef: RefObject<WorkspaceTransition | null>;
}

/** Lazy-loaded Instructions workspace wrapper. */
export function InstructionsWorkspace({
  folderPath,
  items,
  doc,
  onDocChange,
  onSaved,
  onRequestJob,
  transitionRef,
}: InstructionsWorkspaceProps) {
  return (
    <Suspense fallback={null}>
      <FolderInstructionsView
        key={folderPath}
        folderPath={folderPath}
        items={items}
        doc={doc}
        onDocChange={onDocChange}
        onSaved={onSaved}
        onRequestJob={onRequestJob}
        transitionRef={transitionRef}
      />
    </Suspense>
  );
}
