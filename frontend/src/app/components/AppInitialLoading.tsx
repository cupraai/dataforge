import { useState } from "react";
import type { AnvilBuddyAnimation } from "@/shared/anvilBuddy/plays";
import { LOADING_ANIMATIONS } from "@/shared/anvilBuddy/scenes";
import { pickOne } from "@/shared/anvilBuddy/useAnvilBuddyAnimation";
import { prefersReducedMotion } from "@/shared/lib/motion";
import { AnvilBuddy } from "@/shared/ui/AnvilBuddy";

export function AppInitialLoading() {
  const [animation] = useState<AnvilBuddyAnimation>(() =>
    prefersReducedMotion() ? "waiting" : pickOne(LOADING_ANIMATIONS),
  );
  return (
    <div className="app-initial-loading" role="status" aria-live="polite" aria-busy="true">
      <div className="app-initial-loading__glow" aria-hidden="true">
        <AnvilBuddy fade animation={animation} className="app-initial-loading__anvil-buddy" />
      </div>
      <p className="app-initial-loading__label">Loading...</p>
    </div>
  );
}
