import { lazy, type ComponentProps } from "react";
import { overlays } from "@/shared/overlays/overlayStore";
import type { NewStudioProjectDialog } from "./components/NewStudioProjectDialog";

type NewStudioProjectOptions = Omit<ComponentProps<typeof NewStudioProjectDialog>, "onClose">;

const LazyNewStudioProjectDialog = lazy(() =>
  import("./components/NewStudioProjectDialog").then((module) => ({
    default: module.NewStudioProjectDialog,
  })),
);

export function openNewStudioProject(options: NewStudioProjectOptions): void {
  overlays.open(LazyNewStudioProjectDialog, options, { key: "new-studio-project" });
}
