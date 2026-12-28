import { createContext, useContext } from "react";
import { useStore } from "zustand";
import type { EditorNotice } from "@/entities/project/editorNotice";
import type { GalleryItem, StudioReference } from "@/shared/types";
import type { StudioRenders } from "@/workspaces/studio/hooks/useRenders";
import type { StoryEditor } from "@/workspaces/studio/hooks/useStoryEdits";
import type { OpenWorkflow } from "@/workspaces/studio/lib/openWorkflow";
import type { StudioView, StudioViewStore } from "@/workspaces/studio/lib/studioView";

export interface StudioContextValue {
  folder: string;
  /** The folder's files by name, and the takes as references call them; null while listed. */
  files: ReadonlyMap<string, GalleryItem> | null;
  references: readonly StudioReference[];
  workflows: ReadonlyMap<string, OpenWorkflow>;
  editor: StoryEditor;
  renders: StudioRenders;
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
