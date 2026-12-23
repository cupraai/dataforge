import { useQuery } from "@tanstack/react-query";
import { fetchCaptionBackup } from "@/features/gallery/api/captions";

export interface CaptionBackup {
  /** The backed-up caption, or `null` when the folder has no backup of the file. */
  backup: string | null;
  /** When it was made. */
  createdAt: string | null;
  /** The first answer for this file is still on its way; `backup` is `null` meanwhile. */
  pending: boolean;
}

export function useCaptionBackup(itemPath: string | undefined, enabled: boolean): CaptionBackup {
  const ready = Boolean(itemPath) && enabled;

  const { data, isPending } = useQuery({
    queryKey: ["caption-backup", itemPath],
    queryFn: async () => {
      const response = await fetchCaptionBackup(itemPath!);
      if (!response.exists) return null;
      return { text: response.description ?? "", createdAt: response.created_at ?? null };
    },
    enabled: ready,
    // A folder whose backup disappeared simply offers nothing to restore.
    retry: false,
  });

  const found = ready ? (data ?? null) : null;
  return {
    backup: found?.text ?? null,
    createdAt: found?.createdAt ?? null,
    pending: ready && isPending,
  };
}
