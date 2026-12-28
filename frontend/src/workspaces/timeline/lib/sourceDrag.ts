import type { EditorMediaKind } from "@/entities/project/mediaKinds";

/** Drag-and-drop payload type of files from Media: their paths, as JSON. */
export const SOURCE_DRAG_TYPE = "application/x-dataforge-editor-source";

export interface DraggedSource {
  path: string;
  kind: EditorMediaKind;
  /** Null for a still, and for a file whose length is not known yet. */
  duration: number | null;
}

/** A browser hides the payload until the drop, so the timeline reads what is over it here. */
let dragged: readonly DraggedSource[] = [];

export function setDraggedSources(sources: readonly DraggedSource[]): void {
  dragged = sources;
}

export function draggedSources(): readonly DraggedSource[] {
  return dragged;
}

export function readDroppedPaths(transfer: Pick<DataTransfer, "getData">): string[] {
  const payload = transfer.getData(SOURCE_DRAG_TYPE);
  if (!payload) return [];
  const paths: unknown = JSON.parse(payload);
  return Array.isArray(paths) ? paths.filter((path) => typeof path === "string") : [];
}
