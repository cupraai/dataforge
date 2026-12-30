import { postJson, putJson, requestJson } from "@/shared/api/http";
import type {
  ProjectSaveResponse,
  StudioProject,
  StudioProjectDocument,
  StudioProjectListResponse,
  StudioRendersResponse,
  StudioTakesResponse,
  StudioTextRequest,
  StudioTextResponse,
  StudioVideoProjectResponse,
} from "@/shared/types";

const BASE = "/api/studio-projects";

export function openStudioProject(projectPath: string): Promise<StudioProjectDocument> {
  return requestJson(`${BASE}/project?${new URLSearchParams({ path: projectPath })}`);
}

export function listStudioProjects(folder: string): Promise<StudioProjectListResponse> {
  return requestJson(`${BASE}?${new URLSearchParams({ folder })}`);
}

/** Every project the app has seen, in any folder, newest first. */
export function listAllStudioProjects(): Promise<StudioProjectListResponse> {
  return requestJson(`${BASE}/all`);
}

export function saveStudioProject(
  folder: string,
  path: string | null,
  baseRevision: number | null,
  project: StudioProject,
): Promise<ProjectSaveResponse> {
  return putJson(`${BASE}/project`, { folder, path, base_revision: baseRevision, project });
}

export async function deleteStudioProject(projectPath: string): Promise<void> {
  await requestJson<unknown>(`${BASE}/project?${new URLSearchParams({ path: projectPath })}`, {
    method: "DELETE",
  });
}

/** What the project's prompts were rendered to, and what is still being rendered. */
export function listStudioTakes(
  projectPath: string,
  signal?: AbortSignal,
): Promise<StudioTakesResponse> {
  return requestJson(`${BASE}/takes?${new URLSearchParams({ path: projectPath })}`, { signal });
}

/** What rendering a prompt would send right now, whether the project is saved or not. */
export function readStudioText(request: StudioTextRequest): Promise<StudioTextResponse> {
  return postJson(`${BASE}/text`, request);
}

/** Makes a video editor project of the takes on show, in the folder they are in. */
export function makeVideoProject(projectPath: string): Promise<StudioVideoProjectResponse> {
  return postJson(`${BASE}/video-project`, { path: projectPath });
}

/** Renders prompts of the project as it is saved; answers everything that is in line then. */
export function startStudioRenders(
  projectPath: string,
  promptIds: readonly string[],
): Promise<StudioRendersResponse> {
  return postJson(`${BASE}/renders`, { path: projectPath, prompt_ids: promptIds });
}

export function stopStudioRenders(projectPath: string): Promise<StudioRendersResponse> {
  return requestJson(`${BASE}/renders?${new URLSearchParams({ path: projectPath })}`, {
    method: "DELETE",
  });
}
