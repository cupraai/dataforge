import { create } from "zustand";
import type { AutomationActions } from "@/entities/operation/automationActions";
import type { EmbeddedGenerateWorkflow } from "@/entities/operation/types";
import { registerStoreReset } from "@/shared/stores/storeRegistry";
import type { OperationId } from "@/shared/types";

export interface FolderAutomationSnapshot {
  actions: AutomationActions;
  openJobSheet: (jobType?: OperationId) => void;
  requestStart: (
    jobType: OperationId,
    explicitPaths?: string[],
    explicitKind?: "selected" | "visible",
    initialSettings?: unknown,
  ) => void;
  openEmbeddedGenerate: (workflow: EmbeddedGenerateWorkflow) => void;
}

interface FolderAutomationStoreState {
  snapshot: FolderAutomationSnapshot | null;
  setSnapshot: (snapshot: FolderAutomationSnapshot | null) => void;
}

/** Holds the active folder's automation host so leaf consumers subscribe without AppContent. */
export const useFolderAutomationStore = create<FolderAutomationStoreState>((set) => ({
  snapshot: null,
  setSnapshot(snapshot) {
    set({ snapshot });
  },
}));

registerStoreReset(() => {
  useFolderAutomationStore.setState({ snapshot: null });
});

export function useFolderAutomationSnapshot(): FolderAutomationSnapshot | null {
  return useFolderAutomationStore((state) => state.snapshot);
}
