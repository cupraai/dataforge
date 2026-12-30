import { useEffect, useState } from "react";
import { openStudioProject } from "@/entities/project/api/studioProjects";
import type { EditorActivity } from "@/entities/project/editorActivity";
import { ProjectOpening } from "@/entities/project/ui/ProjectOpening";
import { formatApiError } from "@/shared/api/http";
import { useChanged } from "@/shared/hooks/useChanged";
import { iconBookImage } from "@/shared/icons";
import type { GalleryItem, StudioProjectDocument } from "@/shared/types";
import { StudioSession } from "./StudioSession";

export interface StudioWorkspaceProps {
  /** The project's file. */
  path: string;
  /** The media in the project's folder; null while they are being listed. */
  items: readonly GalleryItem[] | null;
  activity?: EditorActivity;
  /** True when the opening screen is already showing (direct load or Suspense handoff). */
  instantOpening?: boolean;
  onExit: () => void;
  /** Told the project's file once it is another one, so the address reopens it. */
  onRelocate?: (path: string) => void;
  /** Moves the app to a project's folder first, as if opened from its gallery. */
  onOpenProject?: (path: string) => Promise<void>;
  /** Leaves for the video editor, which opens a project made of the takes. */
  onOpenVideoProject: (path: string) => void;
  /** Leaves for a folder in the gallery. */
  onShowFolder: (path: string) => void;
}

/** Reads the project, then hands over to the session that edits it. */
export function StudioWorkspace({ path, instantOpening, ...session }: StudioWorkspaceProps) {
  const [document, setDocument] = useState<StudioProjectDocument | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (useChanged(path)) {
    setDocument(null);
    setError(null);
  }
  useEffect(() => {
    let live = true;
    openStudioProject(path)
      .then((loaded) => {
        if (live) setDocument(loaded);
      })
      .catch((caught: unknown) => {
        if (live) setError(formatApiError(caught));
      });
    return () => {
      live = false;
    };
  }, [path]);

  if (document) return <StudioSession {...session} document={document} />;
  return (
    <ProjectOpening
      block="studio"
      label="Studio"
      icon={iconBookImage}
      error={error && `Studio could not open the project: ${error}`}
      instant={instantOpening}
      onExit={session.onExit}
    />
  );
}
