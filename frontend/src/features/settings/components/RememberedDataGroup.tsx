import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { clearRecentFolders, readRecentFolderPaths } from "@/features/folder/lib/folderPreferences";
import { ALL_GALLERY_VIEWS_KEY } from "@/features/gallery/hooks/useGalleryView";
import { forgetCachedGalleryViews } from "@/features/gallery/preferences/galleryDisplayPreferences";
import {
  clearRecentActions,
  readRecentActionIds,
} from "@/features/quickAction/lib/quickActionHistory";
import { formatApiError } from "@/shared/api/http";
import { formatCount } from "@/shared/lib/format";
import { useNotify } from "@/shared/notifications/notifications";
import type { RememberedDataResponse } from "@/shared/types";
import { fetchRememberedData, forgetRememberedData, settingsKeys } from "../api/settings";
import { Button } from "@/shared/ui/Button";
import { SettingsGroup, SettingsLine } from "./SettingsGroup";

interface Row {
  id: string;
  label: string;
  unit: [string, string];
  count: number | null;
  clear: () => Promise<void>;
}

const counted = (count: number | null, [one, many]: [string, string]) =>
  count === null ? "Counting..." : `${formatCount(count)} ${count === 1 ? one : many}`;

export function RememberedDataGroup() {
  const notify = useNotify();
  const queryClient = useQueryClient();
  const serverQuery = useQuery({
    queryKey: settingsKeys.remembered,
    queryFn: ({ signal }) => fetchRememberedData(signal),
  });
  const server = serverQuery.data ?? null;
  const setServer = (data: RememberedDataResponse) => {
    queryClient.setQueryData(settingsKeys.remembered, data);
  };
  const [recentFolders, setRecentFolders] = useState(() => readRecentFolderPaths().length);
  const [recentActions, setRecentActions] = useState(() => readRecentActionIds().length);
  const [clearing, setClearing] = useState<string | null>(null);

  // The counts would read "Counting..." forever otherwise, so a failure has to be said.
  const loadError = serverQuery.error;
  useEffect(() => {
    if (loadError) notify({ variant: "danger", message: formatApiError(loadError) });
  }, [loadError, notify]);

  const rows: Row[] = [
    {
      id: "recent-folders",
      label: "Recent folders",
      unit: ["folder", "folders"],
      count: recentFolders,
      clear: async () => {
        clearRecentFolders();
        setRecentFolders(0);
      },
    },
    {
      id: "recent-actions",
      label: "Recent quick actions",
      unit: ["action", "actions"],
      count: recentActions,
      clear: async () => {
        clearRecentActions();
        setRecentActions(0);
      },
    },
    {
      id: "job-options",
      label: "Job options per folder",
      unit: ["folder", "folders"],
      count: server?.job_option_folders ?? null,
      clear: async () => setServer(await forgetRememberedData("job-options")),
    },
    {
      id: "display-modes",
      label: "View, sort and filters per folder",
      unit: ["folder", "folders"],
      count: server?.display_mode_folders ?? null,
      clear: async () => {
        forgetCachedGalleryViews();
        setServer(await forgetRememberedData("display-modes"));
        void queryClient.invalidateQueries({ queryKey: ALL_GALLERY_VIEWS_KEY });
      },
    },
  ];

  const handleClear = async (row: Row) => {
    setClearing(row.id);
    try {
      await row.clear();
      notify({ variant: "success", message: `${row.label} cleared.` });
    } catch (error) {
      notify({ variant: "danger", message: formatApiError(error) });
    } finally {
      setClearing(null);
    }
  };

  return (
    <SettingsGroup
      title="Remembered data"
      hint="What the app remembers to save you clicks. Media and captions are never touched."
    >
      {rows.map((row) => (
        <SettingsLine
          key={row.id}
          label={row.label}
          detail={row.count === 0 ? "Nothing remembered" : counted(row.count, row.unit)}
        >
          <Button
            size="xs"
            aria-label={`Clear ${row.label.toLowerCase()}`}
            busy={clearing === row.id}
            disabled={!row.count}
            onClick={() => void handleClear(row)}
          >
            Clear
          </Button>
        </SettingsLine>
      ))}
    </SettingsGroup>
  );
}
