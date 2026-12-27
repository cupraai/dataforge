import { useCallback, useState, type RefObject } from "react";
import {
  makeCompatibleCopy,
  probeVideoProjectSource,
} from "@/features/videoEditor/api/videoProjects";
import type { VideoProjectState } from "@/features/videoEditor/hooks/useVideoProject";
import { placeSources, replaceClip, type ReplacePolicy } from "@/features/videoEditor/lib/assembly";
import { notice, type EditorNotice } from "@/features/videoEditor/lib/editorNotice";
import type { NotedResult } from "@/features/videoEditor/lib/ripple";
import type { SourceRange } from "@/features/videoEditor/lib/sourceMonitor";
import type { Project } from "@/features/videoEditor/lib/timeline";
import { formatApiError } from "@/shared/api/http";
import type { VideoProjectSource, VideoProjectSourceInfo } from "@/shared/types";

interface ProjectSourcesOptions {
  state: VideoProjectState;
  /** Read by edits that wait on the server, so they act on the latest project. */
  projectRef: RefObject<Project>;
  apply: (result: NotedResult) => boolean;
  say: (message: EditorNotice) => void;
  /** Told the clips just placed and where they end. */
  onPlaced: (ids: string[], end: number) => void;
}

interface PlaceOptions {
  /** Timeline seconds, on the frame grid. */
  start: number;
  /** A drop names its track; otherwise the first free one takes each file. */
  trackId?: string;
  /** Opens room on every track instead of looking for a free one. */
  insert?: boolean;
  /** The part of the file to use, for a single one. */
  range?: SourceRange;
}

const marksOf = (range: SourceRange | undefined) => ({
  rangeIn: range?.start,
  rangeOut: range?.end ?? undefined,
});

/** Bringing files into the project, and relinking or converting the ones it has. */
export function useProjectSources({
  state,
  projectRef,
  apply,
  say,
  onPlaced,
}: ProjectSourcesOptions) {
  const { project } = state;
  const [busy, setBusy] = useState(false);
  const [converting, setConverting] = useState<ReadonlySet<string>>(new Set());

  /** Sources new to the project are recorded as found where they were just read. */
  const noteSources = useCallback(
    (next: Project, infos: readonly VideoProjectSourceInfo[]) => {
      const known = new Set(state.sources.map((status) => status.source_id));
      const added = infos.flatMap(({ name, path }) => {
        const source = next.sources.find((item) => item.name === name);
        if (!source || known.has(source.id)) return [];
        known.add(source.id);
        return [{ source_id: source.id, state: "ok" as const, path }];
      });
      if (added.length > 0) state.setSources([...state.sources, ...added]);
    },
    [state],
  );

  const run = useCallback(
    async (work: () => Promise<void>) => {
      setBusy(true);
      try {
        await work();
      } catch (caught) {
        say(notice.error(formatApiError(caught)));
      } finally {
        setBusy(false);
      }
    },
    [say],
  );

  /** Places files one after another, in the order given: all of them or none. */
  const place = useCallback(
    (paths: readonly string[], { start, trackId, insert, range }: PlaceOptions) =>
      run(async () => {
        const infos = await Promise.all(paths.map(probeVideoProjectSource));
        const takes = infos.map((info) => ({ info, ...marksOf(range) }));
        const result = placeSources(projectRef.current, takes, { start, trackId, insert });
        if (!apply(result) || !result.project) return;
        noteSources(result.project, infos);
        // A video's own sound comes along without being chosen, as when the video is clicked.
        const placed = new Set(result.placed);
        const pictures = new Set(
          result.project.clips
            .filter((clip) => placed.has(clip.id) && clip.kind !== "audio")
            .map((clip) => clip.link_id),
        );
        const chosen = result.project.clips.filter(
          (clip) =>
            placed.has(clip.id) &&
            !(clip.kind === "audio" && clip.link_id && pictures.has(clip.link_id)),
        );
        onPlaced(
          chosen.map((clip) => clip.id),
          result.end ?? start,
        );
      }),
    [apply, noteSources, onPlaced, projectRef, run],
  );

  /** Puts the marked part of a file in the clip's place. */
  const replace = useCallback(
    (path: string, clipId: string, policy: ReplacePolicy, range: SourceRange, then: () => void) =>
      run(async () => {
        const info = await probeVideoProjectSource(path);
        const result = replaceClip(projectRef.current, clipId, {
          info,
          policy,
          ...marksOf(range),
        });
        if (!apply(result) || !result.project) return;
        noteSources(result.project, [info]);
        then();
      }),
    [apply, noteSources, projectRef, run],
  );

  const resolve = useCallback(
    (sourceId: string, path: string) =>
      run(async () => {
        const info = await probeVideoProjectSource(path);
        if (project.sources.some((item) => item.id !== sourceId && item.name === info.name)) {
          say(
            notice.refusal(`${info.name} is already a file of this project; choose another one.`),
          );
          return;
        }
        const relink = (source: VideoProjectSource): VideoProjectSource =>
          source.id === sourceId
            ? {
                ...source,
                name: info.name,
                size: info.size,
                modified_us: info.modified_us,
                duration: info.duration ?? null,
                width: info.width ?? null,
                height: info.height ?? null,
                frame_rate: info.frame_rate ?? null,
                has_audio: info.has_audio,
              }
            : source;
        state.amend((current) => ({ ...current, sources: current.sources.map(relink) }));
        state.setSources(
          state.sources.map((status) =>
            status.source_id === sourceId ? { ...status, state: "ok", path: info.path } : status,
          ),
        );
      }),
    [project, run, say, state],
  );

  /** Writes an H.264 copy of a source the browser cannot play, and relinks the project to it. */
  const convert = useCallback(
    async (sourceId: string) => {
      const status = state.sources.find((item) => item.source_id === sourceId);
      if (!status) return;
      setConverting((current) => new Set([...current, sourceId]));
      try {
        const copy = await makeCompatibleCopy(status.path);
        await resolve(sourceId, copy.path);
      } catch (caught) {
        say(notice.error(formatApiError(caught)));
      } finally {
        setConverting((current) => new Set([...current].filter((id) => id !== sourceId)));
      }
    },
    [resolve, say, state.sources],
  );

  return { busy, converting, place, replace, resolve, convert };
}
