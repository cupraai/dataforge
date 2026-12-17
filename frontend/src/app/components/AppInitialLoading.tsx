import { AnvilBuddy } from "@/shared/ui/AnvilBuddy";

export function AppInitialLoading() {
  return (
    <div className="app-initial-loading" role="status" aria-live="polite" aria-busy="true">
      <div className="app-initial-loading__glow" aria-hidden="true">
        <AnvilBuddy animation="loading" className="app-initial-loading__anvil-buddy" />
      </div>
      <p className="app-initial-loading__label">Loading...</p>
    </div>
  );
}
