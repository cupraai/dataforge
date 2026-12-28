import { useQuery, type QueryClient } from "@tanstack/react-query";
import { listStudioTakes } from "@/entities/project/api/studioProjects";
import { STUDIO_PROJECTS_QUERY_KEY } from "@/entities/project/useStudioProjectList";
import type { ServerEvent, StudioRender, StudioTakesResponse } from "@/shared/types";

/** While something is rendered, in case the event stream is down (a hidden tab gives it up). */
const RENDERING_POLL_MS = 5000;

export function studioTakesKey(projectPath: string | null) {
  return ["studio-takes", projectPath] as const;
}

/** A project's takes and renders, kept current by the server's events. */
export function useStudioTakes(projectPath: string | null) {
  return useQuery({
    queryKey: studioTakesKey(projectPath),
    queryFn: () => listStudioTakes(projectPath ?? ""),
    enabled: projectPath !== null,
    meta: { pushFed: true },
    refetchInterval: ({ state }) => (state.data?.renders.length ? RENDERING_POLL_MS : false),
  });
}

function sameRender(a: StudioRender, b: StudioRender): boolean {
  return a.run_id === b.run_id && a.prompt_id === b.prompt_id;
}

/** Follows a prompt through its render, and lists the takes again as they land. */
export function applyStudioRenderEvent(queryClient: QueryClient, event: ServerEvent): boolean {
  if (event.type !== "run_progress") return false;
  if (event.kind === "job" && event.operation === "studio_render") {
    // In the job's own events only its place in line matters; each prompt has its own.
    const projectPath = event.job?.settings?.project_path;
    if (event.status !== "running" && typeof projectPath === "string") {
      void queryClient.invalidateQueries({ queryKey: studioTakesKey(projectPath) });
    }
    return false;
  }
  const { render } = event;
  if (event.kind !== "render" || !render) return false;

  const queryKey = studioTakesKey(render.project_path);
  queryClient.setQueryData<StudioTakesResponse>(queryKey, (known) => {
    if (!known) return known;
    if (event.status !== "running") {
      return { ...known, renders: known.renders.filter((entry) => !sameRender(entry, render)) };
    }
    const isKnown = known.renders.some((entry) => sameRender(entry, render));
    return {
      ...known,
      renders: isKnown
        ? known.renders.map((entry) => (sameRender(entry, render) ? render : entry))
        : [render, ...known.renders],
    };
  });
  // A take that begins follows one that has landed when a prompt gets several.
  if (event.status !== "running" || render.step === null) {
    void queryClient.invalidateQueries({ queryKey });
  }
  if (event.status !== "running") {
    void queryClient.invalidateQueries({ queryKey: STUDIO_PROJECTS_QUERY_KEY });
  }
  return true;
}
