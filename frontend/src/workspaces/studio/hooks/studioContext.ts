import { createContext, useContext } from "react";
import { useStore } from "zustand";
import type { EditorNotice } from "@/entities/project/editorNotice";
import type {
  ComfyPresetSummary,
  GalleryItem,
  StudioReference,
  StudioWorkflow,
} from "@/shared/types";
import type { StoryEditor } from "@/workspaces/studio/hooks/useStoryEdits";
import type { Setting } from "@/workspaces/studio/lib/settings";
import type { SlotGroup } from "@/workspaces/studio/lib/slots";
import type { StudioView, StudioViewStore } from "@/workspaces/studio/lib/studioView";

/** A workflow of the project with what its preset takes. */
export interface OpenWorkflow {
  workflow: StudioWorkflow;
  /** Null while the presets are being read, and when this one is not among them. */
  preset: ComfyPresetSummary | null;
  groups: readonly SlotGroup[];
  settings: readonly Setting[];
}

export interface StudioContextValue {
  folder: string;
  /** The folder's files by name; null while they are being listed. */
  files: ReadonlyMap<string, GalleryItem> | null;
  references: readonly StudioReference[];
  workflows: ReadonlyMap<string, OpenWorkflow>;
  editor: StoryEditor;
  view: StudioViewStore;
  say: (message: EditorNotice | null) => void;
}

/** What every part of an open project works with; it stays the same while a prompt is typed. */
export const StudioContext = createContext<StudioContextValue | null>(null);

export function useStudio(): StudioContextValue {
  const value = useContext(StudioContext);
  if (!value) throw new Error("Studio's components need an open project");
  return value;
}

export function useStudioView<Selected>(select: (view: StudioView) => Selected): Selected {
  return useStore(useStudio().view, select);
}
