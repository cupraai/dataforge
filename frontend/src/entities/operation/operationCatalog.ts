import { useMemo } from "react";
import { queryOptions, useQuery } from "@tanstack/react-query";
import {
  fetchOperationCatalog,
  planOperation,
  sampleOperation,
  type SampleOperationId,
} from "@/entities/operation/api/operations";
import type {
  OperationCatalogEntry,
  OperationCatalogResponse,
  OperationId,
  OperationSettings,
} from "@/shared/types";

export const OPERATION_CATALOG_QUERY_KEY = ["operations", "catalog"] as const;

export function operationCatalogQueryOptions() {
  return queryOptions({
    queryKey: OPERATION_CATALOG_QUERY_KEY,
    queryFn: ({ signal }) => fetchOperationCatalog(signal),
    // Server catalog metadata is fixed for the lifetime of a backend process.
    staleTime: Infinity,
  });
}

export function operationPlanQueryKey<Id extends OperationId>(
  operationId: Id,
  folderPath: string,
  settings: OperationSettings[Id],
  paths?: readonly string[],
) {
  return ["operations", "plan", operationId, folderPath, paths ?? null, settings] as const;
}

export function operationPlanQueryOptions<Id extends OperationId>(
  operationId: Id,
  folderPath: string,
  settings: OperationSettings[Id],
  paths?: readonly string[],
) {
  return queryOptions({
    queryKey: operationPlanQueryKey(operationId, folderPath, settings, paths),
    queryFn: ({ signal }) => planOperation(operationId, folderPath, settings, paths, signal),
    staleTime: 0,
  });
}

export function operationSampleQueryKey<Id extends SampleOperationId>(
  operationId: Id,
  folderPath: string,
  settings: OperationSettings[Id],
  paths?: readonly string[],
) {
  return ["operations", "sample", operationId, folderPath, paths ?? null, settings] as const;
}

export function operationSampleQueryOptions<Id extends SampleOperationId>(
  operationId: Id,
  folderPath: string,
  settings: OperationSettings[Id],
  paths?: readonly string[],
) {
  return queryOptions({
    queryKey: operationSampleQueryKey(operationId, folderPath, settings, paths),
    queryFn: ({ signal }) => sampleOperation(operationId, folderPath, settings, paths, signal),
    staleTime: 0,
  });
}

export function operationCatalogById(
  response?: OperationCatalogResponse,
): Partial<Record<OperationId, OperationCatalogEntry>> {
  if (!response) return {};
  const byId: Partial<Record<OperationId, OperationCatalogEntry>> = {};
  for (const entry of response.operations) {
    byId[entry.id] = entry;
  }
  return byId;
}

export function useOperationCatalog(enabled = true) {
  const query = useQuery({
    ...operationCatalogQueryOptions(),
    enabled,
  });
  const byId = useMemo(() => operationCatalogById(query.data), [query.data]);
  return {
    entries: query.data?.operations ?? [],
    byId,
    isPending: query.isPending,
    isError: query.isError,
  };
}
