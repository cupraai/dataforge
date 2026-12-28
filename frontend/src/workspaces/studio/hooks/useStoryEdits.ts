import { useCallback, useEffect, useMemo, useRef } from "react";
import { notice, type EditorNotice } from "@/entities/project/editorNotice";
import type { StoredProjectState } from "@/entities/project/useStoredProject";
import { useLatestRef } from "@/shared/hooks/useLatestRef";
import type { Change, Story } from "@/workspaces/studio/lib/story";

/** Typing becomes one undo step, and is saved, once it rests this long. */
const TYPING_REST_MS = 900;

export interface EditOptions {
  /** Names the text being typed: more of it joins the same undo step. */
  typing?: string;
  /** False while a number is being dragged: the edit that lets go makes it one undo step. */
  final?: boolean;
  /** Tells what happened, with an Undo beside it. */
  done?: string;
}

/** Changes the open story. It never changes identity, so memoized rows can hold on to it. */
export interface StoryEditor {
  read: () => Story;
  edit: (change: Change, options?: EditOptions) => void;
  /** Changes something that is not part of the writing, so undo leaves it alone. */
  amend: (change: Change) => void;
  undo: () => void;
  redo: () => void;
  /** Forgets typing in progress, before another story takes this one's place. */
  letGo: () => void;
}

type History = Pick<
  StoredProjectState<Story>,
  "project" | "commit" | "preview" | "amend" | "undo" | "redo"
>;

export function useStoryEdits(
  state: History,
  say: (message: EditorNotice | null) => void,
): StoryEditor {
  const { commit, preview, amend, undo, redo } = state;
  // Ahead of the render: several edits can follow each other in one event.
  const presentRef = useLatestRef(state.project);
  const typingRef = useRef<{ field: string; timer: number } | null>(null);

  const letGo = useCallback(() => {
    if (typingRef.current) window.clearTimeout(typingRef.current.timer);
    typingRef.current = null;
  }, []);
  useEffect(() => letGo, [letGo]);

  return useMemo(() => {
    const settle = () => {
      if (!typingRef.current) return;
      letGo();
      commit(presentRef.current);
    };
    const step = (move: () => void) => () => {
      letGo();
      say(null);
      move();
    };
    return {
      read: () => presentRef.current,
      edit: (change, { typing, done, final = true } = {}) => {
        if (typingRef.current?.field !== typing) settle();
        const next = change(presentRef.current);
        if (next === presentRef.current) return;
        presentRef.current = next;
        say(done ? notice.done(done) : null);
        if (!final) {
          preview(next);
          return;
        }
        if (typing === undefined) {
          commit(next);
          return;
        }
        letGo();
        preview(next);
        typingRef.current = { field: typing, timer: window.setTimeout(settle, TYPING_REST_MS) };
      },
      amend: (change) => {
        settle();
        presentRef.current = amend(change);
      },
      undo: step(undo),
      redo: step(redo),
      letGo,
    };
  }, [amend, commit, letGo, presentRef, preview, redo, say, undo]);
}
