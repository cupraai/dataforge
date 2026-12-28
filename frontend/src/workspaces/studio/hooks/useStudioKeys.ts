import { useLayoutEffect, type RefObject } from "react";
import { editorHasKeys } from "@/entities/project/editorKeys";
import { useLatestRef } from "@/shared/hooks/useLatestRef";
import { isTextEntryTarget } from "@/shared/lib/isEditableTarget";
import { matchesShortcut, SHORTCUTS } from "@/shared/lib/shortcuts";
import type { StudioContextValue } from "@/workspaces/studio/hooks/studioContext";
import { stepCurrent } from "@/workspaces/studio/lib/storyActions";

/** On fields that write into the story with every key: undo there is the story's. */
export const STORY_FIELD = { "data-story-field": "" } as const;

interface StudioKeysOptions {
  /** An element of Studio, to tell whether a dialog lies over it. */
  frameRef: RefObject<HTMLElement | null>;
  studio: StudioContextValue;
  onShortcuts: () => void;
}

export function useStudioKeys({ frameRef, studio, onShortcuts }: StudioKeysOptions) {
  const handlerRef = useLatestRef((event: KeyboardEvent) => {
    if (event.defaultPrevented || !editorHasKeys(frameRef.current)) return;
    const run = (action: () => void) => {
      event.preventDefault();
      action();
    };
    if (matchesShortcut(event, SHORTCUTS.studioPreviousPrompt)) {
      return run(() => stepCurrent(studio, -1));
    }
    if (matchesShortcut(event, SHORTCUTS.studioNextPrompt)) {
      return run(() => stepCurrent(studio, 1));
    }
    if (matchesShortcut(event, SHORTCUTS.studioRenderOpen)) {
      return run(() => studio.renders.start("open"));
    }
    if (matchesShortcut(event, SHORTCUTS.studioRender)) {
      const { current } = studio.view.getState();
      if (current !== null) run(() => studio.renders.start({ prompt: current }));
      return undefined;
    }
    const { target } = event;
    const typing = isTextEntryTarget(target);
    const inStory = target instanceof HTMLElement && target.matches("[data-story-field]");
    if (!typing || inStory) {
      if (matchesShortcut(event, SHORTCUTS.studioRedo)) return run(studio.editor.redo);
      if (matchesShortcut(event, SHORTCUTS.studioUndo)) return run(studio.editor.undo);
    }
    if (!typing && matchesShortcut(event, SHORTCUTS.shortcuts)) run(onShortcuts);
  });
  useLayoutEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => handlerRef.current(event);
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handlerRef]);
}
