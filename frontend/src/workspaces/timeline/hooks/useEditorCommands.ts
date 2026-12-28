import { probeVideoProjectSource } from "@/entities/project/api/videoProjects";
import type { VideoProjectState } from "@/workspaces/timeline/hooks/useVideoProject";
import {
  nudgeClips,
  setClipLength,
  setClipsLength,
  setClipStart,
  slipClip,
  trimToPlayhead,
  updateClips,
} from "@/workspaces/timeline/lib/assembly";
import {
  copyClips,
  pastableGroups,
  pasteClips,
  type ClipboardContent,
} from "@/workspaces/timeline/lib/clipboard";
import { setEditorClipboard } from "@/workspaces/timeline/lib/clipboardStore";
import {
  addDissolve,
  removeDissolve,
  setDissolveDuration,
} from "@/workspaces/timeline/lib/dissolves";
import { notice, type EditorNotice } from "@/entities/project/editorNotice";
import { closeGap, deleteAndClose } from "@/workspaces/timeline/lib/gaps";
import { transformPatchAt } from "@/workspaces/timeline/lib/keyframes";
import { addMarker, markerBeside } from "@/workspaces/timeline/lib/markers";
import type { PreviewEngine } from "@/workspaces/timeline/lib/previewEngine";
import type { NotedResult } from "@/workspaces/timeline/lib/ripple";
import {
  clipSelection,
  NOTHING_SELECTED,
  type EditorSelection,
} from "@/workspaces/timeline/lib/selection";
import {
  addTitle,
  clipEnd,
  clipsFrom,
  deleteClips,
  duplicateClips,
  EPSILON,
  linkClips,
  nextNeighbour,
  rippleDelete,
  setClipSpeed,
  snapToFrame,
  splitClips,
  unlinkClips,
  updateClip,
  updateTrack,
  type Clip,
  type EditResult,
  type Project,
  type TimeRange,
  type TrimEdge,
} from "@/workspaces/timeline/lib/timeline";
import { rippleTrimToPlayhead } from "@/workspaces/timeline/lib/trimming";
import type { VideoProjectSourceStatus, VideoProjectTitle } from "@/shared/types";

interface CommandOptions {
  state: VideoProjectState;
  engine: PreviewEngine;
  selection: EditorSelection;
  /** The chosen clips, in the project's order. */
  chosen: Clip[];
  onSelect: (selection: EditorSelection) => void;
  range: TimeRange | null;
  onRange: (range: TimeRange | null) => void;
  clipboard: ClipboardContent | null;
  say: (message: EditorNotice | null) => void;
  /** Goes to a time and shows the timeline there. */
  seek: (time: number) => void;
}

/** Every clip edge and the project's start, in order, for jumping from one cut to the next. */
function cutsOf(project: Project): number[] {
  const cuts = new Set([0]);
  for (const clip of project.clips) {
    cuts.add(clip.start);
    cuts.add(clipEnd(clip));
  }
  return [...cuts].sort((a, b) => a - b);
}

