import {
  createElement,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type DragEvent,
} from "react";
import { importFiles, previewFileImport } from "@/entities/folder/api/files";
import { FileImportOverwriteDialog } from "@/features/files/FileImportOverwriteDialog";
import { formatApiError } from "@/shared/api/http";
import { isExternalFileDrag } from "@/shared/lib/dragTransfer";
import { filterImportableFiles } from "@/entities/folder/importableFiles";
import { useChanged } from "@/shared/hooks/useChanged";
import { useNotify } from "@/shared/notifications/notifications";
import type { OverlayComponentProps } from "@/shared/overlays/overlayStore";
import { useOverlaySlot } from "@/shared/overlays/useOverlaySlot";

type FileImportOverwriteOverlayProps = ComponentProps<typeof FileImportOverwriteDialog> &
  OverlayComponentProps;

function FileImportOverwriteOverlay({
  onClose: _onClose,
  ...props
}: FileImportOverwriteOverlayProps) {
  return createElement(FileImportOverwriteDialog, props);
}

type OverwritePrompt = {
  conflicts: string[];
};

/** The prompt's files with the folder they were previewed against; confirming imports there. */
type PendingImport = {
  folderPath: string;
  files: File[];
};

type UseFolderFileDropOptions = {
  folderPath: string | undefined;
  /** Named on the drop overlay. */
  folderLabel: string;
  enabled: boolean;
  onImported: () => Promise<void> | void;
};

export type FolderDropZone = ReturnType<typeof useFolderFileDrop>["dropZone"];

