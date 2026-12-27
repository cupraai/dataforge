import type { CSSProperties, ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { formatApiError } from "@/shared/api/http";
import { iconTrash2 } from "@/shared/icons";
import { formatCount, formatFileSize } from "@/shared/lib/format";
import type { ThumbnailCacheStats } from "@/shared/types";
import { fetchThumbnailCacheStats, settingsKeys } from "@/entities/service/settings";
import { useClearThumbnailCache } from "./useClearThumbnailCache";
import { Button } from "@/shared/ui/Button";
import { SettingsGroup } from "./SettingsGroup";

interface StorageSectionProps {
  /** 0 means no limit. */
  limitMb: number;
  children: ReactNode;
}

export function StorageSection({ limitMb, children }: StorageSectionProps) {
  const queryClient = useQueryClient();
  const { clearing, clear } = useClearThumbnailCache();

  const statsQuery = useQuery({
    queryKey: settingsKeys.thumbnailCache,
    queryFn: ({ signal }) => fetchThumbnailCacheStats(signal),
  });

  const handleClear = async () => {
    if (!statsQuery.data || !(await clear())) return;
    queryClient.setQueryData<ThumbnailCacheStats>(
      settingsKeys.thumbnailCache,
      (current) => current && { ...current, file_count: 0, size_bytes: 0 },
    );
  };

  const stats = statsQuery.data ?? null;
  const usedMb = stats ? stats.size_bytes / 1024 ** 2 : 0;

  return (
    <SettingsGroup
      title="Thumbnail cache"
      hint="Gallery previews, recreated as you browse. Past the limit the least recently used go first. 0 means no limit."
      action={
        <Button
          size="xs"
          icon={iconTrash2}
          busy={clearing}
          disabled={!stats || stats.file_count === 0}
          onClick={() => void handleClear()}
        >
          Clear cache
        </Button>
      }
    >
      {statsQuery.isError ? (
        <p className="dialog__error" role="alert">
          {formatApiError(statsQuery.error)}
        </p>
      ) : (
        <div className="settings-meter" role="status">
          <span>
            {stats
              ? `${formatCount(stats.file_count)} ${stats.file_count === 1 ? "thumbnail" : "thumbnails"}`
              : "Measuring..."}
          </span>
          {stats && (
            <span className="settings-meter__value">
              {formatFileSize(stats.size_bytes)} of{" "}
              {limitMb > 0 ? `${formatCount(limitMb)} MB` : "no limit"}
            </span>
          )}
          <span
            className="settings-meter__track"
            style={{ "--used": limitMb > 0 ? Math.min(1, usedMb / limitMb) : 0 } as CSSProperties}
          />
        </div>
      )}
      {children}
    </SettingsGroup>
  );
}
