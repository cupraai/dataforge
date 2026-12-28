import { create } from "zustand";
import { registerStoreReset } from "@/shared/stores/storeRegistry";
import type { GallerySession } from "./useGallerySession";

interface GallerySessionStoreState {
  session: GallerySession | null;
  setSession: (session: GallerySession | null) => void;
}

/** Holds the active folder's derived gallery session so leaf hosts subscribe without AppContent. */
export const useGallerySessionStore = create<GallerySessionStoreState>((set) => ({
  session: null,
  setSession(session) {
    set({ session });
  },
}));

registerStoreReset(() => {
  useGallerySessionStore.setState({ session: null });
});

export function useGallerySessionSnapshot(): GallerySession | null {
  return useGallerySessionStore((state) => state.session);
}
