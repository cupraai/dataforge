import { create } from "zustand";
import { registerStoreReset } from "@/shared/stores/storeRegistry";
import type { ActivityTab } from "./jobsActions";

interface ActivityPanelStoreState {
  open: boolean;
  tab: ActivityTab;
  /** Job requested by `showJob`, kept until the panel scrolls its card into view. */
  focusedJobId: string | null;
  openActivity: (tab?: ActivityTab) => void;
  openDrawer: () => void;
  closeDrawer: () => void;
  toggleDrawer: () => void;
  setTab: (tab: ActivityTab) => void;
  showJob: (jobId: string) => void;
  clearFocusedJob: () => void;
}

export const useActivityPanelStore = create<ActivityPanelStoreState>((set) => ({
  open: false,
  tab: "jobs",
  focusedJobId: null,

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
}));

registerStoreReset(() => {
  useActivityPanelStore.setState({
    open: false,
    tab: "jobs",
    focusedJobId: null,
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
