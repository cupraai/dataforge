import { useEffect, useState, type ReactNode } from "react";
import {
  newVideoProject,
  openVideoProject,
  startVideoProject,
} from "@/features/videoEditor/api/videoProjects";
import type { VideoEditorRequest } from "@/features/videoEditor/context/VideoEditorContext";
import { formatApiError } from "@/shared/api/http";
import { useChanged } from "@/shared/hooks/useChanged";
import { iconArrowLeft, iconClapperboard, iconLoader2, iconTriangleAlert } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import type { GalleryItem, VideoProjectDocument } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { DialogShell } from "@/shared/ui/DialogShell";
import { Icon } from "@/shared/ui/Icon";
import { EditorSession } from "./EditorSession";

/** The app's Activity, which the editor shows itself: it covers the gallery's own. */
export interface EditorActivity {
  button: ReactNode;
  /** Following a link to a folder leaves the editor, which saves first. */
  panel: (leave: (then: () => void) => void) => ReactNode;
}

export interface VideoEditorWorkspaceProps {
  request: VideoEditorRequest;
  /** The current folder's files, which Media offers and relinking chooses from. */
  items: GalleryItem[];
  activity?: EditorActivity;
  onExit: () => void;
  onOpenInGallery: (path: string) => void;
  /** Told the draft once saving makes or changes one, so the address reopens it. */
  onRelocate?: (request: VideoEditorRequest) => void;
  /** Moves the app to the draft's folder first, as if opened from its gallery. */
  onOpenProject?: (path: string) => Promise<void>;
}

/** Loads the starting project, then hands over to the session that edits it. */
export function VideoEditorWorkspace({ request, ...session }: VideoEditorWorkspaceProps) {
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
  const { onExit } = session;
  return (
    <DialogShell
      block="video-editor"
      label="Video editor"
      onClose={onExit}
      escape="none"
      scrollLock="video-editor-open"
      enterAnimation="none"
    >
      <div className="video-editor__loading">
        <div className="video-editor__loading-card">
          <span
            className={classNames(
              "video-editor__loading-mark",
              error && "video-editor__loading-mark--error",
            )}
            aria-hidden="true"
          >
            <Icon icon={error ? iconTriangleAlert : iconClapperboard} />
          </span>
          {error ? (
            <>
              <p role="alert">
                The editor could not open {request.kind === "video" ? "this video" : "the project"}:{" "}
                {error}
              </p>
              <Button icon={iconArrowLeft} onClick={onExit} variant="primary" size="sm">
                Back to gallery
              </Button>
            </>
          ) : (
            <p role="status">
              <Icon icon={iconLoader2} spin /> Opening the editor...
            </p>
          )}
        </div>
      </div>
    </DialogShell>
  );
}
