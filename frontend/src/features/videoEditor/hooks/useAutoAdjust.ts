import { useState, type RefObject } from "react";
import { withAuto, withoutAuto } from "@/features/gallery/lib/autoAdjust";
import { suggestVideoProjectAdjust } from "@/features/videoEditor/api/videoProjects";
import { notice, type EditorNotice } from "@/features/videoEditor/lib/editorNotice";
import type { SourceLocation } from "@/features/videoEditor/lib/previewEngine";
import {
  clipLabel,
  updateClip,
  type Clip,
  type EditResult,
  type Project,
} from "@/features/videoEditor/lib/timeline";
import { formatApiError } from "@/shared/api/http";

/** The wand: reads a clip's frames as they are now and composes its suggestion onto them. */
export function useAutoAdjust({
  projectRef,
  locations,
  apply,
  say,
}: {
  projectRef: RefObject<Project>;
  locations: ReadonlyMap<string, SourceLocation>;
  apply: (result: EditResult) => boolean;
  say: (message: EditorNotice) => void;
}) {
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const run = async (clip: Clip) => {
    const location = clip.source_id ? locations.get(clip.source_id) : undefined;
    if (!location || location.missing) {
      say(notice.hint("Find this clip's file before using Auto."));
      return;
    }
    setPending((current) => new Set(current).add(clip.id));
    try {
      const { suggestion } = await suggestVideoProjectAdjust({
        path: location.path,
        start: clip.source_in,
        end: clip.kind === "video" ? clip.source_in + clip.duration * clip.speed : null,
        crop: clip.crop ?? null,
      });
      const latest = projectRef.current;
      const current = latest.clips.find((item) => item.id === clip.id);
      if (!current) return;
      const base = current.auto_adjust
        ? withoutAuto(current.adjust, current.auto_adjust)
        : current.adjust;
      const { adjust, autoAdjust } = withAuto(base, suggestion);
      apply(updateClip(latest, clip.id, { adjust, auto_adjust: autoAdjust }));
    } catch (caught) {
      const label = clipLabel(projectRef.current, clip);
      say(notice.error(`Auto could not read ${label}: ${formatApiError(caught)}`));
    } finally {
      setPending((current) => new Set([...current].filter((id) => id !== clip.id)));
    }
  };
  return { pending, run };
}
