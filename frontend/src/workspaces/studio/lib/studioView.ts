import { createStore, type StoreApi } from "zustand";

/** What is being dragged through the project. */
export interface Dragged {
  kind: "reference" | "prompt" | "part";
  id: string;
}

export interface StudioView {
  /** The prompt last worked on. */
  current: string | null;
  /** A prompt or part to bring on screen, and whether to go on typing there. */
  wanted: { id: string; type: boolean } | null;
  /** A part just made, whose name is being asked for. */
  naming: string | null;
  folded: readonly string[];
  dragged: Dragged | null;
  /** The reference pointed at, whose prompts light up. */
  lit: string | null;
}

export type StudioViewStore = StoreApi<StudioView>;

/** What is chosen, folded and dragged in one open project; none of it is saved. */
export function createStudioView(): StudioViewStore {
  return createStore<StudioView>(() => ({
    current: null,
    wanted: null,
    naming: null,
    folded: [],
    dragged: null,
    lit: null,
  }));
}