export function useFolderFileDrop({
  folderPath,
  folderLabel,
  enabled,
  onImported,
}: UseFolderFileDropOptions) {
  const [isDragActive, setIsDragActive] = useState(false);
  const [importing, setImporting] = useState(false);
  const [overwritePrompt, setOverwritePrompt] = useState<OverwritePrompt | null>(null);
  const dragDepthRef = useRef(0);
  const pendingRef = useRef<PendingImport | null>(null);
  // Bumped on navigation so a preview answered for the previous folder is dropped.
  const generationRef = useRef(0);
  // Synchronous, unlike `importing`: a double click or overlapping drop must not run twice.
  const busyRef = useRef(false);
  const previewingRef = useRef(false);
  const notify = useNotify();
  const reportFailure = useCallback(
    (error: unknown) =>
      notify({
        variant: "danger",
        message: `Could not import the dropped files: ${formatApiError(error)}`,
      }),
    [notify],
  );

  if (useChanged(folderPath)) {
    setOverwritePrompt(null);
    setIsDragActive(false);
  }
  if (!enabled && isDragActive) {
    setIsDragActive(false);
  }
  useEffect(() => {
    generationRef.current += 1;
    pendingRef.current = null;
    dragDepthRef.current = 0;
  }, [folderPath]);
  useEffect(() => {
    if (!enabled) dragDepthRef.current = 0;
  }, [enabled]);

  const resetDragState = useCallback(() => {
    dragDepthRef.current = 0;
    setIsDragActive(false);
  }, []);

  const runImport = useCallback(
    async (destination: string, files: File[], overwrite: boolean) => {
      if (files.length === 0 || busyRef.current) {
        return;
      }

      busyRef.current = true;
      setImporting(true);

      try {
        const result = await importFiles(destination, files, overwrite);
        if (result.copied.length > 0) {
          await onImported();
        }
      } catch (error) {
        reportFailure(error);
      } finally {
        busyRef.current = false;
        setImporting(false);
        pendingRef.current = null;
        setOverwritePrompt(null);
        resetDragState();
      }
    },
    [onImported, reportFailure, resetDragState],
  );

  const beginImport = useCallback(
    async (files: File[]) => {
      if (!folderPath || !enabled || importing || busyRef.current || previewingRef.current) {
        return;
      }

      const importable = filterImportableFiles(files);
      if (importable.length === 0) {
        resetDragState();
        return;
      }

      const destination = folderPath;
      const generation = generationRef.current;
      previewingRef.current = true;

      try {
        const preview = await previewFileImport(
          destination,
          importable.map((file) => file.name),
        );
        if (generation !== generationRef.current) {
          resetDragState();
          return;
        }
        const allowed = new Set(preview.importable);
        const allowedFiles = importable.filter((file) => allowed.has(file.name));

        if (allowedFiles.length === 0) {
          resetDragState();
          return;
        }

        if (preview.conflicts.length > 0) {
          pendingRef.current = { folderPath: destination, files: allowedFiles };
          setOverwritePrompt({ conflicts: preview.conflicts });
          resetDragState();
          return;
        }

        await runImport(destination, allowedFiles, false);
      } catch (error) {
        reportFailure(error);
        resetDragState();
      } finally {
        previewingRef.current = false;
      }
    },
    [enabled, folderPath, importing, reportFailure, resetDragState, runImport],
  );

  const onDragEnter = useCallback(
    (event: DragEvent) => {
      if (!isExternalFileDrag(event.dataTransfer)) {
        return;
      }

      event.preventDefault();
      if (!enabled || importing || busyRef.current || previewingRef.current) {
        return;
      }

      dragDepthRef.current += 1;
      setIsDragActive(true);
    },
    [enabled, importing],
  );

  const onDragOver = useCallback(
    (event: DragEvent) => {
      if (!isExternalFileDrag(event.dataTransfer)) {
        return;
      }

      event.preventDefault();
      if (!enabled || importing || busyRef.current || previewingRef.current) {
        event.dataTransfer.dropEffect = "none";
        return;
      }

      event.dataTransfer.dropEffect = "copy";
      setIsDragActive(true);
    },
    [enabled, importing],
  );

  const onDragLeave = useCallback(
    (event: DragEvent) => {
      if (!enabled || importing || !isExternalFileDrag(event.dataTransfer)) {
        return;
      }

      event.preventDefault();
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) {
        setIsDragActive(false);
      }
    },
    [enabled, importing],
  );

  const onDrop = useCallback(
    (event: DragEvent) => {
      if (!isExternalFileDrag(event.dataTransfer)) {
        resetDragState();
        return;
      }

      event.preventDefault();
      resetDragState();
      if (!enabled || importing || busyRef.current || previewingRef.current) {
        return;
      }

      void beginImport(Array.from(event.dataTransfer.files));
    },
    [beginImport, enabled, importing, resetDragState],
  );

  const confirmOverwrite = useCallback(() => {
    const pending = pendingRef.current;
    if (pending) void runImport(pending.folderPath, pending.files, true);
  }, [runImport]);

  const importNewFilesOnly = useCallback(() => {
    const pending = pendingRef.current;
    if (pending) void runImport(pending.folderPath, pending.files, false);
  }, [runImport]);

  const dismissOverwritePrompt = useCallback(() => {
    pendingRef.current = null;
    setOverwritePrompt(null);
  }, []);

  const overlayProps = useMemo(
    () =>
      overwritePrompt
        ? {
            conflicts: overwritePrompt.conflicts,
            busy: importing,
            onReplaceExisting: confirmOverwrite,
            onCopyNewOnly: importNewFilesOnly,
            onCancel: dismissOverwritePrompt,
          }
        : null,
    [confirmOverwrite, dismissOverwritePrompt, importNewFilesOnly, importing, overwritePrompt],
  );
  useOverlaySlot(FileImportOverwriteOverlay, overlayProps, {
    key: "file-import-overwrite",
    onDismiss: dismissOverwritePrompt,
  });

  return {
    importFiles: beginImport,
    dropZone: {
      enabled,
      active: isDragActive,
      folderLabel,
      onDragEnter,
      onDragOver,
      onDragLeave,
      onDrop,
    },
  };
}
