import { normalizeFolderPath } from "@/shared/lib/folderPath";
import type { OperationId } from "@/shared/types";

export function quickActionRunJobId(type: OperationId): string {
  return `run:${type}`;
}

export function quickActionRunWorkflowId(name: string): string {
  return `run-workflow:${name.toLowerCase()}`;
}

export function quickActionFolderId(path: string): string {
  return `folder:${normalizeFolderPath(path)}`;
}

export function quickActionJobFolderId(path: string): string {
  return `job-folder:${normalizeFolderPath(path)}`;
}

export function folderPathFromQuickActionId(id: string): string | null {
  if (!id.startsWith("folder:")) return null;

  const path = id.slice("folder:".length);
  return path.length > 0 ? path : null;
}
