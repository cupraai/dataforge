import { useCreateFolderDialog } from "@/features/files/useCreateFolderDialog";
import { useDeleteFolderDialog } from "@/features/files/useDeleteFolderDialog";
import { useFolderFileDrop } from "@/features/files/useFolderFileDrop";
import { useRenameFolderDialog } from "@/features/files/useRenameFolderDialog";
import { useFolderAutomation } from "@/features/operations/useFolderAutomation";
import { folderLeafName } from "@/shared/lib/folderPath";

interface UseFolderShellDialogsOptions {
  folderPath: string | undefined;
  folderLabel: string;
  folderNotFound: boolean;
  folderIsEmpty: boolean;
  loading: boolean;
  hasFolder: boolean;
  refreshFolder: () => Promise<void>;
  navigateTo: (path?: string) => Promise<void>;
  syncBaseline: () => Promise<void>;
}

/** Owns folder create/rename/delete dialogs, drag-drop import, and folder automation state. */
export function useFolderShellDialogs({
  folderPath,
  folderLabel,
  folderNotFound,
  folderIsEmpty,
  loading,
  hasFolder,
  refreshFolder,
  navigateTo,
  syncBaseline,
}: UseFolderShellDialogsOptions) {
  const folderAutomation = useFolderAutomation(folderPath, refreshFolder);

  const createFolder = useCreateFolderDialog({
    parentFolder: folderPath,
    parentLabel: folderLabel,
    enabled: Boolean(folderPath) && !folderNotFound,
    onCreated: async (path) => {
      await navigateTo(path);
      await syncBaseline();
    },
  });

  const fileDrop = useFolderFileDrop({
    folderPath,
    folderLabel,
    enabled: hasFolder && !folderNotFound && !loading,
    onImported: () => void refreshFolder(),
  });

  const deleteFolder = useDeleteFolderDialog({
    folderPath,
    folderLabel,
    enabled: folderIsEmpty,
    onDeleted: navigateTo,
  });

  const renameFolder = useRenameFolderDialog({
    folderPath,
    folderName: folderPath ? folderLeafName(folderPath) : "",
    enabled: folderIsEmpty,
    onRenamed: navigateTo,
  });

  return { folderAutomation, createFolder, fileDrop, deleteFolder, renameFolder };
}
