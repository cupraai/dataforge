import { useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { startStudioRenders, stopStudioRenders } from "@/entities/project/api/studioProjects";
import { notice, type EditorNotice } from "@/entities/project/editorNotice";
import { mergeStudioRenders, studioTakesKey } from "@/entities/project/studioTakes";
import { formatApiError } from "@/shared/api/http";
import { useLatestRef } from "@/shared/hooks/useLatestRef";
import type { StudioRendersResponse, StudioTakesResponse } from "@/shared/types";
import type { OpenWorkflow } from "@/workspaces/studio/lib/openWorkflow";
import { isToRender, type PromptStates } from "@/workspaces/studio/lib/standing";
import { promptsOf, promptsUnder, type Prompt, type Story } from "@/workspaces/studio/lib/story";

/** Which prompts to render: those that need it, every one, or those of one place. */
export type RenderScope = "open" | "all" | "failed" | { prompt: string } | { part: string };

/** Starts and stops renders. It never changes identity, so memoized rows can hold on to it. */
export interface StudioRenders {
  /** Where the prompts stand right now, for what is done once and not drawn. */
  states: () => PromptStates;
  start: (scope: RenderScope) => void;
  stop: () => void;
}

interface RendersOptions {
  story: Story;
  path: string | null;
  workflows: ReadonlyMap<string, OpenWorkflow>;
  states: PromptStates;
  /** Saves what is pending; false when that failed. */
  flush: () => Promise<boolean>;
  say: (message: EditorNotice | null) => void;
}

function promptsIn(story: Story, scope: RenderScope): Prompt[] {
  if (typeof scope === "string") return promptsOf(story);
  return "part" in scope
    ? promptsUnder(story, scope.part)
    : promptsOf(story).filter(({ id }) => id === scope.prompt);
}

/** The prompts of a scope that can be rendered now, in story order. */
export function renderableIn(
  story: Story,
  scope: RenderScope,
  workflows: ReadonlyMap<string, OpenWorkflow>,
  states: PromptStates,
): string[] {
  const wantsAll = scope === "all" || (typeof scope !== "string" && "prompt" in scope);
  return promptsIn(story, scope)
    .filter(({ id, workflow_id }) => {
      const state = states.get(id);
      if (!state || !workflows.get(workflow_id)?.preset) return false;
      if (scope === "failed") return state.standing === "failed";
      return isToRender(state) || (wantsAll && state.standing === "ready");
    })
    .map(({ id }) => id);
}

export function useRenders(options: RendersOptions): StudioRenders {
  const optionsRef = useLatestRef(options);
  const queryClient = useQueryClient();
  return useMemo(() => {
    const send = async (
      path: string,
      request: Promise<StudioRendersResponse>,
      say: RendersOptions["say"],
    ) => {
      const queryKey = studioTakesKey(path);
      try {
        const { renders } = await request;
        queryClient.setQueryData<StudioTakesResponse>(
          queryKey,
          (known) => known && { ...known, renders: mergeStudioRenders(known.renders, renders) },
        );
      } catch (error) {
        say(notice.error(formatApiError(error)));
      }
      void queryClient.invalidateQueries({ queryKey });
    };
    return {
      states: () => optionsRef.current.states,
      start: (scope) => {
        const { story, workflows, states, flush, say } = optionsRef.current;
        const promptIds = renderableIn(story, scope, workflows, states);
        if (promptIds.length === 0) return;
        say(null);
        // The server renders the project as it is saved.
        void flush().then((saved) => {
          const { path } = optionsRef.current;
          if (!saved || !path) {
            say(notice.error("Nothing was rendered, as the project could not be saved."));
            return undefined;
          }
          return send(path, startStudioRenders(path, promptIds), say);
        });
      },
      stop: () => {
        const { path, say } = optionsRef.current;
        if (path) void send(path, stopStudioRenders(path), say);
      },
    };
  }, [optionsRef, queryClient]);
}
