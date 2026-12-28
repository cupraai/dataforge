import { postJson, requestJson } from "@/shared/api/http";
import type {
  Job,
  OperationCatalogResponse,
  OperationId,
  OperationPlan,
  OperationRequest,
  OperationSampleResponse,
  OperationSettings,
} from "@/shared/types";

export type SampleOperationId = {
  [Id in OperationId]: [OperationSampleResponse[Id]] extends [never] ? never : Id;
}[OperationId];

const GENERIC_START_OPERATIONS: ReadonlySet<OperationId> = new Set<OperationId>([
  "auto_caption",
  "set_captions",
  "replace_captions",
  "edit_captions",
  "verify_captions",
  "check_caption_rules",
  "backup_captions",
  "restore_captions",
  "batch_rename",
  "trim_video",
]);

function operationUrl(
  operationId: OperationId,
  action: "plan" | "start" | "sample",
  folderPath: string,
): string {
  const params = new URLSearchParams({ path: folderPath });
  return `/api/operations/${operationId}/${action}?${params}`;
}

function operationRequestBody(settings: object, paths?: readonly string[]): OperationRequest {
  const body: OperationRequest = {
    settings: settings as Record<string, unknown>,
  };
  if (paths !== undefined) {
    body.paths = [...paths];
  }
  return body;
}

/** Whether `operationId` starts through the generic `/api/operations/{id}/start` route. */
export function usesGenericOperationStart(operationId: OperationId): boolean {
  return GENERIC_START_OPERATIONS.has(operationId);
}

/** Fetches server-owned metadata for all registered operations. */
export async function fetchOperationCatalog(
  signal?: AbortSignal,
): Promise<OperationCatalogResponse> {
  return requestJson<OperationCatalogResponse>("/api/operations/catalog", { signal });
}

/** Requests a server-side plan for `operationId` over the folder or explicit `paths`. */
export async function planOperation<Id extends OperationId>(
  operationId: Id,
  folderPath: string,
  settings: OperationSettings[Id],
  paths?: readonly string[],
  signal?: AbortSignal,
): Promise<OperationPlan> {
  return postJson<OperationPlan>(
    operationUrl(operationId, "plan", folderPath),
    operationRequestBody(settings, paths),
    { signal },
  );
}

/** Starts an operation through the generic `/api/operations/{id}/start` endpoint. */
export async function startOperation<Id extends OperationId>(
  operationId: Id,
  folderPath: string,
  settings: OperationSettings[Id],
  paths?: readonly string[],
): Promise<Job> {
  return postJson<Job>(
    operationUrl(operationId, "start", folderPath),
    operationRequestBody(settings, paths),
  );
}

/** Requests a live sample preview through `/api/operations/{id}/sample`. */
export async function sampleOperation<Id extends SampleOperationId>(
  operationId: Id,
  folderPath: string,
  settings: OperationSettings[Id],
  paths?: readonly string[],
  signal?: AbortSignal,
): Promise<OperationSampleResponse[Id]> {
  return postJson<OperationSampleResponse[Id]>(
    operationUrl(operationId, "sample", folderPath),
    operationRequestBody(settings, paths),
    { signal },
  );
}
