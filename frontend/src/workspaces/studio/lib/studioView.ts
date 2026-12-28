import { createStore, type StoreApi } from "zustand";
import type { PromptFilter } from "./standing";

/** What is being dragged through the project. */
export interface Dragged {
  kind: "reference" | "prompt" | "part";
  id: string;
}

/** What fills the window: every prompt with its text, a single one, or the takes in order. */
export type StudioTab = "prompts" | "focus" | "story";

export type FocusPanel = "prompt" | "settings";

export interface StudioView {
  tab: StudioTab;
  /** The prompt last worked on. */
  current: string | null;
  /** A prompt or part to bring on screen, and whether to go on typing there. */
  wanted: { id: string; type: boolean } | null;
  /** A part just made, whose name is being asked for. */
  naming: string | null;
  folded: readonly string[];
  /** Which prompts the list shows. */
  filter: PromptFilter;
  dragged: Dragged | null;
  /** The reference pointed at, whose prompts light up. */
  lit: string | null;
  /** The workflow whose settings were picked, until another prompt is worked on. */
  workflow: string | null;
  /** What the panel beside Focus shows. */
  panel: FocusPanel;
  /** Whether the text that is sent is unfolded beside the prompt in Focus. */
  showsSent: boolean;
}

export type StudioViewStore = StoreApi<StudioView>;

/** What is chosen, folded and dragged in one open project; none of it is saved. */
export function createStudioView(): StudioViewStore {
  const view = createStore<StudioView>(() => ({
    tab: "prompts",
    current: null,
    wanted: null,
    naming: null,
    folded: [],
    filter: "all",
    dragged: null,
    lit: null,
    workflow: null,
    panel: "prompt",
    showsSent: false,
  }));
  view.subscribe((now, before) => {
    if (now.current !== before.current && now.workflow !== null) view.setState({ workflow: null });
  });
  return view;
}