/** What the toolbar, the menus, the keys and the inspector do to the project. */
export function useEditorCommands({
  state,
  engine,
  selection,
  chosen,
  onSelect,
  range,
  onRange,
  clipboard,
  say,
  seek,
}: CommandOptions) {
  const { project } = state;
  const ids = selection.clips;
  const only = chosen.length === 1 ? chosen[0] : null;
  const playhead = () => snapToFrame(engine.currentTime, project.frame_rate);

  /** One step to undo, or the reason there is none. */
  const apply = (result: NotedResult): boolean => {
    if (!result.project) {
      say(notice.refusal(result.error));
      return false;
    }
    state.commit(result.project);
    say(result.note ? notice.hint(result.note) : null);
    return true;
  };
  /** Previews while a control is held and records one undo step when it is let go. */
  const applyLive = (result: EditResult, final: boolean) => {
    if (!result.project) say(notice.refusal(result.error));
    else if (final) state.commit(result.project);
    else state.preview(result.project);
  };
  /**
   * For a number that is typed or dragged: from the project before the drag, so what follows goes
   * back as far as it came. A value that is refused leaves the last one that was not.
   */
  const applyNumber = (result: NotedResult, final: boolean) => {
    if (result.project && !final) {
      state.preview(result.project);
      say(null);
    } else if (!apply(result) && final) {
      state.commit(project);
    }
  };
  const applyThenSelect = (result: NotedResult, next: EditorSelection) => {
    if (apply(result)) onSelect(next);
  };

  const remove = () => {
    if (selection.transitionId) {
      applyThenSelect(removeDissolve(project, selection.transitionId), NOTHING_SELECTED);
    } else if (selection.gap) {
      applyThenSelect(closeGap(project, selection.gap), NOTHING_SELECTED);
    } else if (ids.size > 0) {
      applyThenSelect(deleteClips(project, ids), NOTHING_SELECTED);
    } else {
      say(notice.hint("Select clips to delete, or mark a range and use Close gap."));
    }
  };
  const removeAndClose = () => {
    if (range && range.end - range.start > EPSILON) {
      if (!apply(rippleDelete(project, range))) return;
      onRange(null);
      onSelect(NOTHING_SELECTED);
      seek(range.start);
    } else if (ids.size > 0) {
      applyThenSelect(deleteAndClose(project, ids), NOTHING_SELECTED);
    } else {
      remove();
    }
  };

  const copy = (cut: boolean) => {
    const content = copyClips(project, ids, state.folder);
    if (!content) {
      say(notice.hint(`Select clips to ${cut ? "cut" : "copy"}.`));
      return;
    }
    if (cut && !apply(deleteClips(project, ids))) return;
    setEditorClipboard(content);
    if (cut) onSelect(NOTHING_SELECTED);
  };
  /** Copies land at the playhead; a file new to this project is checked in this folder. */
  const paste = async () => {
    if (!clipboard) {
      say(notice.hint("Copy clips first, then paste them at the playhead."));
      return;
    }
    const result = pasteClips(project, clipboard, playhead());
    if (!apply(result)) return;
    if (result.placed) onSelect(clipSelection(result.placed));
    const separator = state.folder.includes("\\") ? "\\" : "/";
    const statuses = await Promise.all(
      (result.added ?? []).map(async (source): Promise<VideoProjectSourceStatus> => {
        const path = `${state.folder}${separator}${source.name}`;
        try {
          const found = await probeVideoProjectSource(path);
          const same = found.size === source.size && found.modified_us === source.modified_us;
          return { source_id: source.id, state: same ? "ok" : "changed", path };
        } catch {
          return { source_id: source.id, state: "missing", path };
        }
      }),
    );
    if (statuses.length) state.setSources([...state.sources, ...statuses]);
  };

  const donor = clipboard?.clips.find((clip) => clip.id === clipboard.donorId) ?? null;
  const next = only && only.kind !== "audio" ? nextNeighbour(project, only) : undefined;
  const joined = project.transitions.some((item) => item.from_clip_id === only?.id);
  const touching = next !== undefined && next.start - clipEnd(only as Clip) <= EPSILON;

  const step = (points: readonly number[], direction: -1 | 1) => {
    const now = engine.currentTime;
    const target =
      direction > 0
        ? points.find((point) => point > now + 1e-4)
        : [...points].reverse().find((point) => point < now - 1e-4);
    if (target !== undefined) seek(target);
  };
  const editClip = (clip: Clip, patch: Partial<Clip>, final: boolean) =>
    applyLive(updateClip(project, clip.id, patch), final);

  return {
    apply,
    /** The copied clip whose settings can be pasted, and which groups of them fit. */
    donor,
    pastable: donor && chosen.length > 0 ? pastableGroups(donor, chosen) : [],

    split: () => apply(splitClips(project, playhead(), ids.size > 0 ? ids : undefined)),
    duplicate: () => {
      const result = duplicateClips(project, ids);
      if (apply(result) && result.copies) onSelect(clipSelection(result.copies));
    },
    remove,
    closeGap: removeAndClose,
    addTitle: () => {
      const result = addTitle(project, playhead());
      if (!apply(result) || !result.placed) return false;
      onSelect(clipSelection(result.placed));
      return true;
    },
    addMarker: () => {
      apply(addMarker(project, playhead()));
    },
    copy,
    paste: () => void paste(),
    dissolve:
      next && touching && !joined
        ? () => {
            const result = addDissolve(project, (only as Clip).id);
            if (apply(result) && result.transitionId) {
              onSelect({ ...NOTHING_SELECTED, transitionId: result.transitionId });
            }
          }
        : null,
    link: chosen.length > 1 ? () => apply(linkClips(project, ids)) : null,
    unlink: chosen.some((clip) => clip.link_id) ? () => apply(unlinkClips(project, ids)) : null,
    nudge: (frames: number) => apply(nudgeClips(project, ids, frames, project.frame_rate)),
    trimToPlayhead: (edge: TrimEdge, ripple: boolean) =>
      apply((ripple ? rippleTrimToPlayhead : trimToPlayhead)(project, ids, playhead(), edge)),
    selectAll: () => onSelect(clipSelection(project.clips.map((clip) => clip.id))),
    /** Every clip from the playhead on; ``ownTracks`` keeps to the chosen clips' tracks. */
    selectForward: (ownTracks: boolean) => {
      if (ownTracks && chosen.length === 0) {
        say(notice.hint("Select a clip on each track to select forward on."));
        return;
      }
      const tracks = ownTracks ? new Set(chosen.map((clip) => clip.track_id)) : undefined;
      const found = clipsFrom(project, engine.currentTime - 1e-6, tracks);
      if (found.size === 0) say(notice.hint("No clip starts at or after the playhead."));
      onSelect(clipSelection(found));
    },
    /** Marks where the range starts or ends, at the playhead. */
    mark: (edge: "in" | "out") => {
      const time = playhead();
      onRange(
        edge === "in"
          ? { start: time, end: range && range.end > time ? range.end : time }
          : { start: range && range.start < time ? range.start : 0, end: time },
      );
    },
    jumpToCut: (direction: -1 | 1) => step(cutsOf(project), direction),
    jumpToMarker: (direction: -1 | 1) => {
      const marker = markerBeside(project, engine.currentTime, direction);
      if (marker) seek(marker.time);
    },

    editClip,
    transform: (clip: Clip, transform: Clip["transform"], final: boolean) =>
      editClip(clip, transformPatchAt(clip, engine.currentTime, transform), final),
    editTitle: (clip: Clip, patch: Partial<VideoProjectTitle>, final: boolean) =>
      clip.title && editClip(clip, { title: { ...clip.title, ...patch } }, final),
    editOnly: (patch: Partial<Clip>, final: boolean) => only && editClip(only, patch, final),
    editEach: (patch: (clip: Clip) => Partial<Clip> | null, final: boolean) =>
      applyLive(updateClips(project, ids, patch), final),
    setEachLength: (seconds: number, final: boolean) =>
      applyNumber(setClipsLength(state.settled, ids, seconds), final),
    setStart: (seconds: number, final: boolean) =>
      only && applyNumber(setClipStart(state.settled, only.id, seconds), final),
    setSourceIn: (seconds: number, final: boolean) =>
      only && applyNumber(slipClip(state.settled, only.id, seconds), final),
    setLength: (seconds: number, final: boolean) =>
      only && applyNumber(setClipLength(state.settled, only.id, seconds), final),
    setSpeed: (speed: number, final: boolean) =>
      only && applyNumber(setClipSpeed(state.settled, only.id, speed), final),
    addDissolve: () => only && apply(addDissolve(project, only.id)),
    /** From the project before the drag, so what follows goes back as far as it came. */
    setDissolveLength: (id: string, seconds: number, final: boolean) =>
      applyLive(setDissolveDuration(state.settled, id, seconds), final),
    removeDissolve: (id: string) => {
      if (apply(removeDissolve(project, id)) && selection.transitionId) onSelect(NOTHING_SELECTED);
    },
    editTrack: (id: string, patch: Parameters<typeof updateTrack>[2], final: boolean) =>
      applyLive(updateTrack(project, id, patch), final),
    editMix: (patch: Partial<Project["mix"]>, final: boolean) =>
      applyLive({ project: { ...project, mix: { ...project.mix, ...patch } } }, final),
  };
}

export type EditorCommands = ReturnType<typeof useEditorCommands>;
