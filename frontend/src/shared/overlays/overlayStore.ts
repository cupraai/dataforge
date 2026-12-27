import type { ComponentType } from "react";
import { create } from "zustand";
import { registerStoreReset } from "@/shared/stores/storeRegistry";

export interface OverlayComponentProps {
  onClose: () => void;
}

export interface OverlayOpenOptions {
  /** Stable key to reuse an open singleton overlay instead of stacking a duplicate. */
  key?: string;
  /** Invoked when the overlay closes, after removal from the stack. */
  onClose?: () => void;
}

export interface OverlayHandle<P extends OverlayComponentProps = OverlayComponentProps> {
  id: string;
  close: () => void;
  update: (props: Partial<Omit<P, "onClose">>) => void;
}

export interface OverlayEntry {
  id: string;
  key?: string;
  Component: ComponentType<OverlayComponentProps>;
  props: Record<string, unknown>;
  close: () => void;
  onClose?: () => void;
}

type RequiredKeys<T> = {
  [K in keyof T]-?: Record<string, never> extends Pick<T, K> ? never : K;
}[keyof T];

type OpenArgs<P extends OverlayComponentProps> =
  RequiredKeys<Omit<P, "onClose">> extends never
    ? [props?: Omit<P, "onClose">, options?: OverlayOpenOptions]
    : [props: Omit<P, "onClose">, options?: OverlayOpenOptions];

interface OverlayStoreState {
  entries: readonly OverlayEntry[];
  open: <P extends OverlayComponentProps>(
    Component: ComponentType<P>,
    ...args: OpenArgs<P>
  ) => OverlayHandle<P>;
  update: (id: string, patch: Record<string, unknown>) => void;
  close: (id: string) => void;
  closeTop: () => void;
  clear: () => void;
}

let nextOverlayId = 1;

export const useOverlayStore = create<OverlayStoreState>((set, get) => ({
  entries: [],

  open<P extends OverlayComponentProps>(
    Component: ComponentType<P>,
    ...args: OpenArgs<P>
  ): OverlayHandle<P> {
    const [rawProps, options] = args;
    const props = (rawProps ?? {}) as Record<string, unknown>;
    const key = options?.key;

    if (key) {
      const existing = get().entries.find((entry) => entry.key === key);
      if (existing) {
        set((state) => ({
          entries: state.entries.map((entry) =>
            entry.id === existing.id
              ? {
                  ...entry,
                  Component: Component as ComponentType<OverlayComponentProps>,
                  props: { ...props },
                  onClose: options?.onClose,
                }
              : entry,
          ),
        }));
        return {
          id: existing.id,
          close: existing.close,
          update: (patch) => get().update(existing.id, patch),
        };
      }
    }

    const id = `overlay-${nextOverlayId++}`;
    const close = () => get().close(id);
    const entry: OverlayEntry = {
      id,
      key,
      Component: Component as ComponentType<OverlayComponentProps>,
      props: { ...props },
      close,
      onClose: options?.onClose,
    };
    set((state) => ({ entries: [...state.entries, entry] }));

    return {
      id,
      close,
      update: (patch) => get().update(id, patch),
    };
  },

  update(id, patch) {
    set((state) => ({
      entries: state.entries.map((entry) =>
        entry.id === id ? { ...entry, props: { ...entry.props, ...patch } } : entry,
      ),
    }));
  },

  close(id) {
    const target = get().entries.find((entry) => entry.id === id);
    if (!target) return;
    set((state) => ({ entries: state.entries.filter((entry) => entry.id !== id) }));
    target.onClose?.();
  },

  closeTop() {
    const top = get().entries.at(-1);
    if (top) get().close(top.id);
  },

  clear() {
    const current = get().entries;
    if (current.length === 0) return;
    set({ entries: [] });
    for (let index = current.length - 1; index >= 0; index -= 1) {
      current[index].onClose?.();
    }
  },
}));

registerStoreReset(() => {
  nextOverlayId = 1;
  useOverlayStore.setState({ entries: [] });
});

/** Imperative overlay API: `overlays.open(Dialog, props)` replaces shell dialog state. */
export const overlays = {
  open<P extends OverlayComponentProps>(
    Component: ComponentType<P>,
    ...args: OpenArgs<P>
  ): OverlayHandle<P> {
    return useOverlayStore.getState().open(Component, ...args);
  },
  close(id: string): void {
    useOverlayStore.getState().close(id);
  },
  closeTop(): void {
    useOverlayStore.getState().closeTop();
  },
  clear(): void {
    useOverlayStore.getState().clear();
  },
};

export function useOverlayEntries(): readonly OverlayEntry[] {
  return useOverlayStore((state) => state.entries);
}

export function useHasOpenOverlay(): boolean {
  return useOverlayStore((state) => state.entries.length > 0);
}

export function useOverlayCount(): number {
  return useOverlayStore((state) => state.entries.length);
}
