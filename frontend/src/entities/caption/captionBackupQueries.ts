import { queryOptions } from "@tanstack/react-query";
import {
  fetchCaptionBackupCompare,
  fetchCaptionBackupDiff,
  fetchCaptionBackupSummary,
} from "@/entities/caption/api/captions";

const COMPARE_SESSION_STALE_MS = 30_000;
const DIFF_CACHE_LIMIT = 50;

export function captionBackupSummaryQueryOptions(folderPath: string) {
  return queryOptions({
    queryKey: ["caption-backup-summary", folderPath] as const,
    queryFn: ({ signal }) => fetchCaptionBackupSummary(folderPath, signal),
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
}

export function captionBackupCompareQueryOptions(
  folderPath: string,
  paths: readonly string[] | undefined,
  query: string,
) {
  return queryOptions({
    queryKey: ["caption-backup-compare", folderPath, paths ?? null, query] as const,
    queryFn: ({ signal }) => fetchCaptionBackupCompare(folderPath, { paths, query }, signal),
    staleTime: COMPARE_SESSION_STALE_MS,
    refetchOnWindowFocus: false,
  });
}

export function captionBackupDiffQueryOptions(mediaPath: string) {
  return queryOptions({
    queryKey: ["caption-backup-diff", mediaPath] as const,
    queryFn: ({ signal }) => fetchCaptionBackupDiff(mediaPath, signal),
    staleTime: COMPARE_SESSION_STALE_MS,
    refetchOnWindowFocus: false,
    meta: { inactiveLimit: DIFF_CACHE_LIMIT },
  });
}
