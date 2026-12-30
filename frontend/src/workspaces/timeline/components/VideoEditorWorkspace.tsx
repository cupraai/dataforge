import { useEffect, useState } from "react";
import {
  newVideoProject,
  openVideoProject,
  startVideoProject,
} from "@/entities/project/api/videoProjects";
import type { EditorActivity } from "@/entities/project/editorActivity";
import { ProjectOpening } from "@/entities/project/ui/ProjectOpening";
import type { VideoEditorRequest } from "@/entities/project/VideoEditorContext";
import { formatApiError } from "@/shared/api/http";
import { useChanged } from "@/shared/hooks/useChanged";
import { iconClapperboard } from "@/shared/icons";
import type { GalleryItem, VideoProjectDocument } from "@/shared/types";
import { EditorSession } from "./EditorSession";

export interface VideoEditorWorkspaceProps {
  request: VideoEditorRequest;
  /** The current folder's files, which Media offers and relinking chooses from. */
  items: GalleryItem[];
  activity?: EditorActivity;
  /** True when the opening screen is already showing (direct load or Suspense handoff). */
  instantOpening?: boolean;
  onExit: () => void;
  onOpenInGallery: (path: string) => void;
  /** Told the draft once saving makes or changes one, so the address reopens it. */
  onRelocate?: (request: VideoEditorRequest) => void;
  /** Moves the app to the draft's folder first, as if opened from its gallery. */
  onOpenProject?: (path: string) => Promise<void>;
}

/** Loads the starting project, then hands over to the session that edits it. */
export function VideoEditorWorkspace({
  request,
  instantOpening,
  ...session
}: VideoEditorWorkspaceProps) {
  const [document, setDocument] = useState<VideoProjectDocument | null>(null);
  const [error, setError] = useState<string | null>(null);

  const kindChanged = useChanged(request.kind);
  const pathChanged = useChanged(request.path);
  if (kindChanged || pathChanged) {
    setDocument(null);
    setError(null);
  }
  useEffect(() => {
    let live = true;
    const load = { video: startVideoProject, project: openVideoProject, new: newVideoProject }[
      request.kind
    ];
    load(request.path)
      .then((loaded) => {
        if (live) setDocument(loaded);
      })
      .catch((caught: unknown) => {
        if (live) setError(formatApiError(caught));
      });
    return () => {
      live = false;
    };
  }, [request.kind, request.path]);

  if (document) return <EditorSession {...session} document={document} />;
  return (
    <ProjectOpening
      block="video-editor"
      label="Video editor"
      icon={iconClapperboard}
      error={
        error &&
        `The editor could not open ${request.kind === "video" ? "this video" : "the project"}: ${error}`
      }
      instant={instantOpening}
      onExit={session.onExit}
    />
  );
}
