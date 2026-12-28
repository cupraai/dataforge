const resetters = new Set<() => void>();

/** Registers a Zustand store reset callback invoked between test runs. */
export function registerStoreReset(reset: () => void): void {
  resetters.add(reset);
}

/** Resets every registered Zustand store back to its initial state. */
export function resetAllStores(): void {
  for (const reset of resetters) {
    reset();
  }
}
