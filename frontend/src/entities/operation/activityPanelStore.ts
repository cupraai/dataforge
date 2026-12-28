import { create } from "zustand";
import { registerStoreReset } from "@/shared/stores/storeRegistry";
import type { Job } from "@/shared/types";

export type ActivityTab = "jobs" | "training" | "notifications";

interface ActivityPanelStoreState {
  open: boolean;
  tab: ActivityTab;
  /** Job requested by `showJob`, kept until the panel scrolls its card into view. */
  focusedJobId: string | null;
  /** Timestamp of the last close/tab leave; null until hydrated from localStorage. */
  seenAtMs: number | null;
  /** Active Jobs tab filter predicate, or null when every job is shown. */
  shownJobFilter: ((job: Job) => boolean) | null;
  openActivity: (tab?: ActivityTab) => void;
  openDrawer: () => void;
  closeDrawer: () => void;
  toggleDrawer: () => void;
  setTab: (tab: ActivityTab) => void;
  showJob: (jobId: string) => void;
  clearFocusedJob: () => void;
  setSeenAtMs: (seenAtMs: number) => void;
  setShownJobFilter: (isShown: ((job: Job) => boolean) | null) => void;
}

export const useActivityPanelStore = create<ActivityPanelStoreState>((set) => ({
  open: false,
  tab: "jobs",
  focusedJobId: null,
  seenAtMs: null,
  shownJobFilter: null,

  openActivity(tab = "jobs") {
    set({ tab, open: true });
  },

  openDrawer() {
    set({ tab: "jobs", open: true });
  },

  closeDrawer() {
    set({ open: false });
  },

  toggleDrawer() {
    set((state) => ({ open: !state.open }));
  },

  setTab(tab) {
    set({ tab });
  },

  showJob(jobId) {
    set({ focusedJobId: jobId, tab: "jobs", open: true });
  },

  clearFocusedJob() {
    set({ focusedJobId: null });
  },

  setSeenAtMs(seenAtMs) {
    set({ seenAtMs });
  },

  setShownJobFilter(isShown) {
    set({ shownJobFilter: isShown });
  },
}));

registerStoreReset(() => {
  useActivityPanelStore.setState({
    open: false,
    tab: "jobs",
    focusedJobId: null,
    seenAtMs: null,
    shownJobFilter: null,
  });
});

export function useActivityOpen(): boolean {
  return useActivityPanelStore((state) => state.open);
}

export function useActivityTab(): ActivityTab {
  return useActivityPanelStore((state) => state.tab);
}

export function useFocusedJobId(): string | null {
  return useActivityPanelStore((state) => state.focusedJobId);
}

export function useActivitySeenAtMs(): number | null {
  return useActivityPanelStore((state) => state.seenAtMs);
}
