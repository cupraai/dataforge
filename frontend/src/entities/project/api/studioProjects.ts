import { putJson, requestJson } from "@/shared/api/http";
import type {
  ProjectSaveResponse,
  StudioProject,
  StudioProjectDocument,
  StudioProjectListResponse,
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
