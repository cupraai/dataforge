import { BrandMark } from "@/shared/ui/BrandMark";

export function AppInitialLoading() {
  return (
    <div className="app-initial-loading" role="status" aria-live="polite" aria-busy="true">
      <div className="app-initial-loading__mark" aria-hidden="true">
        <BrandMark animation="loading" className="app-initial-loading__logo" />
      </div>
      <p className="app-initial-loading__label">Loading...</p>
    </div>
  );
}
