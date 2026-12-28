import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vite-plus/test";
import { applyStudioRenderEvent, studioTakesKey } from "@/entities/project/studioTakes";
import { STUDIO_PROJECTS_QUERY_KEY } from "@/entities/project/useStudioProjectList";
import type {
  JobStatus,
  RunProgressEvent,
  StudioRender,
  StudioTakesResponse,
} from "@/shared/types";
import { job } from "@/test/fixtures";

const PATH = "C:\\story\\Harbor.studio-project.json";
const key = studioTakesKey(PATH);

function render(promptId: string, patch: Partial<StudioRender> = {}): StudioRender {
  return {
    project_path: PATH,
    prompt_id: promptId,
    run_id: "job",
    running: false,
    started_at: null,
    step: null,
    steps: null,
    ...patch,
  };
}

function event(status: JobStatus, patch: Partial<RunProgressEvent>): RunProgressEvent {
  return {
    type: "run_progress",
    kind: "render",
    id: "job",
    operation: "studio_render",
    revision: 1,
    status,
    folder: "C:\\story\\Harbor",
    ...patch,
  };
}

function setup() {
  const client = new QueryClient();
  const found: StudioTakesResponse = {
    folder: "C:\\story\\Harbor",
    takes: [],
    references: {},
    failures: [],
    renders: [render("p1"), render("p2")],
  };
  client.setQueryData(key, found);
  client.setQueryData([...STUDIO_PROJECTS_QUERY_KEY, "all"], []);
  const isStale = (queryKey: readonly unknown[]) =>
    client.getQueryState(queryKey)?.isInvalidated ?? false;
  return {
    client,
    line: () => client.getQueryData<StudioTakesResponse>(key)?.renders,
    asksForTakes: () => isStale(key),
    asksForProjects: () => isStale([...STUDIO_PROJECTS_QUERY_KEY, "all"]),
  };
}

describe("a prompt's render", () => {
  it("moves on in its place, without asking for the takes at every step", () => {
    const { client, line, asksForTakes } = setup();
    const running = render("p1", { running: true, step: 4, steps: 20 });

    expect(applyStudioRenderEvent(client, event("running", { render: running }))).toBe(true);
    expect(line()).toEqual([running, render("p2")]);
    expect(asksForTakes()).toBe(false);
  });

  it("leaves the line when it ends, and has the takes and the project lists read again", () => {
    const { client, line, asksForTakes, asksForProjects } = setup();

    applyStudioRenderEvent(client, event("completed", { render: render("p1") }));
    expect(line()).toEqual([render("p2")]);
    expect(asksForTakes()).toBe(true);
    expect(asksForProjects()).toBe(true);
  });

  it("joins the line when another window started it", () => {
    const { client, line } = setup();
    const single = render("p3", { run_id: "single", running: true });

    applyStudioRenderEvent(client, event("running", { render: single }));
    expect(line()?.[0]).toEqual(single);
  });
});

describe("the job of several prompts", () => {
  it("has the line read again when it is queued or over, and stays a job for Activity", () => {
    const settings = { project_path: PATH, prompt_ids: ["p1"] };
    const renderJob = job({ job_type: "studio_render", settings });
    for (const [status, asks] of [
      ["running", false],
      ["cancelled", true],
    ] as const) {
      const { client, asksForTakes } = setup();
      const told = event(status, { kind: "job", job: { ...renderJob, status } });

      expect(applyStudioRenderEvent(client, told)).toBe(false);
      expect(asksForTakes()).toBe(asks);
    }
  });
});
