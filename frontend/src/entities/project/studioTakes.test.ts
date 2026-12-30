import { QueryClient } from "@tanstack/react-query";
import { act, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  applyStudioRenderEvent,
  mergeStudioRenders,
  mergeStudioTakes,
  studioTakesKey,
  useStudioTakes,
} from "@/entities/project/studioTakes";
import * as studioProjectsApi from "@/entities/project/api/studioProjects";
import { STUDIO_PROJECTS_QUERY_KEY } from "@/entities/project/useStudioProjectList";
import type {
  JobStatus,
  RunProgressEvent,
  StudioRender,
  StudioTake,
  StudioTakesResponse,
} from "@/shared/types";
import { job, mediaItem } from "@/test/fixtures";
import { renderHookWithQueryClient } from "@/test/queryClient";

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

describe("stale takes polling during slow steps", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("does not roll back a newer SSE step when an in-flight takes poll resolves", async () => {
    const initial: StudioTakesResponse = {
      folder: "C:\\story\\Harbor",
      takes: [],
      references: {},
      failures: [],
      renders: [render("p1", { running: true, step: null, steps: null })],
    };

    let resolvePoll!: (value: StudioTakesResponse) => void;
    const listSpy = vi
      .spyOn(studioProjectsApi, "listStudioTakes")
      .mockResolvedValueOnce(initial)
      .mockImplementationOnce(
        () =>
          new Promise<StudioTakesResponse>((resolve) => {
            resolvePoll = resolve;
          }),
      );

    const { client, result } = renderHookWithQueryClient(() => useStudioTakes(PATH));

    await waitFor(() => expect(result.current.data?.renders).toHaveLength(1));

    // Start a takes refetch while the server snapshot still has step: null.
    const refetchPromise = client.refetchQueries({ queryKey: key });
    await waitFor(() => expect(listSpy).toHaveBeenCalledTimes(2));

    // Meanwhile SSE delivers step 4 of 20.
    act(() => {
      applyStudioRenderEvent(
        client,
        event("running", { render: render("p1", { running: true, step: 4, steps: 20 }) }),
      );
    });
    expect(client.getQueryData<StudioTakesResponse>(key)?.renders[0]).toMatchObject({
      step: 4,
      steps: 20,
    });

    // The in-flight poll finishes with the older snapshot; it must not reset back to null.
    await act(async () => {
      resolvePoll({
        ...initial,
        renders: [render("p1", { running: true, step: null, steps: null })],
      });
      await refetchPromise;
    });

    expect(client.getQueryData<StudioTakesResponse>(key)?.renders[0]).toMatchObject({
      running: true,
      step: 4,
      steps: 20,
    });
  });

  it("handles stale waiting, earlier steps, advancing steps, next take, and new runs", () => {
    const base: StudioTakesResponse = {
      folder: "C:\\story\\Harbor",
      takes: [],
      references: {},
      failures: [],
      renders: [render("p1", { running: true, step: 4, steps: 20 })],
    };

    // Stale waiting or earlier step does not roll back.
    expect(
      mergeStudioTakes(base, {
        ...base,
        renders: [render("p1", { running: false, step: null, steps: null })],
      }).renders,
    ).toEqual(base.renders);
    expect(
      mergeStudioTakes(base, {
        ...base,
        renders: [render("p1", { running: true, step: 2, steps: 20 })],
      }).renders,
    ).toEqual(base.renders);

    // Higher step advances.
    const stepFive = render("p1", { running: true, step: 5, steps: 20 });
    expect(mergeStudioTakes(base, { ...base, renders: [stepFive] }).renders).toEqual([stepFive]);

    // A new take landing for the prompt allows the next take's step reset.
    const landedTake: StudioTake = {
      format_version: 1,
      id: "take-1",
      project_id: "story-1",
      prompt_id: "p1",
      number: 1,
      created_at: "2026-01-01T00:00:00Z",
      seconds: 12,
      seed: 1,
      text: "One.",
      recipe: {
        preset: "refs",
        text: "One.",
        shared_text: "",
        references: {},
        inputs: {},
        seed: 1,
      },
      prompt: null,
      item: mediaItem("01_take1.png", "C:\\story\\Harbor"),
    };
    const nextTakeRender = render("p1", { running: true, step: null, steps: null });
    expect(
      mergeStudioTakes(base, {
        ...base,
        takes: [landedTake],
        renders: [nextTakeRender],
      }).renders,
    ).toEqual([nextTakeRender]);

    // Finished renders leave the list, and a restarted run_id is not merged with the old one.
    expect(mergeStudioTakes(base, { ...base, renders: [] }).renders).toEqual([]);
    const restarted = render("p1", { run_id: "job-2", running: true, step: null, steps: null });
    expect(mergeStudioRenders(base.renders, [restarted])).toEqual([restarted]);
  });
});
